// Bulk edit of status, assignee or dates on the dashboard list (E06 S54).
//
// Each task is its own transaction and goes through the same inner paths as a
// single edit (holdVisibleTask, applyStatus, applyFields), so the lock order
// (workspace, membership, task), the version check, the role table, the review
// and deliverable rules, who may be given a task, the date order and the
// activity entries are the ones of a single edit and cannot drift. A task that
// is skipped writes nothing, and one that fails never undoes another. No
// Next.js imports.
import { BULK_CAP, readChange, type BulkChange, type BulkReason, type Skipped } from "../../lib/bulk-edit";
import {
  checkTaskEdit,
  taskNumber,
  type TaskChanges,
  type TaskErrors,
} from "../../lib/task";
import { forWorkspace, type ScopedData } from "../data";
import { logFailure } from "../log";
import { can, scopeFor } from "../policy/permissions";
import type { Db, WorkActor } from "./actor";
import { applyStatus } from "./task-status";
import { workspaceStatuses } from "./statuses";
import {
  applyFields,
  holdVisibleTask,
  mayEverOwn,
  type UpdateTaskOutcome,
} from "./tasks";

/** Only an Admin or a Manager edits in bulk, and only from the dashboard. */
export const mayBulkEdit = (actor: WorkActor) =>
  (actor.role === "ADMIN" || actor.role === "MANAGER") &&
  scopeFor(actor.role, "dashboard.view") !== "none";

export interface BulkItem {
  key: string;
  /** The version of the task as the list showed it. */
  version: number;
}

export type BulkOutcome =
  /** This actor may not edit in bulk at all. Nothing was changed. */
  | { status: "denied" }
  | { status: "too-many"; max: number }
  /** Moving to Completed needs `confirmCompleted`. Nothing was changed. */
  | { status: "needs-confirmation" }
  /** The dates are not dates. Nothing was changed. */
  | { status: "invalid"; errors: TaskErrors }
  /** The status chosen is gone. Nothing was changed. */
  | { status: "unavailable" }
  | { status: "ok"; updated: string[]; skipped: Skipped[] };

/** What the per-task step found: it was written, or why it was left alone. */
type Step = "updated" | BulkReason | { reason: "open-subtasks"; open: string[] };

const dayOf = (date: Date | null) => date?.toISOString().slice(0, 10) ?? "";

/** From what a single edit said to the words of the result. */
function reasonOf(outcome: UpdateTaskOutcome): Step {
  switch (outcome.status) {
    case "ok":
      return "updated";
    case "denied":
      return "not-found";
    case "not-allowed":
      return "not-allowed";
    case "conflict":
      return "changed";
    case "invalid":
      if (outcome.errors.ownerId) return "owner-not-allowed";
      if (outcome.errors.dueDate || outcome.errors.startDate) return "date-order";
      return "changed";
  }
}

/** One task, inside its own transaction. */
async function editOne(
  actor: WorkActor,
  number: number,
  seen: number,
  change: BulkChange,
  changes: TaskChanges | null,
  tx: ScopedData,
): Promise<Step> {
  const held = await holdVisibleTask(actor, number, tx);
  if (!held) return "not-found";
  const { task, facts } = held;
  const action =
    change.kind === "status"
      ? "task.editStatus"
      : change.kind === "assignee"
        ? "task.assign"
        : "task.editDates";
  if (!can(actor, action, facts)) return "not-allowed";
  if (task.version !== seen) return "changed";

  if (change.kind === "status") {
    if (task.statusId === change.statusId) return "unchanged";
    // No confirm step here (E08 S64): a parent with open subtasks is skipped,
    // and the person opens that task to confirm completing it.
    const outcome = await applyStatus(actor, held, change.statusId, seen, tx, {
      confirmOpenSubtasks: false,
    });
    switch (outcome.status) {
      case "ok":
        return "updated";
      case "denied":
        return "not-allowed";
      case "review-pending":
        return "review-pending";
      case "needs-deliverable":
        return "needs-deliverable";
      case "open-subtasks":
        return {
          reason: "open-subtasks",
          open: outcome.open.map((one) => one.key),
        };
      default:
        return "changed";
    }
  }
  if (change.kind === "assignee") {
    if (task.ownerId === change.ownerId) return "unchanged";
    return reasonOf(
      await applyFields(actor, task, { ownerId: change.ownerId }, tx),
    );
  }
  const sent = changes ?? {};
  const same =
    (sent.startDate === undefined ||
      dayOf(sent.startDate) === dayOf(task.startDate)) &&
    (sent.dueDate === undefined || dayOf(sent.dueDate) === dayOf(task.dueDate));
  if (same) return "unchanged";
  return reasonOf(await applyFields(actor, task, sent, tx));
}

/**
 * Applies one change to many tasks. Each task is checked on its own: the result
 * lists the keys that were updated and, for every other one, why it was not.
 * Moving tasks to a Completed-category status needs `confirmCompleted`.
 */
export async function bulkUpdate(
  actor: WorkActor,
  items: unknown,
  change: unknown,
  options: { confirmCompleted?: boolean },
  db?: Db,
): Promise<BulkOutcome> {
  if (!mayBulkEdit(actor)) return { status: "denied" };
  if (!Array.isArray(items) || items.length === 0) {
    throw new TypeError("Not a selection.");
  }
  if (items.length > BULK_CAP) return { status: "too-many", max: BULK_CAP };
  const asked = new Map<string, number>();
  for (const item of items as Partial<BulkItem>[]) {
    if (
      typeof item !== "object" ||
      item === null ||
      typeof item.key !== "string" ||
      typeof item.version !== "number" ||
      !Number.isInteger(item.version)
    ) {
      throw new TypeError("Not a selection.");
    }
    if (!asked.has(item.key)) asked.set(item.key, item.version);
  }
  const read = readChange(change);
  if (!read) throw new TypeError("Not a change.");

  const data = forWorkspace(actor, db);
  let changes: TaskChanges | null = null;
  if (read.kind === "status") {
    const statuses = await workspaceStatuses(data);
    const to = statuses.find((status) => status.id === read.statusId);
    if (!to) return { status: "unavailable" };
    if (to.category === "DONE" && options.confirmCompleted !== true) {
      return { status: "needs-confirmation" };
    }
  } else if (read.kind === "dates") {
    const { kind, ...sent } = read;
    void kind;
    const checked = checkTaskEdit(sent);
    if (checked.status === "malformed") throw new TypeError("Not a change.");
    if (checked.status === "invalid") {
      return { status: "invalid", errors: checked.errors };
    }
    changes = checked.changes;
  }

  const updated: string[] = [];
  const skipped: Skipped[] = [];
  // One after the other: each holds the workspace's lock for its own turn.
  for (const [key, version] of asked) {
    const number = taskNumber(key);
    if (number === null) {
      skipped.push({ key, reason: "not-found" });
      continue;
    }
    let step: Step;
    try {
      step = await data.transaction((tx) =>
        editOne(actor, number, version, read, changes, tx),
      );
    } catch (error) {
      // Its own transaction is undone; the others stand.
      logFailure("bulk-edit-task-failed", error);
      step = "failed";
    }
    if (step === "updated") updated.push(key);
    else if (typeof step === "object") skipped.push({ key, ...step });
    else skipped.push({ key, reason: step });
  }
  return { status: "ok", updated, skipped };
}

export interface BulkOptions {
  statuses: { id: string; name: string; completed: boolean }[];
  /** People a task may be given, A to Z; each task is still checked on its own. */
  owners: { id: string; label: string; role: string }[];
}

/** What the bulk bar offers; null for someone who may not edit in bulk. */
export async function getBulkOptions(
  actor: WorkActor,
  db?: Db,
): Promise<BulkOptions | null> {
  if (!mayBulkEdit(actor)) return null;
  const data = forWorkspace(actor, db);
  const [statuses, people] = await Promise.all([
    workspaceStatuses(data),
    data.members.people(),
  ]);
  return {
    statuses: statuses.map((status) => ({
      id: status.id,
      name: status.name,
      completed: status.category === "DONE",
    })),
    owners: people
      .filter(mayEverOwn)
      .map((person) => ({
        id: person.id,
        label: person.name ?? person.email,
        role: person.role,
      }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  };
}
