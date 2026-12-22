// What the client portal reads. Every function takes the actor, finds the
// company from it (never from the request), asks only for that company's Shared
// records, and answers null alike for anything else: another company's,
// another workspace's, an Internal one or one that does not exist. Every
// function here must be listed in ./registry.ts with a cross-client probe.
// No Next.js imports.
import {
  ACTIVITY_PAGE,
  parseCursor,
  type ActivityCursor,
} from "../../lib/portal-activity";
import { DECIDED_SHOWN, parseTab } from "../../lib/portal-approvals";
import { COMMENTS_SHOWN } from "../../lib/task-activity";
import { forWorkspace, NotFoundError } from "../data";
import { can } from "../policy/permissions";
import type { Db, WorkActor } from "../work/actor";
import { findVisibleClient } from "../work/clients";
import { findVisibleTask } from "../work/tasks";
import { clientScope } from "./scope";
import {
  portalActivity,
  portalApproval,
  portalComment,
  portalHome,
  portalProjects,
  portalSubtasks,
  portalTask,
  portalVersions,
  statusWording,
  type PortalActivityPage,
  type PortalApproval,
  type PortalComment,
  type PortalHome,
  type PortalProject,
  type PortalSubtasks,
  type PortalTask,
  type PortalVersion,
} from "./serialise";

/** The viewer's own company; null for anyone who is not a client user. */
export async function getPortalCompany(
  actor: WorkActor,
  db?: Db,
): Promise<{ name: string } | null> {
  const scope = clientScope(actor);
  if (!scope) return null;
  const client = await findVisibleClient(
    actor,
    scope.clientId,
    forWorkspace(actor, db),
    "client",
  );
  return client && { name: client.name };
}

/**
 * The viewer's company's Shared tasks by project, for the Projects page. Empty
 * while nothing is shared; null for anyone who is not a client user.
 */
export async function getPortalProjects(
  actor: WorkActor,
  db?: Db,
): Promise<PortalProject[] | null> {
  const scope = clientScope(actor);
  if (!scope) return null;
  const lines = await forWorkspace(actor, db).tasks.listSharedOf(
    scope.clientId,
  );
  return portalProjects(lines);
}

/**
 * The portal Home (S38): counts and two short lists, from the viewer's own
 * company's Shared tasks and requests only. Null for anyone who is not a
 * client user. `now` is for tests.
 */
export async function getPortalHome(
  actor: WorkActor,
  db?: Db,
  now: Date = new Date(),
): Promise<PortalHome | null> {
  const scope = clientScope(actor);
  if (!scope) return null;
  const data = forWorkspace(actor, db);
  const [tasks, waiting] = await Promise.all([
    data.tasks.homeOf(scope.clientId),
    data.approvals.waitingOf(scope.clientId),
  ]);
  return portalHome(tasks, waiting, now);
}

/**
 * The Activity log (S39): one page of whitelisted events about the viewer's own
 * company's Shared tasks, newest first, from `cursor` (undefined for the first
 * page). Null for anyone who is not a client user and for anything that is not
 * a cursor this function gave out. `now` and `size` are for tests.
 */
export async function getPortalActivity(
  actor: WorkActor,
  cursor?: unknown,
  db?: Db,
  now: Date = new Date(),
  size: number = ACTIVITY_PAGE,
): Promise<PortalActivityPage | null> {
  const scope = clientScope(actor);
  if (!scope) return null;
  let from: ActivityCursor | null = null;
  if (cursor !== undefined && cursor !== null) {
    from = parseCursor(cursor);
    if (!from) return null;
  }
  const data = forWorkspace(actor, db);
  const rows = await data.activity.portalFeed(scope.clientId, {
    before: from,
    // One more than a page, to know whether another follows.
    take: size + 1,
    wording: (await data.statuses.list()).map(statusWording),
  });
  return portalActivity(rows, actor.membershipId, now, size);
}

/** A Shared task of the viewer's company by short ID (T-3). */
export async function getPortalTask(
  actor: WorkActor,
  key: unknown,
  db?: Db,
): Promise<PortalTask | null> {
  if (!clientScope(actor)) return null;
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data, "client");
  if (!found) return null;
  return portalTask(found.task, await data.approvals.hasPending(found.task.id));
}

/**
 * The Shared subtasks of a Shared task of the viewer's company (E08 S64): only
 * Shared ones, from the query itself, so the count and progress come from what
 * the client may see. Null when the task is not theirs to read and when no
 * subtask is visible (the page then draws no panel at all).
 */
export async function getPortalSubtasks(
  actor: WorkActor,
  key: unknown,
  db?: Db,
): Promise<PortalSubtasks | null> {
  const scope = clientScope(actor);
  if (!scope) return null;
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data, "client");
  if (!found) return null;
  return portalSubtasks(
    await data.tasks.sharedSubtasksOf(scope.clientId, found.task.number),
  );
}

export interface PortalCommentPage {
  /** Oldest first. */
  comments: PortalComment[];
  /** How many are older than the first one here. */
  earlier: number;
}

/**
 * The newest Shared comments of such a task, or those before `beforeId`.
 * Internal comments are left out of the query itself.
 */
export async function getPortalComments(
  actor: WorkActor,
  key: unknown,
  beforeId?: unknown,
  db?: Db,
): Promise<PortalCommentPage | null> {
  if (!clientScope(actor)) return null;
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data, "client");
  if (!found) return null;
  const before = typeof beforeId === "string" ? beforeId : undefined;
  const filter = { sharedOnly: true, beforeId: before };
  try {
    const [rows, older] = await Promise.all([
      data.comments.latest(found.task.id, filter, COMMENTS_SHOWN),
      data.comments.count(found.task.id, filter),
    ]);
    return {
      comments: rows
        .reverse()
        .map((comment) => portalComment(comment, actor.membershipId)),
      earlier: Math.max(0, older - rows.length),
    };
  } catch (error) {
    // A cursor naming no Shared comment of this task.
    if (error instanceof NotFoundError) return null;
    throw error;
  }
}

/**
 * The versions of such a task that were shared with the client, newest first,
 * each with the decision made on it. Internal versions are left out of the
 * query itself; `versions` is empty while nothing was shared.
 */
export async function getPortalDeliverable(
  actor: WorkActor,
  key: unknown,
  db?: Db,
): Promise<{ versions: PortalVersion[] } | null> {
  if (!clientScope(actor)) return null;
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data, "client");
  if (!found || !can(actor, "task.view", found.facts)) return null;
  const [rows, approvals] = await Promise.all([
    data.deliverables.versions(found.task.id, { shared: true }),
    data.approvals.onTask(found.task.id),
  ]);
  return { versions: portalVersions(rows, approvals, actor.membershipId) };
}

/** How many requests wait for the viewer's company; null for the team. */
export async function getPortalApprovalCount(
  actor: WorkActor,
  db?: Db,
): Promise<number | null> {
  const scope = clientScope(actor);
  if (!scope) return null;
  const waiting = await forWorkspace(actor, db).approvals.waitingOf(
    scope.clientId,
  );
  return waiting.length;
}

export interface PortalInbox {
  /** How many wait for the company, whichever tab is shown. */
  waiting: number;
  /** The tab's requests: waiting ones newest sent first, decided ones newest decision first. */
  items: PortalApproval[];
}

/**
 * The approvals inbox of the viewer's company: "waiting" (anything else asks
 * for it too) or "decided" (at most 50, withdrawn requests left out). Only
 * requests about Shared tasks and shared versions.
 */
export async function getPortalApprovals(
  actor: WorkActor,
  tab: unknown,
  db?: Db,
): Promise<PortalInbox | null> {
  const scope = clientScope(actor);
  if (!scope) return null;
  const data = forWorkspace(actor, db);
  const waiting = await data.approvals.waitingOf(scope.clientId);
  const rows =
    parseTab(tab) === "decided"
      ? await data.approvals.decidedOf(scope.clientId, DECIDED_SHOWN)
      : waiting;
  return {
    waiting: waiting.length,
    items: rows.map((row) => portalApproval(row, actor.membershipId)),
  };
}

/**
 * One request of the viewer's company, in any state: it tells a client who
 * opened a request that has since been decided or withdrawn what became of it.
 * Null alike for another company's, another workspace's and a made-up id.
 */
export async function getPortalApproval(
  actor: WorkActor,
  id: unknown,
  db?: Db,
): Promise<PortalApproval | null> {
  const scope = clientScope(actor);
  if (!scope) return null;
  if (typeof id !== "string") return null;
  try {
    const row = await forWorkspace(actor, db).approvals.inboxFind(
      scope.clientId,
      id,
    );
    return row && portalApproval(row, actor.membershipId);
  } catch (error) {
    // Not an id at all.
    if (error instanceof NotFoundError) return null;
    throw error;
  }
}

export interface PortalDecisionPanel {
  /** The newest request on the task, in whatever state it is. */
  approval: PortalApproval;
  /** While it waits: the number of an older version it replaced, if any. */
  replaced: number | null;
}

/**
 * What the task page asks the client to decide: the newest request on a Shared
 * task of the viewer's company, with its state. Null when there is none, and
 * alike for another company's, another workspace's and Internal tasks.
 */
export async function getPortalDecision(
  actor: WorkActor,
  key: unknown,
  db?: Db,
): Promise<PortalDecisionPanel | null> {
  const scope = clientScope(actor);
  if (!scope) return null;
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data, "client");
  if (!found) return null;
  const records = await data.approvals.onTask(found.task.id);
  const [latest, before] = records;
  if (!latest) return null;
  const row = await data.approvals.inboxFind(scope.clientId, latest.id);
  if (!row) return null;
  let replaced: number | null = null;
  if (
    latest.status === "PENDING" &&
    before?.status === "SUPERSEDED" &&
    before.supersededByVersion !== null
  ) {
    const old = await data.deliverables.version(
      found.task.id,
      before.deliverableId,
    );
    replaced = old && old.sharedAt !== null ? old.version : null;
  }
  return {
    approval: portalApproval(row, actor.membershipId),
    replaced,
  };
}
