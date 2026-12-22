// One-tap status changes, sending a task for review and a manager's decision on
// it (S27). They write through the same path and lock order as an edit
// (workspace, then membership, then task) and log what changed. Every function
// checks the actor itself. No Next.js imports.
import { moment, weekdayDay } from "../../lib/dates";
import { taskKey, taskNumber } from "../../lib/task";
import { daysBetween, localToday } from "../../lib/work-day";
import { checkComment } from "../../lib/task-activity";
import {
  forWorkspace,
  type ScopedData,
  type StatusRecord,
  type TaskRow,
} from "../data";
import { can, scopeFor, type Facts } from "../policy/permissions";
import { changesBetween, recordChanges, type Change } from "./activity";
import type { Db, WorkActor } from "./actor";
import { insertComment } from "./comments";
import { settleReport } from "./report-flag";
import { statusWithRole, workspaceStatuses } from "./statuses";
import {
  findVisibleTask,
  holdVisibleTask,
  openSubtasksOf,
  type HeldTask,
} from "./tasks";

/** A status someone may move a task to. */
export interface StatusChoice {
  id: string;
  name: string;
  category: StatusRecord["category"];
  /** The review status needs a deliverable first. */
  needsDeliverable: boolean;
  /** This is the review status (the status role), whatever it is named. */
  review: boolean;
}

/**
 * Whether the actor could decide a review on this task: an Admin always, a
 * Manager only within their clients and never on a task they own. The same
 * rule decides a review and guards moving a task out of review to Completed.
 */
export function couldDecideReview(
  actor: { role: WorkActor["role"] },
  facts: Facts,
): boolean {
  return (
    can(actor, "approval.decide", facts) &&
    (actor.role === "ADMIN" || !facts.isTaskOwner)
  );
}

const named = (person: { name: string | null; email: string }) =>
  person.name ?? person.email;

export const toChoice = (status: StatusRecord): StatusChoice => ({
  id: status.id,
  name: status.name,
  category: status.category,
  needsDeliverable: status.role === "REVIEW",
  review: status.role === "REVIEW",
});

/** One subtask that is not Done, as the completion warning lists it (E08 S64). */
export interface OpenSubtask {
  key: string;
  title: string;
  owner: string;
  status: string;
  /** "Tue 22 Dec", or null without a due date. */
  due: string | null;
  overdue: boolean;
}

/**
 * Completing a parent with open subtasks needs `confirmOpenSubtasks: true`
 * (E08 S64). The task page and My Work send it after the person confirms in
 * the dialog; the Kanban board and the bulk edit never do, so they refuse.
 */
export interface StatusOptions {
  confirmOpenSubtasks?: boolean;
  /**
   * Only for confirming a reported "Done" (E10 S86): the move is the confirmation,
   * with this note. Completing a task under review this way also approves the
   * review. Every other completion just clears the flag.
   */
  confirmReport?: { note: string | null };
}

/** Why a change could not be made, or that it was. */
export type StatusOutcome =
  /** No such task for this actor (any more), or they may not do this. */
  | { status: "denied" }
  /** Someone changed the task, or its statuses, after the page was drawn. */
  | { status: "changed" }
  /** The review status needs a deliverable on the task. */
  | { status: "needs-deliverable" }
  /** Under review: only someone who could decide it may complete it. */
  | { status: "review-pending" }
  /** No status has the job this needs; an Admin must give one the role. */
  | { status: "unavailable"; role: "REVIEW" | "CHANGES" }
  /** Completing it leaves subtasks open: nothing was saved; confirm to go on. */
  | { status: "open-subtasks"; open: OpenSubtask[] }
  /** `openSubtasks` is how many were left open by a confirmed completion. */
  | { status: "ok"; name: string; openSubtasks?: number };

/** What the task's status is changed from and to, as the log words it. */
const statusChange = (from: StatusRecord | undefined, to: StatusRecord) =>
  changesBetween({ status: from?.name ?? "" }, { status: to.name });

/** The log's own words for why the status changed. */
type Reason = "sent" | "approved" | "changes";

interface Moving {
  task: TaskRow;
  to: StatusRecord;
  from: StatusRecord | undefined;
  /** Written after the status entry, in the same transaction. */
  reason?: Reason;
  /** Subtasks left open by a confirmed completion (E08 S64), for the log. */
  leftOpen?: number;
  /** Runs inside the transaction, once the move has been saved. */
  after?: (tx: ScopedData) => Promise<void>;
  /** The move confirms a reported "Done" (E10 S86). */
  confirm?: { note: string | null };
}

/** Saves the new status and its log entries. False if the task moved on. */
async function move(
  actor: WorkActor,
  tx: ScopedData,
  { task, to, from, reason, leftOpen, after, confirm }: Moving,
): Promise<boolean> {
  const changes: Change[] = statusChange(from, to);
  if (reason) changes.push({ field: "review", oldValue: null, newValue: reason });
  if (leftOpen) {
    changes.push({
      field: "subtasksOpen",
      oldValue: null,
      newValue: String(leftOpen),
    });
  }
  if (!(await tx.tasks.update(task.id, task.version, { ...task, statusId: to.id }))) {
    return false;
  }
  await recordChanges(
    tx,
    { actorId: actor.membershipId, source: "APP" },
    { entityType: "task", entityId: task.id },
    changes,
  );
  // A completed task keeps no "Reported done" flag (E10 S86): a confirmation says
  // so with the confirmer's name; any other completion clears it.
  if (to.category === "DONE") {
    await settleReport(
      tx,
      actor.membershipId,
      task.id,
      confirm ? "confirmed" : "cleared",
      confirm?.note ?? null,
    );
  }
  await after?.(tx);
  return true;
}

function checkedVersion(version: unknown): number {
  if (typeof version !== "number" || !Number.isInteger(version)) {
    throw new TypeError("Not a version.");
  }
  return version;
}

/**
 * Changes a task's status in one step. The role table decides who may: the
 * owner, an Admin, a Manager within their clients. The review status is only
 * for a task with a deliverable. Nothing is saved unless the task is still at
 * the version the person saw.
 */
export async function setStatus(
  actor: WorkActor,
  key: unknown,
  statusId: unknown,
  version: unknown,
  db?: Db,
  options: StatusOptions = {},
): Promise<StatusOutcome> {
  const number = taskNumber(key);
  const seen = checkedVersion(version);
  if (typeof statusId !== "string") throw new TypeError("Not a status.");
  if (scopeFor(actor.role, "task.view") === "none" || number === null) {
    return { status: "denied" };
  }
  return forWorkspace(actor, db).transaction(
    async (tx): Promise<StatusOutcome> => {
      const held = await holdVisibleTask(actor, number, tx);
      if (!held) return { status: "denied" };
      return applyStatus(actor, held, statusId, seen, tx, options);
    },
  );
}

/**
 * The rest of a status change, once the task is held inside a transaction (the
 * one-tap change and the bulk edit both end here, so they cannot disagree on
 * who may, on the review rules or on the deliverable rule).
 */
export async function applyStatus(
  actor: WorkActor,
  held: HeldTask,
  statusId: string,
  seen: number,
  tx: ScopedData,
  options: StatusOptions = {},
): Promise<StatusOutcome> {
  if (!can(actor, "task.editStatus", held.facts)) return { status: "denied" };
  const { task } = held;
  if (task.version !== seen) return { status: "changed" };
  const statuses = await workspaceStatuses(tx);
  const to = statuses.find((status) => status.id === statusId);
  if (!to) return { status: "changed" };
  const from = statuses.find((status) => status.id === task.statusId);
  // Already there: nothing to write or log.
  if (to.id === task.statusId) return { status: "ok", name: to.name };
  // Completing a task under review is the reviewer's decision.
  if (
    from?.role === "REVIEW" &&
    to.category === "DONE" &&
    !couldDecideReview(actor, held.facts)
  ) {
    return { status: "review-pending" };
  }
  const sending = to.role === "REVIEW";
  if (sending && !(await tx.deliverables.find(task.id))) {
    return { status: "needs-deliverable" };
  }
  // Completing a parent leaves its open subtasks open (E08 S64): only after
  // the person confirmed, and the server asks every time, so a stale or forged
  // request cannot skip the warning.
  let open: OpenSubtask[] = [];
  if (to.category === "DONE" && from?.category !== "DONE") {
    open = await openSubtasksFor(tx, task.id);
    if (open.length > 0 && options.confirmOpenSubtasks !== true) {
      return { status: "open-subtasks", open };
    }
  }
  const saved = await move(actor, tx, {
    task,
    to,
    from,
    reason: sending
      ? "sent"
      : options.confirmReport && from?.role === "REVIEW"
        ? "approved"
        : undefined,
    leftOpen: open.length,
    confirm: options.confirmReport,
  });
  if (!saved) return { status: "changed" };
  return {
    status: "ok",
    name: to.name,
    ...(open.length > 0 ? { openSubtasks: open.length } : {}),
  };
}

/** The open subtasks of a task, worded for the completion warning. */
async function openSubtasksFor(
  tx: ScopedData,
  taskId: string,
): Promise<OpenSubtask[]> {
  const today = localToday(new Date());
  return (await openSubtasksOf(tx, taskId)).map((one) => ({
    key: taskKey(one.number),
    title: one.title,
    owner: named(one.owner),
    status: one.status.name,
    due: one.dueDate && weekdayDay(one.dueDate),
    overdue: !!one.dueDate && daysBetween(one.dueDate, today) > 0,
  }));
}

/** Moves the task to the review status. Only with a deliverable. */
export async function sendForReview(
  actor: WorkActor,
  key: unknown,
  version: unknown,
  db?: Db,
): Promise<StatusOutcome> {
  const number = taskNumber(key);
  const seen = checkedVersion(version);
  if (scopeFor(actor.role, "task.view") === "none" || number === null) {
    return { status: "denied" };
  }
  return forWorkspace(actor, db).transaction(
    async (tx): Promise<StatusOutcome> => {
      const held = await holdVisibleTask(actor, number, tx);
      if (!held || !can(actor, "task.editStatus", held.facts)) {
        return { status: "denied" };
      }
      const { task } = held;
      if (task.version !== seen) return { status: "changed" };
      const statuses = await workspaceStatuses(tx);
      const to = statusWithRole(statuses, "REVIEW");
      if (!to) return { status: "unavailable", role: "REVIEW" };
      // Already under review: someone else sent it first.
      if (to.id === task.statusId) return { status: "changed" };
      if (!(await tx.deliverables.find(task.id))) {
        return { status: "needs-deliverable" };
      }
      const from = statuses.find((status) => status.id === task.statusId);
      const saved = await move(actor, tx, { task, to, from, reason: "sent" });
      return saved ? { status: "ok", name: to.name } : { status: "changed" };
    },
  );
}

export type Decision = "approve" | "changes";

export type DecisionOutcome =
  | { status: "denied" }
  | { status: "changed" }
  /** The note is missing (Request changes) or not acceptable. Nothing saved. */
  | { status: "invalid"; error: string }
  | { status: "unavailable"; role: "CHANGES" }
  | { status: "ok"; decision: Decision; name: string };

export const NO_NOTE = "Add a note so the owner knows what to change.";

/**
 * A manager's decision on a task under review. Approve moves it to the first
 * Completed-category status; Request changes to the status with role CHANGES,
 * with a note, which is posted as an Internal comment in the same transaction.
 * Admins decide anywhere; Managers only in their clients and never on a task
 * they own; everyone else is denied.
 */
export async function decideReview(
  actor: WorkActor,
  key: unknown,
  version: unknown,
  decision: unknown,
  note: unknown,
  db?: Db,
): Promise<DecisionOutcome> {
  const number = taskNumber(key);
  const seen = checkedVersion(version);
  if (decision !== "approve" && decision !== "changes") {
    throw new TypeError("Not a decision.");
  }
  if (note !== undefined && note !== null && typeof note !== "string") {
    throw new TypeError("Not a note.");
  }
  if (number === null || scopeFor(actor.role, "approval.decide") === "none") {
    return { status: "denied" };
  }
  // A note is optional when approving and required otherwise.
  const text = note ?? "";
  const blank = text.trim() === "";
  const checked = blank ? null : checkComment(text);
  if (checked?.status === "malformed") throw new TypeError("Not a note.");

  return forWorkspace(actor, db).transaction(
    async (tx): Promise<DecisionOutcome> => {
      const held = await holdVisibleTask(actor, number, tx);
      if (!held) return { status: "denied" };
      const { task, facts } = held;
      // Not even a Manager who may see it decides on their own work.
      if (!couldDecideReview(actor, facts)) {
        return { status: "denied" };
      }
      if (task.version !== seen) return { status: "changed" };
      const statuses = await workspaceStatuses(tx);
      const from = statuses.find((status) => status.id === task.statusId);
      if (from?.role !== "REVIEW") return { status: "changed" };

      if (checked?.status === "invalid") {
        return { status: "invalid", error: checked.error };
      }
      if (decision === "changes" && !checked) {
        return { status: "invalid", error: NO_NOTE };
      }
      const to =
        decision === "approve"
          ? statuses.find((status) => status.category === "DONE")
          : statusWithRole(statuses, "CHANGES");
      if (!to) {
        // Every category keeps a status, so only Request changes can lack one.
        return { status: "unavailable", role: "CHANGES" };
      }
      const saved = await move(actor, tx, {
        task,
        to,
        from,
        reason: decision === "approve" ? "approved" : "changes",
        after: async () => {
          if (checked?.status !== "ok") return;
          await insertComment(tx, actor, task.id, {
            body: checked.value,
            visibility: "INTERNAL",
            mentionIds: [],
          });
        },
      });
      return saved
        ? { status: "ok", decision, name: to.name }
        : { status: "changed" };
    },
  );
}

/** What the Status panel on a task shows and offers this actor. */
export interface StatusPanelView {
  version: number;
  current: { id: string; name: string };
  /** Empty for someone who may not change the status. */
  choices: StatusChoice[];
  hasDeliverable: boolean;
  /** Under review and this actor could not decide it: Completed is held back. */
  waitingForReviewer: boolean;
  /** Offer "Send for review". */
  canSend: boolean;
  /** The name of the status it moves the task to. */
  reviewName: string | null;
  decision:
    | null
    /** The actor may approve or request changes. */
    | {
        kind: "decide";
        /** "Neha Iyer sent this for review on 9 Dec 2026, 10:05 UTC." */
        sent: string | null;
        approveTo: string;
        changesTo: string | null;
        owner: string;
      }
    /** A Manager who owns the task: someone else decides. */
    | { kind: "own" };
}

/** Null if the actor may not see the task. */
export async function getStatusPanel(
  actor: WorkActor,
  key: unknown,
  db?: Db,
): Promise<StatusPanelView | null> {
  const data = forWorkspace(actor, db);
  const found = await findVisibleTask(actor, key, data);
  if (!found) return null;
  const { task, facts } = found;
  const statuses = await workspaceStatuses(data);
  const mayChange = can(actor, "task.editStatus", facts);
  const review = statusWithRole(statuses, "REVIEW");
  const inReview = task.status.role === "REVIEW";
  const hasDeliverable = !!(await data.deliverables.onTask(task.id));

  let decision: StatusPanelView["decision"] = null;
  const mayDecide =
    inReview &&
    (actor.role === "ADMIN" || actor.role === "MANAGER") &&
    can(actor, "approval.decide", facts);
  if (mayDecide) {
    if (actor.role === "MANAGER" && facts.isTaskOwner) {
      decision = { kind: "own" };
    } else {
      decision = {
        kind: "decide",
        sent: await sentLine(data, task.id),
        approveTo:
          statuses.find((status) => status.category === "DONE")?.name ?? "",
        changesTo: statusWithRole(statuses, "CHANGES")?.name ?? null,
        owner: named(task.owner),
      };
    }
  }
  return {
    version: task.version,
    current: { id: task.status.id, name: task.status.name },
    choices: mayChange ? statuses.map(toChoice) : [],
    hasDeliverable,
    waitingForReviewer: inReview && !couldDecideReview(actor, facts),
    canSend: mayChange && !!review && !inReview,
    reviewName: review?.name ?? null,
    decision,
  };
}

/** Who sent the task for review last, and when. Null if it is not recent. */
async function sentLine(
  data: ScopedData,
  taskId: string,
): Promise<string | null> {
  const recent = await data.activity.listFor("task", taskId, { take: 50 });
  const sent = recent.find(
    (entry) => entry.field === "review" && entry.newValue === "sent",
  );
  if (!sent) return null;
  const people = await data.members.people();
  const who = people.find((person) => person.id === sent.actorId);
  return `${who ? named(who) : "Someone"} sent this for review on ${moment(sent.createdAt)}.`;
}
