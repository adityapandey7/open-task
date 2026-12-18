// Checklists (E08 S63): progress, limits and the wording of the count. Shared
// by the task page, the task list and the server. Pure: no I/O.
import { composed } from "./client-work";
import { BLANK, CONTROL, PASTED } from "./sign-up";
import type { TextCheck } from "./task-activity";

/** Longer lists belong in subtasks (S64). */
export const CHECKLIST_MAX_ITEMS = 50;
export const CHECKLIST_TEXT_MAX = 200;
/** The character counter shows from this many characters on. */
export const CHECKLIST_COUNTER_FROM = 160;
/** A quiet "N more fit" line shows from this many items on. */
export const CHECKLIST_HINT_FROM = 45;
/** How long the Undo line after a removal stays. */
export const CHECKLIST_UNDO_MS = 10_000;

export interface Progress {
  done: number;
  total: number;
  /** Whole percent, 0 to 100, for the bar. */
  percent: number;
  /** Every item is ticked (and there is at least one). */
  all: boolean;
}

/** Counted in characters, not UTF-16 units, as the database does. */
export const characters = (value: string) => [...value].length;

export function checklistProgress(items: readonly { done: boolean }[]): Progress {
  const total = items.length;
  const done = items.filter((item) => item.done).length;
  return {
    done,
    total,
    percent: total === 0 ? 0 : Math.round((done / total) * 100),
    all: total > 0 && done === total,
  };
}

/** "2 of 5 done", or "All 5 done"; null with no items. */
export function progressWords({ done, total, all }: Progress): string | null {
  if (total === 0) return null;
  return all ? `All ${total} done` : `${done} of ${total} done`;
}

/** The list-row chip: "2/5" and its name for screen readers. */
export function chipFor(progress: Pick<Progress, "done" | "total">): {
  label: string;
  name: string;
  all: boolean;
} | null {
  const { done, total } = progress;
  if (total <= 0) return null;
  const all = done === total;
  return {
    label: `${done}/${total}`,
    name: all
      ? `Checklist: all ${total} done`
      : `Checklist: ${done} of ${total} done`,
    all,
  };
}

/** The quiet line from 45 items on; null before that and at the limit. */
export function spaceLeftHint(total: number): string | null {
  if (total < CHECKLIST_HINT_FROM || total >= CHECKLIST_MAX_ITEMS) return null;
  const left = CHECKLIST_MAX_ITEMS - total;
  return `${left} more ${left === 1 ? "item fits" : "items fit"} (${total} of ${CHECKLIST_MAX_ITEMS} used).`;
}

export const CHECKLIST_FULL_TITLE = `This checklist is full (${CHECKLIST_MAX_ITEMS} items).`;
export const CHECKLIST_FULL_TEXT =
  "Remove an item to add another, or move later steps into subtasks.";
export const EMPTY_TO_ADD = "Type the step to add, then press Add item.";
export const EMPTY_TO_EDIT =
  "The step cannot be empty. Type it, or Cancel to keep the old text.";

/** What the text is once blank space around it and doubled spaces are gone. */
export function cleanItemText(value: string): string {
  return (composed(value) as string)
    .replace(PASTED, " ")
    .replace(/ {2,}/g, " ")
    .trim();
}

/** "Too long. Remove 31 characters." */
export function tooLong(count: number): string {
  const over = count - CHECKLIST_TEXT_MAX;
  return `Too long. Remove ${over} ${over === 1 ? "character" : "characters"}.`;
}

/** One item's text, as typed. `empty` is the message for nothing typed. */
export function checkItemText(
  input: unknown,
  empty: string = EMPTY_TO_ADD,
): TextCheck {
  if (typeof input !== "string") return { status: "malformed" };
  const value = cleanItemText(input);
  if (CONTROL.test(value) || !value.isWellFormed()) {
    return { status: "malformed" };
  }
  if (value.replace(BLANK, "") === "") {
    return { status: "invalid", error: empty };
  }
  const long = characters(value);
  return long > CHECKLIST_TEXT_MAX
    ? { status: "invalid", error: tooLong(long) }
    : { status: "ok", value };
}
