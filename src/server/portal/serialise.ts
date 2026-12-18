// What a client user is sent. Every field is named here, one by one: nothing is
// copied from a record wholesale, so a field added to a task, comment or
// deliverable later never reaches a client by accident. Never costs, workload,
// owners, priorities, tags, watchers, email addresses or internal notes.
// Pure: no I/O, no Next.js imports.
import { FILE_TYPES, extensionOf } from "../../lib/deliverable";
import { day, fullDay, moment } from "../../lib/dates";
import { latestRequest } from "../../lib/deliverable-versions";
import {
  ACTIVITY_PAGE,
  ACTIVITY_RANK,
  formatCursor,
  isOlder,
  newestFirst,
  whenOf,
  type ActivityCursor,
  type ActivityKind,
  type PortalActivityEvent,
} from "../../lib/portal-activity";
import { previewKind } from "../../lib/portal-approvals";
import {
  HOME_LIST,
  homeCounts,
  localDay,
  monthStartLabel,
  type HomeCounts,
} from "../../lib/portal-home";
import { taskKey } from "../../lib/task";
import type {
  ApprovalLinkView,
  ApprovalRecord,
  CommentRecord,
  DeliverableRecord,
  HomeTaskLine,
  InboxApproval,
  PortalFeedSource,
  SharedSubtaskLine,
  SharedTaskLine,
  StatusCategory,
  StatusRecord,
  TaskRecord,
} from "../data";

export interface PortalTask {
  key: string;
  title: string;
  description: string;
  /** In the words a client sees. */
  status: string;
  /** What the status means (its colour, and whether it is overdue). */
  category: StatusCategory;
  /** "2026-12-15", or null. */
  dueDate: string | null;
  project: string | null;
}

export interface PortalComment {
  id: string;
  /** A name only; never an email address. */
  author: string;
  /** The team's, or a colleague's at the client's own company. */
  side: "team" | "client";
  /** True when the viewer wrote it. */
  mine: boolean;
  at: string;
  body: string;
  /** Written from a no-login approval link: shown as "by link". */
  byLink: boolean;
}

/** One line of the project list. */
export interface PortalTaskLine {
  key: string;
  title: string;
  status: string;
  category: StatusCategory;
  dueDate: string | null;
}

/** A project's Shared tasks; `name` is null for tasks without a project. */
export interface PortalProject {
  name: string | null;
  tasks: PortalTaskLine[];
}

/** What a client is told came of a version being sent to them. */
export type PortalDecision =
  | { status: "pending"; sentAt: string }
  | {
      status: "approved" | "changes";
      /** A name only; never an email address. */
      by: string;
      /** True when the viewer made the decision: it reads "(you)". */
      you: boolean;
      at: string;
      note: string | null;
    }
  /** `byVersion` is null when the team withdrew the request. */
  | { status: "superseded"; byVersion: number | null };

/**
 * One version the team has shared. The numbers are the team's own, so a client
 * may see gaps (1, 2, 4) where an internal version was never shared. Nothing
 * about versions that were not shared, and no staff email.
 */
export type PortalVersion = {
  id: string;
  version: number;
  /** The newest of the versions this client can see. */
  current: boolean;
  /** Who added it, by name. */
  sharedBy: string;
  sharedAt: string;
  decision: PortalDecision | null;
} & (
  | { kind: "file"; name: string; type: string; size: number }
  | { kind: "link"; url: string; host: string }
);

/** The internal review status reads as work in progress to a client. */
export const IN_REVIEW_WORDING = "In progress";

/** The client-review status reads this way while an approval is pending. */
export const AWAITING_WORDING = "Awaiting your approval";

/**
 * A status as a client reads it. The client-review status says "Awaiting your
 * approval" only while a request is pending; otherwise it keeps its own name.
 */
export const clientStatus = (
  status: Pick<StatusRecord, "name" | "role">,
  awaiting = false,
): string =>
  status.role === "REVIEW"
    ? IN_REVIEW_WORDING
    : status.role === "CLIENT_REVIEW" && awaiting
      ? AWAITING_WORDING
      : status.name;

/** Said of a person on a comment whose name is unknown. */
export const UNNAMED = "Team member";

export const portalTask = (task: TaskRecord, awaiting = false): PortalTask => ({
  key: taskKey(task.number),
  title: task.title,
  description: task.description,
  status: clientStatus(task.status, awaiting),
  category: task.status.category,
  dueDate: task.dueDate?.toISOString().slice(0, 10) ?? null,
  project: task.project?.name ?? null,
});

/**
 * One Shared subtask as a client sees it (E08 S64): its key, title, status and
 * due date. Never an owner, a tag, a visibility or its parent.
 */
export interface PortalSubtask {
  key: string;
  title: string;
  status: string;
  category: StatusCategory;
  /** "2026-12-15", or null. */
  dueDate: string | null;
}

/** The count and progress come from the visible subtasks only. */
export interface PortalSubtasks {
  done: number;
  total: number;
  items: PortalSubtask[];
}

/** Null when none is visible: the panel is then not drawn at all. */
export function portalSubtasks(
  lines: readonly SharedSubtaskLine[],
): PortalSubtasks | null {
  if (lines.length === 0) return null;
  const items = lines.map(
    (line): PortalSubtask => ({
      key: taskKey(line.number),
      title: line.title,
      status: clientStatus(line.status),
      category: line.status.category,
      dueDate: line.dueDate?.toISOString().slice(0, 10) ?? null,
    }),
  );
  return {
    done: items.filter((item) => item.category === "DONE").length,
    total: items.length,
    items,
  };
}

export const portalComment = (
  comment: CommentRecord,
  viewerId: string,
): PortalComment => ({
  id: comment.id,
  author: comment.author.name?.trim() || UNNAMED,
  side: comment.authorRole === "CLIENT" ? "client" : "team",
  mine: comment.author.membershipId === viewerId,
  at: moment(comment.createdAt),
  body: comment.body,
  byLink: comment.viaLink,
});

const byName = (a: string, b: string) =>
  a.localeCompare(b, "en", { sensitivity: "base" }) ||
  (a < b ? -1 : a > b ? 1 : 0);

/**
 * The Shared tasks grouped by project: projects A to Z, tasks without one last
 * (as "General"); inside a project the open tasks by due date (undated last),
 * Completed ones after them.
 */
export function portalProjects(
  lines: readonly SharedTaskLine[],
): PortalProject[] {
  const groups = new Map<string | null, SharedTaskLine[]>();
  for (const line of lines) {
    const id = line.project?.id ?? null;
    groups.set(id, [...(groups.get(id) ?? []), line]);
  }
  const projects = [...groups.values()].map((tasks) => ({
    name: tasks[0].project?.name ?? null,
    tasks: tasks
      .sort((a, b) => {
        const done =
          Number(a.status.category === "DONE") -
          Number(b.status.category === "DONE");
        if (done) return done;
        const first = a.dueDate?.getTime() ?? null;
        const second = b.dueDate?.getTime() ?? null;
        if (first !== second) {
          if (first === null) return 1;
          if (second === null) return -1;
          return first - second;
        }
        return a.number - b.number;
      })
      .map(
        (task): PortalTaskLine => ({
          key: taskKey(task.number),
          title: task.title,
          status: clientStatus(task.status, task.awaiting),
          category: task.status.category,
          dueDate: task.dueDate?.toISOString().slice(0, 10) ?? null,
        }),
      ),
  }));
  return projects.sort((a, b) => {
    if (a.name === null || b.name === null) {
      return Number(a.name === null) - Number(b.name === null);
    }
    return byName(a.name, b.name);
  });
}

function portalSource(row: DeliverableRecord) {
  if (row.kind === "LINK") {
    const url = row.url ?? "";
    return { kind: "link", url, host: new URL(url).host } as const;
  }
  const name = row.fileName ?? "";
  const extension = extensionOf(name);
  return {
    kind: "file",
    name,
    type: (extension && FILE_TYPES[extension]?.label) || "File",
    size: row.size ?? 0,
  } as const;
}

function portalDecision(
  approval: ApprovalRecord | null,
  viewerId: string,
): PortalDecision | null {
  if (!approval) return null;
  if (approval.status === "PENDING") {
    return { status: "pending", sentAt: moment(approval.requestedAt) };
  }
  if (approval.status === "SUPERSEDED") {
    return { status: "superseded", byVersion: approval.supersededByVersion };
  }
  const by = approval.decidedBy;
  return {
    status: approval.status === "APPROVED" ? "approved" : "changes",
    by: by?.name?.trim() || UNNAMED,
    you: by?.membershipId === viewerId,
    at: approval.decidedAt ? moment(approval.decidedAt) : "",
    note: approval.note,
  };
}

/**
 * The shared versions, newest first, each with the decision made on it. Rows
 * that were not shared are left out here too, whatever the caller passed.
 */
export function portalVersions(
  rows: readonly DeliverableRecord[],
  approvals: readonly ApprovalRecord[],
  viewerId: string,
): PortalVersion[] {
  const shared = rows
    .filter((row) => row.sharedAt !== null)
    .sort((a, b) => b.version - a.version);
  return shared.map((row, index) => ({
    id: row.id,
    version: row.version,
    current: index === 0,
    sharedBy: row.addedBy.name?.trim() || UNNAMED,
    sharedAt: moment(row.sharedAt!),
    decision: portalDecision(
      latestRequest(approvals.filter((a) => a.deliverableId === row.id)),
      viewerId,
    ),
    ...portalSource(row),
  }));
}

/** One request on Home's "Needs your approval" list. */
export interface PortalHomeRequest {
  key: string;
  title: string;
  version: number;
  /** "Tue 8 Dec", in the workspace's time zone. */
  sentOn: string;
  /** "2026-12-15", or null. */
  dueDate: string | null;
}

/** One task on Home's "Recently shared" list. */
export interface PortalHomeTask {
  key: string;
  title: string;
  /** Null for a task without a project (shown as "General"). */
  project: string | null;
  /** "Tue 8 Dec", in the workspace's time zone. */
  sharedOn: string;
  status: string;
  category: StatusCategory;
}

/** What the portal Home shows: counts, and the first few of two lists. */
export interface PortalHome {
  /** False when nothing is shared: Home then shows no counts or lists. */
  shared: boolean;
  counts: HomeCounts;
  /** "1 Dec 2026". */
  since: string;
  /** At most HOME_LIST, newest sent first. */
  requests: PortalHomeRequest[];
  /** At most HOME_LIST, most recently shared first. */
  recent: PortalHomeTask[];
}

export function portalHome(
  tasks: readonly HomeTaskLine[],
  waiting: readonly InboxApproval[],
  now: Date,
): PortalHome {
  const counts = homeCounts(
    tasks.map((task) => ({
      category: task.status.category,
      awaiting: task.awaiting,
      statusChangedAt: task.statusChangedAt,
    })),
    waiting.length,
    now,
  );
  return {
    shared: tasks.length > 0,
    counts,
    since: monthStartLabel(now),
    requests: waiting.slice(0, HOME_LIST).map((row) => ({
      key: taskKey(row.task.number),
      title: row.task.title,
      version: row.deliverable.version,
      sentOn: localDay(row.requestedAt),
      dueDate: row.task.dueDate?.toISOString().slice(0, 10) ?? null,
    })),
    recent: [...tasks]
      .sort(
        (a, b) =>
          b.sharedAt.getTime() - a.sharedAt.getTime() || b.number - a.number,
      )
      .slice(0, HOME_LIST)
      .map((task) => ({
        key: taskKey(task.number),
        title: task.title,
        project: task.project?.name ?? null,
        sharedOn: localDay(task.sharedAt),
        status: clientStatus(task.status, task.awaiting),
        category: task.status.category,
      })),
  };
}

/** One page of the Activity log: newest first, and where the next one starts. */
export interface PortalActivityPage {
  events: PortalActivityEvent[];
  /** Null on the last page. */
  next: string | null;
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

interface Raw extends ActivityCursor {
  at: Date;
  event: Pick<
    PortalActivityEvent,
    "kind" | "by" | "key" | "title" | "version" | "status"
  >;
}

/**
 * The Activity log of a client company, newest first, `ACTIVITY_PAGE` events
 * from `cursor`. Built from a whitelist of events only: a task being shared, a
 * version being shared, the status changing (in the client's words, and only
 * when that reads differently), a decision on a version, and a Shared comment.
 * Internal comments, Internal versions, assignees, priorities, edits and every
 * other entry of the task's history never get here, and nothing is said of what
 * happened before a task was first shared. People appear by name only.
 */
export function portalActivity(
  source: PortalFeedSource,
  statuses: readonly Pick<StatusRecord, "name" | "role">[],
  viewerId: string,
  now: Date,
  cursor: ActivityCursor | null,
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
    // Versions, decisions and comments are records made for the client in the
    // first place (shared versions, decided requests, Shared comments), so they
    // are not cut by the windows: the app's clock and the database's may differ
    // by a moment, which must not drop a version shared with the task.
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
  const page = rest.slice(0, ACTIVITY_PAGE);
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

/** What a client sees of one request in the approvals inbox. */
export interface PortalApproval {
  id: string;
  /**
   * "replaced": a newer version took its place before anyone decided;
   * "withdrawn": the team took the request back (never listed in Decided).
   */
  state: "waiting" | "approved" | "changes" | "replaced" | "withdrawn";
  key: string;
  title: string;
  project: string | null;
  version: number;
  versionId: string;
  /** A name only; never an email address. */
  sentBy: string;
  /** "9 Dec" */
  sentOn: string;
  /** "9 Dec 2026, 09:58 UTC" */
  sentAt: string;
  /** "2026-12-15", or null. */
  dueDate: string | null;
  /** The task's status now, in the words a client sees. */
  taskStatus: string;
  /** Who decided, when and what they wrote; null unless decided. */
  decision: {
    by: string;
    you: boolean;
    at: string;
    note: string | null;
  } | null;
  /** "1 Dec 2026": when a newer version replaced it. */
  replacedOn: string | null;
  /** The number of the version that replaced it. */
  replacedBy: number | null;
  source:
    | {
        kind: "file";
        name: string;
        type: string;
        size: number;
        preview: "image" | "pdf" | "download";
      }
    | { kind: "link"; url: string; host: string };
}

const stateOf = (row: InboxApproval): PortalApproval["state"] =>
  row.status === "PENDING"
    ? "waiting"
    : row.status === "APPROVED"
      ? "approved"
      : row.status === "CHANGES_REQUESTED"
        ? "changes"
        : row.supersededByVersion === null
          ? "withdrawn"
          : "replaced";

/** How a client is shown the version asked about: a file or a link. */
export function approvalSource(
  deliverable: Pick<
    InboxApproval["deliverable"],
    "kind" | "url" | "fileName" | "size"
  >,
): PortalApproval["source"] {
  const url = deliverable.url ?? "";
  const name = deliverable.fileName ?? "";
  const extension = extensionOf(name);
  return deliverable.kind === "LINK"
    ? { kind: "link", url, host: new URL(url).host }
    : {
        kind: "file",
        name,
        type: (extension && FILE_TYPES[extension]?.label) || "File",
        size: deliverable.size ?? 0,
        preview: previewKind({ kind: "file", name }) as
          | "image"
          | "pdf"
          | "download",
      };
}

/**
 * What the no-login page (S44) shows of a request: the one version asked about
 * and the least about its task. A decision names who decided and when, never
 * what they wrote. No staff address, no phone number, no history, no other task.
 */
export interface LinkedApproval {
  /** The request, so that a decision names the one the page showed. */
  id: string;
  state: "waiting" | "approved" | "changes";
  /** The agency; shown only on a link that works. */
  workspaceName: string;
  /** The person the link was sent to, and their company. */
  viewer: { name: string; company: string };
  /** Who asked (a name only): "Not you? Tell ...". */
  sentBy: string;
  key: string;
  title: string;
  /** "2026-12-15", or null. */
  dueDate: string | null;
  version: number;
  /** "9 Dec 2026, 09:58 UTC" */
  sentAt: string;
  decision: {
    by: string;
    /** The decider's company when they are a client user; else null. */
    company: string | null;
    byLink: boolean;
    /** True when the link's own recipient decided. */
    you: boolean;
    at: string;
  } | null;
  source: PortalApproval["source"];
}

export function linkedApproval(
  view: ApprovalLinkView,
  membershipId: string,
): LinkedApproval {
  const { approval, task, deliverable } = view;
  const { decidedBy } = approval;
  const decided =
    approval.status === "APPROVED" || approval.status === "CHANGES_REQUESTED";
  return {
    id: approval.id,
    state: !decided
      ? "waiting"
      : approval.status === "APPROVED"
        ? "approved"
        : "changes",
    workspaceName: view.workspaceName,
    viewer: {
      name: view.recipientName?.trim() || "Client user",
      company: view.company,
    },
    sentBy: approval.requestedByName?.trim() || UNNAMED,
    key: taskKey(task.number),
    title: task.title,
    dueDate: task.dueDate?.toISOString().slice(0, 10) ?? null,
    version: deliverable.version,
    sentAt: moment(approval.requestedAt),
    decision:
      decided && approval.decidedAt
        ? {
            by: decidedBy?.name?.trim() || UNNAMED,
            company: decidedBy?.role === "CLIENT" ? view.company : null,
            byLink: approval.decidedVia === "TOKEN",
            you: decidedBy?.membershipId === membershipId,
            at: moment(approval.decidedAt),
          }
        : null,
    source: approvalSource(deliverable),
  };
}

export function portalApproval(
  row: InboxApproval,
  viewerId: string,
): PortalApproval {
  const { deliverable } = row;
  const decided = row.status === "APPROVED" || row.status === "CHANGES_REQUESTED";
  return {
    id: row.id,
    state: stateOf(row),
    key: taskKey(row.task.number),
    title: row.task.title,
    project: row.task.project?.name ?? null,
    version: deliverable.version,
    versionId: deliverable.id,
    sentBy: row.requestedBy.name?.trim() || UNNAMED,
    sentOn: day(row.requestedAt),
    sentAt: moment(row.requestedAt),
    dueDate: row.task.dueDate?.toISOString().slice(0, 10) ?? null,
    taskStatus: clientStatus(row.task.status, row.task.awaiting),
    decision:
      decided && row.decidedAt
        ? {
            by: row.decidedBy?.name?.trim() || UNNAMED,
            you: row.decidedBy?.membershipId === viewerId,
            at: moment(row.decidedAt),
            note: row.note,
          }
        : null,
    replacedOn:
      row.status === "SUPERSEDED" && row.replacedAt
        ? fullDay(row.replacedAt)
        : null,
    replacedBy: row.supersededByVersion,
    source: approvalSource(deliverable),
  };
}
