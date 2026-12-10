// What the quick-add preview must have before it can be saved (S29). Pure. The
// rules are those of New task (S15): the server's createTask has the last word.
import type { QuickAddField, QuickAddResult } from "./quick-add";
import { checkTask, type TaskErrors, type TaskInput } from "./task";

/** A field of the preview that could not be filled in from the text. */
export type PreviewFlag = QuickAddField | "title";

export const FLAG_MESSAGES: Record<PreviewFlag, string> = {
  title: "We could not find a title in your text. Type one.",
  client: "We could not tell which client you meant. Choose one.",
  due: "We could not tell which date you meant. Choose one.",
  priority: "We could not tell which priority you meant. Choose one.",
};

/** Flagged fields, in the order the preview lists them. */
export function flagsOf(result: QuickAddResult): PreviewFlag[] {
  const flags: PreviewFlag[] = [];
  if (result.title.trim() === "") flags.push("title");
  for (const field of ["client", "due", "priority"] as const) {
    if (result.ambiguous.includes(field)) flags.push(field);
  }
  return flags;
}

/** How many fields were filled in from the text. */
export function readCount(result: QuickAddResult): number {
  return [
    result.title.trim(),
    result.clientId,
    result.dueDate,
    result.priority,
  ].filter(Boolean).length;
}

/**
 * What stops the task being saved. A title is always needed; a client only when
 * the role must file under one (a Manager). A flagged date or priority never
 * blocks: it is optional, or has a default.
 */
export function blockingProblems(
  values: Pick<TaskInput, "title" | "clientId"> & Partial<TaskInput>,
  clientRequired: boolean,
): TaskErrors {
  const check = checkTask({
    description: "",
    projectId: "",
    ownerId: "",
    statusId: "",
    priority: "MEDIUM",
    startDate: "",
    dueDate: "",
    ...values,
  });
  const errors: TaskErrors =
    check.status === "invalid" ? { ...check.errors } : {};
  if (check.status === "malformed" || errors.title === "Enter a title.") {
    errors.title = "Add a title before creating the task.";
  }
  if (clientRequired && !values.clientId) {
    errors.clientId = "Choose a client before creating the task.";
  }
  return errors;
}

/** Fields in the order they appear in the preview, for moving focus. */
export const PREVIEW_ORDER = [
  "title",
  "clientId",
  "dueDate",
  "priority",
  "ownerId",
] as const;
