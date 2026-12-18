// Subtasks (E08 S64): the rules between a parent and its subtasks, how progress
// reads, and the words of the refusals. Shared by the task page, the lists and
// the server, which checks every rule again; the database holds the same ones
// in a trigger. Pure: no I/O.
import { checklistProgress, progressWords, type Progress } from "./checklist";

export type Visibility = "INTERNAL" | "SHARED";

/** What the rules need to know about the task that would become a subtask. */
export interface ChildFacts {
  id: string;
  clientId: string | null;
  visibility: Visibility;
  /** It has subtasks of its own. */
  hasSubtasks: boolean;
}

/** And about the task it would go under. */
export interface ParentFacts {
  id: string;
  /** Set when the parent is itself a subtask. */
  parentId: string | null;
  clientId: string | null;
  visibility: Visibility;
}

export type SubtaskRefusal =
  | "itself"
  | "parent-is-subtask"
  | "has-subtasks"
  | "other-client"
  | "shared-under-internal";

/** Why this task may not go under that parent; null when it may. */
export function whyNotSubtask(
  child: ChildFacts,
  parent: ParentFacts,
): SubtaskRefusal | null {
  if (child.id === parent.id) return "itself";
  // One level only, both ways.
  if (parent.parentId !== null) return "parent-is-subtask";
  if (child.hasSubtasks) return "has-subtasks";
  if (child.clientId !== parent.clientId) return "other-client";
  if (child.visibility === "SHARED" && parent.visibility !== "SHARED") {
    return "shared-under-internal";
  }
  return null;
}

export const REFUSALS: Record<SubtaskRefusal, string> = {
  itself: "A task cannot be its own subtask.",
  "parent-is-subtask":
    "That task is already a subtask, and subtasks cannot have subtasks.",
  "has-subtasks": "A task that has subtasks cannot become a subtask.",
  "other-client": "A subtask has the client of its parent.",
  "shared-under-internal":
    "A subtask cannot be shared while its parent task is Internal.",
};

/** The three words a visible subtask is counted by. */
export interface Counted {
  /** The status is in a Done category. */
  done: boolean;
}

export const subtaskProgress = (items: readonly Counted[]): Progress =>
  checklistProgress(items);

/** "1 of 3 done", or "All 3 done"; null with no subtasks (the panel). */
export const subtaskWords = (progress: Progress): string | null =>
  progressWords(progress);

/** "1 of 3 subtasks done" (the list row); null with no subtasks. */
export function rowWords({
  done,
  total,
}: {
  done: number;
  total: number;
}): string | null {
  if (total <= 0) return null;
  return done === total
    ? `All ${total} ${total === 1 ? "subtask" : "subtasks"} done`
    : `${done} of ${total} ${total === 1 ? "subtask" : "subtasks"} done`;
}

/** "1 of 3 subtasks" (a Kanban card). */
export const cardWords = ({ done, total }: { done: number; total: number }) =>
  total > 0 ? `${done} of ${total} ${total === 1 ? "subtask" : "subtasks"}` : null;

/** "1 open subtask" or "2 open subtasks". */
export const openWords = (count: number) =>
  `${count} open ${count === 1 ? "subtask" : "subtasks"}`;

/** "Subtask of T-142": the marker on a subtask's row. */
export const markerWords = (parentKey: string) => `Subtask of ${parentKey}`;

/** The persistent line on a Done parent whose subtasks are still open. */
export const stillOpenLine = (count: number) =>
  `This task is Done but ${count} ${count === 1 ? "subtask is" : "subtasks are"} still open.`;

/** The toast and live message once a parent was completed anyway. */
export const completedAnyway = (key: string, name: string, open: number) =>
  `${key} is now ${name}. ${open} ${open === 1 ? "subtask is" : "subtasks are"} still open.`;

/** The reason a bulk edit or the board gives for leaving a parent as it was. */
export const hasOpenWords = (count: number) =>
  `Has ${count} open ${count === 1 ? "subtask" : "subtasks"}`;

/** What the person can do instead (bulk edit, the Kanban board). */
export const COMPLETE_FIRST =
  "Complete them first, or open the task and confirm completing it there.";

/** The refusal when a parent with Shared subtasks is made Internal. */
export function sharedSubtasksBlock(keys: readonly string[]): string {
  const list = keys.join(", ");
  return keys.length === 1
    ? `Subtask ${list} is shared with the client. Make it Internal first, then change this task.`
    : `${keys.length} subtasks are shared with the client (${list}). Make them Internal first, then change this task.`;
}

/** The refusal when a Shared subtask is asked of an Internal parent. */
export const parentInternalLine = (parentKey: string) =>
  `Not available: the parent task ${parentKey} is Internal. A client cannot see a subtask of a task they cannot see.`;

/** At most this many subtasks listed in the completion dialog's own text. */
export const DIALOG_LIST = 10;
