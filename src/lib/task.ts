// Shared by the task form and the server, so both agree on what is accepted.
import { composed } from "./client-work";
import { BLANK, CONTROL, PASTED } from "./sign-up";

export const TITLE_MAX_LENGTH = 200;
export const DESCRIPTION_MAX_LENGTH = 10_000;

export const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;
export type TaskPriority = (typeof PRIORITIES)[number];

export const PRIORITY_LABELS: Record<TaskPriority, string> = {
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
  URGENT: "Urgent",
};

export const VISIBILITY_LABELS = {
  INTERNAL: "Internal",
  SHARED: "Shared",
} as const;

/** The short ID people see and the address uses. */
export const taskKey = (number: number) => `T-${number}`;

/** The number in a short ID, or null for anything else. */
export function taskNumber(key: unknown): number | null {
  const match = typeof key === "string" && /^T-([1-9]\d{0,9})$/.exec(key);
  return match ? Number(match[1]) : null;
}

/** An owner on offer: `clientIds` null means they may own any task. */
export interface OwnerChoice {
  id: string;
  name: string;
  guest: boolean;
  /** For a Manager: only tasks of these clients. */
  clientIds: string[] | null;
}

export const mayOwn = (owner: OwnerChoice, clientId: string) =>
  owner.clientIds === null || owner.clientIds.includes(clientId);

/** What the form sends. Empty strings mean "none". */
export interface TaskInput {
  title: string;
  description: string;
  clientId: string;
  projectId: string;
  ownerId: string;
  statusId: string;
  priority: string;
  startDate: string;
  dueDate: string;
}

export type TaskField = keyof TaskInput;
export type TaskErrors = Partial<Record<TaskField | "visibility", string>>;

// In form order: focus goes to the first of these with an error.
export const TASK_FIELDS: TaskField[] = [
  "title",
  "description",
  "clientId",
  "projectId",
  "ownerId",
  "statusId",
  "priority",
  "startDate",
  "dueDate",
];

export interface TaskValues extends Omit<
  TaskInput,
  "priority" | "startDate" | "dueDate"
> {
  priority: TaskPriority;
  /** Midnight UTC of the day, or null. */
  startDate: Date | null;
  dueDate: Date | null;
}

export type TaskCheck =
  | { status: "ok"; values: TaskValues }
  | { status: "invalid"; errors: TaskErrors }
  /** Something the form cannot produce, so there is no message for it. */
  | { status: "malformed" };

/** Midnight UTC for "2026-12-15"; null for anything that is not such a day. */
export function parseDay(value: string): Date | null {
  if (!/^(19|2\d)\d\d-\d\d-\d\d$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  // Rejects 31 February, which would otherwise roll over.
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
    ? date
    : null;
}

// What the form, or a forged call, sent, as it would be stored.
const cleanTitle = (value: string) =>
  (composed(value) as string).replace(PASTED, " ").trim();

export const cleanDescription = (value: string) =>
  value
    .replace(/\r\n?/g, "\n")
    .replace(PASTED, " ")
    // Whatever else Postgres or a page could not show.
    .replace(/(?![\n\t])\p{Cc}/gu, "")
    .trim();

const unshowableTitle = (title: string) =>
  CONTROL.test(title) || !title.isWellFormed();

// Counted in characters, not UTF-16 units, as the database does. That is also
// why the inputs have no maxLength, which counts units.
function titleError(title: string): string | undefined {
  if (title.replace(BLANK, "") === "") return "Enter a title.";
  if ([...title].length > TITLE_MAX_LENGTH) {
    return `Use ${TITLE_MAX_LENGTH} characters or fewer.`;
  }
}

function descriptionError(description: string): string | undefined {
  if ([...description].length > DESCRIPTION_MAX_LENGTH) {
    return `Use ${DESCRIPTION_MAX_LENGTH.toLocaleString("en-US")} characters or fewer.`;
  }
}

const BAD_DATE = "Enter a valid date.";
export const DATES_OUT_OF_ORDER = "Due date cannot be before the start date.";

/** The same day is allowed. */
export const datesOutOfOrder = (start: Date | null, due: Date | null) =>
  start !== null && due !== null && due < start;

export function checkTask(input: unknown): TaskCheck {
  const raw = (input ?? {}) as Partial<Record<TaskField, unknown>>;
  if (!TASK_FIELDS.every((field) => typeof raw[field] === "string")) {
    return { status: "malformed" };
  }
  const sent = raw as TaskInput;
  const title = cleanTitle(sent.title);
  const description = cleanDescription(sent.description);
  const priority = PRIORITIES.find((value) => value === sent.priority);
  if (!priority || unshowableTitle(title) || !description.isWellFormed()) {
    return { status: "malformed" };
  }

  const errors: TaskErrors = {};
  const badTitle = titleError(title);
  if (badTitle) errors.title = badTitle;
  const badDescription = descriptionError(description);
  if (badDescription) errors.description = badDescription;
  const startDate = parseDay(sent.startDate);
  const dueDate = parseDay(sent.dueDate);
  if (sent.startDate && !startDate) errors.startDate = BAD_DATE;
  if (sent.dueDate && !dueDate) errors.dueDate = BAD_DATE;
  if (datesOutOfOrder(startDate, dueDate)) errors.dueDate = DATES_OUT_OF_ORDER;
  if (Object.keys(errors).length > 0) return { status: "invalid", errors };

  const { clientId, projectId, ownerId, statusId } = sent;
  return {
    status: "ok",
    values: {
      title,
      description,
      clientId,
      projectId,
      ownerId,
      statusId,
      priority,
      startDate,
      dueDate,
    },
  };
}

/** What can change after creation, in form order. */
export const EDITABLE_FIELDS = [
  "title",
  "description",
  "ownerId",
  "statusId",
  "priority",
  "startDate",
  "dueDate",
  "visibility",
] as const;
export type EditableField = (typeof EDITABLE_FIELDS)[number];

/** What an edit form sends: only the fields it offers. */
export type TaskEditInput = Partial<Record<EditableField, string>>;

export interface TaskChanges {
  title?: string;
  description?: string;
  ownerId?: string;
  statusId?: string;
  priority?: TaskPriority;
  startDate?: Date | null;
  dueDate?: Date | null;
  visibility?: keyof typeof VISIBILITY_LABELS;
}

export type TaskEditCheck =
  | { status: "ok"; changes: TaskChanges }
  | { status: "invalid"; errors: TaskErrors }
  | { status: "malformed" };

/** The editable fields that were sent. Anything else is ignored. */
export const sentFields = (input: unknown): EditableField[] =>
  EDITABLE_FIELDS.filter(
    (field) =>
      typeof input === "object" &&
      input !== null &&
      Object.hasOwn(input, field),
  );

/**
 * Checks an edit on its own. The server checks the date order again, against
 * the dates that were not sent.
 */
export function checkTaskEdit(input: unknown): TaskEditCheck {
  const fields = sentFields(input);
  const sent = (input ?? {}) as TaskEditInput;
  if (!fields.every((field) => typeof sent[field] === "string")) {
    return { status: "malformed" };
  }
  const changes: TaskChanges = {};
  const errors: TaskErrors = {};
  for (const field of fields) {
    const value = sent[field] as string;
    if (field === "title") {
      const title = cleanTitle(value);
      if (unshowableTitle(title)) return { status: "malformed" };
      const error = titleError(title);
      if (error) errors.title = error;
      changes.title = title;
    } else if (field === "description") {
      const description = cleanDescription(value);
      if (!description.isWellFormed()) return { status: "malformed" };
      const error = descriptionError(description);
      if (error) errors.description = error;
      changes.description = description;
    } else if (field === "priority") {
      changes.priority = PRIORITIES.find((priority) => priority === value);
      if (!changes.priority) return { status: "malformed" };
    } else if (field === "visibility") {
      if (value !== "INTERNAL" && value !== "SHARED") {
        return { status: "malformed" };
      }
      changes.visibility = value;
    } else if (field === "startDate" || field === "dueDate") {
      changes[field] = parseDay(value);
      if (value && !changes[field]) errors[field] = BAD_DATE;
    } else {
      changes[field] = value;
    }
  }
  if (datesOutOfOrder(changes.startDate ?? null, changes.dueDate ?? null)) {
    errors.dueDate = DATES_OUT_OF_ORDER;
  }
  return Object.keys(errors).length > 0
    ? { status: "invalid", errors }
    : { status: "ok", changes };
}
