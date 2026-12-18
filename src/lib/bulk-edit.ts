// Bulk edit of tasks on the dashboard list (E06 S54): what one request may
// carry, why a task is skipped, and how a range of rows is chosen. Pure: no I/O.

/** At most this many tasks in one request (a safety net: a page holds 25). */
export const BULK_CAP = 100;

/** What a bulk request changes, one kind at a time. */
export type BulkChange =
  | { kind: "status"; statusId: string }
  | { kind: "assignee"; ownerId: string }
  /** "" clears a date; a field left out stays as it is. */
  | { kind: "dates"; startDate?: string; dueDate?: string };

/** Why a task was left as it was. Words come from `REASONS`. */
export type BulkReason =
  | "not-found"
  | "not-allowed"
  | "changed"
  | "review-pending"
  | "needs-deliverable"
  | "owner-not-allowed"
  | "date-order"
  | "unchanged"
  | "open-subtasks"
  | "failed";

export interface Skipped {
  key: string;
  reason: BulkReason;
  /** For "open-subtasks" (E08 S64): the keys of the subtasks still open. */
  open?: string[];
}

/** Plain words for each reason: what happened and what to do. */
export const REASONS: Record<BulkReason, { title: string; hint: string }> = {
  "not-found": {
    title: "Not found",
    hint: "This task is not available to you any more.",
  },
  "not-allowed": {
    title: "Not allowed",
    hint: "You may not make this change on this task.",
  },
  changed: {
    title: "Changed by someone else",
    hint: "It changed after this list loaded. Reload the list and try again.",
  },
  "review-pending": {
    title: "Needs a review decision",
    hint: "The task is under review. Only someone who could decide the review can complete it.",
  },
  "needs-deliverable": {
    title: "No deliverable",
    hint: "Attach a file or link on the task, then try again.",
  },
  "owner-not-allowed": {
    title: "Assignee not allowed",
    hint: "This person cannot be given this task: they are deactivated or do not work on its client.",
  },
  "date-order": {
    title: "Date order",
    hint: "The due date would be before the start date. Change the start date as well, or choose a later due date.",
  },
  unchanged: {
    title: "Already set",
    hint: "The task already has this value, so nothing was changed.",
  },
  // The title carries the count where the keys are known: see `reasonTitle`.
  "open-subtasks": {
    title: "Has open subtasks",
    hint: "Complete them first, or open the task and confirm completing it there.",
  },
  failed: {
    title: "Could not be saved",
    hint: "Something went wrong on our side. Reload the list and try again.",
  },
};

/** "Has 2 open subtasks" where the keys are known, else the plain title. */
export function reasonTitle(skipped: Skipped): string {
  return skipped.reason === "open-subtasks" && skipped.open?.length
    ? `Has ${skipped.open.length} open ${skipped.open.length === 1 ? "subtask" : "subtasks"}`
    : REASONS[skipped.reason].title;
}

/** "Complete T-151 and T-153 first, or open T-142 and confirm completing it there." */
export function reasonHint(skipped: Skipped): string {
  const open = skipped.open ?? [];
  if (skipped.reason !== "open-subtasks" || open.length === 0) {
    return REASONS[skipped.reason].hint;
  }
  const shown = open.slice(0, 3);
  const more = open.length - shown.length;
  const list =
    more > 0
      ? `${shown.join(", ")} and ${more} more`
      : shown.length === 1
        ? shown[0]
        : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
  return `Complete ${list} first, or open ${skipped.key} and confirm completing it there.`;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The change as the server will read it, or null if it is not one. A date that
 * is not a day is refused by the server's own date check (with its message).
 */
export function readChange(value: unknown): BulkChange | null {
  if (typeof value !== "object" || value === null) return null;
  const change = value as Record<string, unknown>;
  if (change.kind === "status") {
    return typeof change.statusId === "string" && change.statusId
      ? { kind: "status", statusId: change.statusId }
      : null;
  }
  if (change.kind === "assignee") {
    return typeof change.ownerId === "string" && change.ownerId
      ? { kind: "assignee", ownerId: change.ownerId }
      : null;
  }
  if (change.kind === "dates") {
    const out: { kind: "dates"; startDate?: string; dueDate?: string } = {
      kind: "dates",
    };
    for (const field of ["startDate", "dueDate"] as const) {
      if (Object.hasOwn(change, field)) {
        const day = change[field];
        if (typeof day !== "string" || (day !== "" && !DAY.test(day))) {
          return null;
        }
        out[field] = day;
      }
    }
    return out.startDate === undefined && out.dueDate === undefined ? null : out;
  }
  return null;
}

/** The keys from one row to another, both included, in list order. */
export function keysBetween(
  keys: readonly string[],
  from: string,
  to: string,
): string[] {
  const a = keys.indexOf(from);
  const b = keys.indexOf(to);
  if (a === -1 || b === -1) return [to];
  return keys.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** "1 task" or "7 tasks". */
export const taskCount = (count: number) =>
  `${count} ${count === 1 ? "task" : "tasks"}`;

/** The three ways to change a date field in the bar. */
export type DateMode = "keep" | "set" | "clear";

export interface DateChoice {
  mode: DateMode;
  /** The day, when `mode` is "set" (yyyy-mm-dd). */
  value: string;
}

/** The dates part of a change from the two choices; null if there is none. */
export function datesChange(
  start: DateChoice,
  due: DateChoice,
): Extract<BulkChange, { kind: "dates" }> | null {
  const change: Extract<BulkChange, { kind: "dates" }> = { kind: "dates" };
  for (const [field, choice] of [
    ["startDate", start],
    ["dueDate", due],
  ] as const) {
    if (choice.mode === "clear") change[field] = "";
    if (choice.mode === "set") {
      if (!DAY.test(choice.value)) return null;
      change[field] = choice.value;
    }
  }
  return change.startDate === undefined && change.dueDate === undefined
    ? null
    : change;
}

/** Why Apply is off, or null when it may be pressed. */
export function applyBlocker(
  kind: BulkChange["kind"],
  chosen: { statusId: string; ownerId: string; start: DateChoice; due: DateChoice },
): string | null {
  if (kind === "status") {
    return chosen.statusId ? null : "Choose a new status to continue.";
  }
  if (kind === "assignee") {
    return chosen.ownerId ? null : "Choose a person to continue.";
  }
  for (const [label, choice] of [
    ["Start date", chosen.start],
    ["Due date", chosen.due],
  ] as const) {
    if (choice.mode === "set" && !DAY.test(choice.value)) {
      return `Choose a date for ${label}, or change it to No change.`;
    }
  }
  return datesChange(chosen.start, chosen.due)
    ? null
    : "Choose a date to set or clear to continue.";
}
