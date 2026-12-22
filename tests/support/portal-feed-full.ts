// The portal Activity log as S39 built it: the client's whole feed read into
// memory, then cut to a page. The app no longer does this (S117 pages in the
// query); it stays here, unchanged but for the page size, as the statement of
// what the log must say. tests/unit/portal-activity.test.ts holds it to the
// story's rules, and tests/integration/portal-activity-paging.test.ts holds the
// query to it.
import type { ApprovalState, StatusRecord } from "../../src/server/data";
import type { createDbClient } from "../../src/server/db";
import {
  ACTIVITY_PAGE,
  ACTIVITY_RANK,
  formatCursor,
  whenOf,
  type ActivityCursor,
  type ActivityKind,
  type PortalActivityEvent,
} from "../../src/lib/portal-activity";
import { taskKey } from "../../src/lib/task";
import {
  clientStatus,
  UNNAMED,
  type PortalActivityPage,
} from "../../src/server/portal/serialise";

export interface PortalFeedSource {
  tasks: { id: string; number: number; title: string; createdAt: Date }[];
  /** Only "visibility" and "status" entries, oldest first. */
  entries: {
    id: string;
    taskId: string;
    field: string;
    oldValue: string | null;
    newValue: string | null;
    createdAt: Date;
    sequence: number;
    actor: { membershipId: string; name: string | null };
  }[];
  /** Shared comments only; the text is not read. */
  comments: {
    id: string;
    taskId: string;
    createdAt: Date;
    author: { membershipId: string; name: string | null };
  }[];
  /** Versions that were shared with the client. */
  versions: { id: string; taskId: string; version: number; sharedAt: Date }[];
  /** Requests about shared versions, in any state. */
  approvals: {
    id: string;
    taskId: string;
    status: ApprovalState;
    requestedAt: Date;
    decidedAt: Date | null;
    version: number;
    decidedBy: { membershipId: string; name: string | null } | null;
  }[];
}

/** Everything the log may draw on for one client company. */
export async function readFullFeed(
  db: ReturnType<typeof createDbClient>,
  workspaceId: string,
  clientId: string,
): Promise<PortalFeedSource> {
  const tasks = await db.task.findMany({
    where: { workspaceId, clientId, visibility: "SHARED" },
    select: { id: true, number: true, title: true, createdAt: true },
  });
  const taskIds = tasks.map((task) => task.id);
  if (taskIds.length === 0) {
    return { tasks, entries: [], comments: [], versions: [], approvals: [] };
  }
  const entries = await db.activityEntry.findMany({
    where: {
      workspaceId,
      entityType: "task",
      entityId: { in: taskIds },
      field: { in: ["visibility", "status"] },
    },
    select: {
      id: true,
      entityId: true,
      field: true,
      oldValue: true,
      newValue: true,
      createdAt: true,
      sequence: true,
      actor: { select: { id: true, user: { select: { name: true } } } },
    },
    orderBy: [{ createdAt: "asc" }, { sequence: "asc" }],
  });
  const comments = await db.comment.findMany({
    where: { workspaceId, taskId: { in: taskIds }, visibility: "SHARED" },
    select: {
      id: true,
      taskId: true,
      createdAt: true,
      author: { select: { id: true, user: { select: { name: true } } } },
    },
  });
  const versions = await db.deliverable.findMany({
    where: { workspaceId, taskId: { in: taskIds }, sharedAt: { not: null } },
    select: { id: true, taskId: true, version: true, sharedAt: true },
  });
  const approvals = await db.approval.findMany({
    where: {
      workspaceId,
      taskId: { in: taskIds },
      deliverable: { sharedAt: { not: null } },
    },
    select: {
      id: true,
      taskId: true,
      status: true,
      requestedAt: true,
      decidedAt: true,
      deliverable: { select: { version: true } },
      decidedBy: { select: { id: true, user: { select: { name: true } } } },
    },
  });
  return {
    tasks,
    entries: entries.map(({ entityId, actor, ...entry }) => ({
      ...entry,
      taskId: entityId,
      actor: { membershipId: actor.id, name: actor.user.name },
    })),
    comments: comments.map(({ author, ...comment }) => ({
      ...comment,
      author: { membershipId: author.id, name: author.user.name },
    })),
    versions: versions.flatMap(({ sharedAt, ...version }) =>
      sharedAt ? [{ ...version, sharedAt }] : [],
    ),
    approvals: approvals.map(({ deliverable, decidedBy, ...approval }) => ({
      ...approval,
      version: deliverable.version,
      decidedBy: decidedBy && {
        membershipId: decidedBy.id,
        name: decidedBy.user.name,
      },
    })),
  };
}

type FeedEntry = PortalFeedSource["entries"][number];

interface SharedWindow {
  from: number;
  /** Exclusive; Infinity while the task is still shared. */
  to: number;
  /** The entry that shared the task; null when the log has none. */
  opener: FeedEntry | null;
}

/**
 * When the task was Shared, from its log: from each time it was made Shared
 * until it was made Internal again. No status change outside these is told to
 * a client, so the log starts at the first sharing. A Shared task whose log has no such
 * entry (or that the log lost track of) counts as shared since it was created
 * or since it was last made Internal, with no "shared" event to tell.
 */
function sharedWindows(createdAt: Date, entries: readonly FeedEntry[]) {
  const windows: SharedWindow[] = [];
  let open: { from: number; opener: FeedEntry } | null = null;
  let lastEnd = createdAt.getTime();
  const visibility = entries
    .filter((entry) => entry.field === "visibility")
    .sort(
      (a, b) =>
        a.createdAt.getTime() - b.createdAt.getTime() || a.sequence - b.sequence,
    );
  for (const entry of visibility) {
    const ms = entry.createdAt.getTime();
    if (entry.newValue === "SHARED" && !open) {
      open = { from: ms, opener: entry };
    } else if (entry.newValue === "INTERNAL" && open) {
      windows.push({ from: open.from, to: ms, opener: open.opener });
      lastEnd = ms;
      open = null;
    }
  }
  windows.push(
    open
      ? { from: open.from, to: Infinity, opener: open.opener }
      : { from: lastEnd, to: Infinity, opener: null },
  );
  return windows;
}

/** How far apart, in milliseconds, a request and its status entry may be. */
const SENT_TOGETHER = 2_000;

const within = (windows: readonly SharedWindow[], ms: number) =>
  windows.some((window) => ms >= window.from && ms < window.to);

/** Newest first: by time, then by rank, then by id (any fixed order will do). */
function newestFirst(a: ActivityCursor, b: ActivityCursor): number {
  return b.ms - a.ms || b.rank - a.rank || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
}

/** Whether `a` comes after `cursor` in the log (is older than it). */
const isOlder = (a: ActivityCursor, cursor: ActivityCursor): boolean =>
  newestFirst(cursor, a) < 0;

interface Raw extends ActivityCursor {
  at: Date;
  event: Pick<
    PortalActivityEvent,
    "kind" | "by" | "key" | "title" | "version" | "status"
  >;
}

/** `size` events of the log, newest first, from `cursor`. */
export function fullFeedPage(
  source: PortalFeedSource,
  statuses: readonly Pick<StatusRecord, "name" | "role">[],
  viewerId: string,
  now: Date,
  cursor: ActivityCursor | null,
  size: number = ACTIVITY_PAGE,
): PortalActivityPage {
  const byName = new Map(
    statuses.map((status) => [status.name.toLowerCase(), status]),
  );
  const worded = (name: string, awaiting: boolean) => {
    const status = byName.get(name.toLowerCase());
    return status ? clientStatus(status, awaiting) : name;
  };
  const named = (person: { membershipId: string; name: string | null }) => ({
    name: person.name?.trim() || UNNAMED,
    you: person.membershipId === viewerId,
  });

  const raws: Raw[] = [];
  for (const task of source.tasks) {
    const key = taskKey(task.number);
    const here = (kind: ActivityKind, at: Date, id: string, more: Partial<Raw["event"]>) =>
      raws.push({
        ms: at.getTime(),
        rank: ACTIVITY_RANK[kind],
        id,
        at,
        event: {
          kind,
          by: null,
          key,
          title: task.title,
          version: null,
          status: null,
          ...more,
        },
      });
    const entries = source.entries.filter((entry) => entry.taskId === task.id);
    const requests = source.approvals.filter((a) => a.taskId === task.id);
    const windows = sharedWindows(task.createdAt, entries);

    for (const window of windows) {
      if (window.opener) {
        here("shared", window.opener.createdAt, window.opener.id, {
          by: named(window.opener.actor),
        });
      }
    }
    for (const entry of entries) {
      const ms = entry.createdAt.getTime();
      // No old value means the task was just created: not a change.
      if (
        entry.field !== "status" ||
        entry.oldValue === null ||
        entry.newValue === null ||
        !within(windows, ms)
      ) {
        continue;
      }
      // Sending writes the request and this entry in one transaction, each
      // stamped by the app a few milliseconds apart.
      const awaiting = requests.some(
        (a) => Math.abs(a.requestedAt.getTime() - ms) <= SENT_TOGETHER,
      );
      const to = worded(entry.newValue, awaiting);
      // Internal review and the like read the same to a client: not news.
      if (worded(entry.oldValue, false) === to) continue;
      here("status", entry.createdAt, entry.id, { status: to });
    }
    for (const version of source.versions) {
      if (version.taskId !== task.id) continue;
      here("version", version.sharedAt, version.id, { version: version.version });
    }
    for (const request of requests) {
      if (
        (request.status !== "APPROVED" && request.status !== "CHANGES_REQUESTED") ||
        request.decidedAt === null
      ) {
        continue;
      }
      here(
        request.status === "APPROVED" ? "approved" : "changes",
        request.decidedAt,
        request.id,
        {
          by: request.decidedBy
            ? named(request.decidedBy)
            : { name: UNNAMED, you: false },
          version: request.version,
        },
      );
    }
    for (const comment of source.comments) {
      if (comment.taskId !== task.id) continue;
      here("comment", comment.createdAt, comment.id, { by: named(comment.author) });
    }
  }

  raws.sort(newestFirst);
  const rest = cursor ? raws.filter((raw) => isOlder(raw, cursor)) : raws;
  const page = rest.slice(0, size);
  const last = page[page.length - 1];
  return {
    events: page.map((raw) => ({
      id: `${raw.event.kind}-${raw.id}`,
      ...whenOf(raw.at, now),
      ...raw.event,
    })),
    next: rest.length > page.length && last ? formatCursor(last) : null,
  };
}
