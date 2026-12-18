// Custom field definitions (E08 S68): types, limits, validation and wording.
// Shared by the settings page and the server. Pure: no I/O, no framework.
import { composed } from "./client-work";
import { BLANK, CONTROL, PASTED } from "./sign-up";

export const FIELD_TYPES = ["TEXT", "NUMBER", "DATE", "DROPDOWN"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export const TYPE_LABELS: Record<FieldType, string> = {
  TEXT: "Text",
  NUMBER: "Number",
  DATE: "Date",
  DROPDOWN: "Dropdown",
};

/** Active fields; archived ones do not count. */
export const MAX_FIELDS = 20;
/** Options of one dropdown, retired ones included (their ids still exist). */
export const MAX_OPTIONS = 30;
export const NAME_MAX = 60;
export const OPTION_MAX = 60;

/** What the form says under the Type group, per type. */
export const TYPE_HINTS: Record<FieldType, string> = {
  TEXT: "Short text, up to 200 characters.",
  NUMBER: "A number, decimals allowed, for example 12.5. It can be filtered by range.",
  DATE: "A calendar date, no time. It can be filtered by a date range.",
  DROPDOWN: "People pick one option from your list.",
};
export const TYPE_LOCK_HINT =
  "You cannot change the type after you create the field.";

export const NAME_HINTS: Record<FieldType, string> = {
  TEXT: `Up to ${NAME_MAX} characters. Names are unique, ignoring upper and lower case.`,
  NUMBER: 'Put the unit in the name, for example "Retainer hours".',
  DATE: `Up to ${NAME_MAX} characters. Names are unique, ignoring upper and lower case.`,
  DROPDOWN: `Up to ${NAME_MAX} characters. Names are unique, ignoring upper and lower case.`,
};

export const isFieldType = (value: unknown): value is FieldType =>
  FIELD_TYPES.includes(value as FieldType);

/** Counted in characters, not UTF-16 units, as the database does. */
export const length = (value: string) => [...value].length;

type Text =
  | { status: "ok"; text: string }
  | { status: "empty" }
  | { status: "long"; length: number }
  /** Something the form cannot produce. */
  | { status: "malformed" };

function checkText(value: unknown, max: number): Text {
  if (typeof value !== "string") return { status: "malformed" };
  const composedText = composed(value.replace(PASTED, " "));
  if (typeof composedText !== "string") return { status: "malformed" };
  const text = composedText.trim();
  if (CONTROL.test(text) || !text.isWellFormed()) return { status: "malformed" };
  if (text.replace(BLANK, "") === "") return { status: "empty" };
  const count = length(text);
  return count > max ? { status: "long", length: count } : { status: "ok", text };
}

export const nameKey = (name: string) => name.toLowerCase();

export const NAME_EMPTY = "Enter a name for the field.";
export const nameTooLong = (count: number) =>
  `Use ${NAME_MAX} characters or fewer. This name has ${count}.`;
export const nameTaken = (existing: string) =>
  `A field named "${existing}" already exists. Names are not case sensitive. Choose a different name.`;
export const NAME_TAKEN_ARCHIVED =
  "An archived field already uses this name. Restore it instead, or choose a different name.";
export const OPTIONS_NONE = "Add at least one option.";
export const OPTIONS_FULL = `A dropdown can have ${MAX_OPTIONS} options. Remove one to add another.`;

/** One option as the form sends it: an id once it is saved. */
export interface OptionInput {
  id: string | null;
  name: unknown;
  /** Edit only: hidden from new choices, kept on tasks that have it. */
  retired?: boolean;
}

export interface CheckedOption {
  id: string | null;
  name: string;
  retired: boolean;
}

export interface FieldProblems {
  name?: string;
  /** For the dropdown's option list as a whole. */
  options?: string;
  /** By the option's index in the list sent. */
  option: Record<number, string>;
  /** The "Fix N things" lines, in page order. */
  summary: { target: "name" | "options" | number; text: string }[];
}

export type FieldCheck =
  | {
      status: "ok";
      name: string;
      type: FieldType;
      options: CheckedOption[];
    }
  | { status: "invalid"; problems: FieldProblems }
  | { status: "malformed" };

/**
 * Checks the name and (for a dropdown) the options. A new dropdown needs at
 * least one option; an edited one has no minimum (options can be retired).
 */
export function checkField(input: {
  name: unknown;
  type: unknown;
  options?: unknown;
  creating: boolean;
}): FieldCheck {
  if (!isFieldType(input.type)) return { status: "malformed" };
  const type = input.type;
  const problems: FieldProblems = { option: {}, summary: [] };
  const name = checkText(input.name, NAME_MAX);
  if (name.status === "malformed") return { status: "malformed" };
  if (name.status === "empty") problems.name = NAME_EMPTY;
  if (name.status === "long") problems.name = nameTooLong(name.length);
  if (problems.name) problems.summary.push({ target: "name", text: problems.name });

  const options: CheckedOption[] = [];
  if (type === "DROPDOWN") {
    if (!Array.isArray(input.options)) return { status: "malformed" };
    if (input.options.length > MAX_OPTIONS) {
      problems.options = OPTIONS_FULL;
      problems.summary.push({ target: "options", text: OPTIONS_FULL });
    }
    const seen = new Map<string, number>();
    for (const [index, raw] of input.options.entries()) {
      if (typeof raw !== "object" || raw === null) return { status: "malformed" };
      const item = raw as OptionInput;
      if (item.id !== null && typeof item.id !== "string") {
        return { status: "malformed" };
      }
      const text = checkText(item.name, OPTION_MAX);
      if (text.status === "malformed") return { status: "malformed" };
      const place = index + 1;
      let message: string | undefined;
      if (text.status === "empty") {
        message = "Enter a name or remove this option.";
        problems.summary.push({
          target: index,
          text: `Option ${place} is empty. Enter a name or remove it.`,
        });
      } else if (text.status === "long") {
        message = `Use ${OPTION_MAX} characters or fewer. This option has ${text.length}.`;
        problems.summary.push({
          target: index,
          text: `Option ${place} is too long.`,
        });
      } else {
        const earlier = seen.get(nameKey(text.text));
        if (earlier !== undefined) {
          message = `"${text.text}" is already option ${earlier + 1}. Options must be different.`;
          problems.summary.push({
            target: index,
            text: `Option ${place} is the same as option ${earlier + 1}.`,
          });
        } else {
          seen.set(nameKey(text.text), index);
          options.push({
            id: item.id,
            name: text.text,
            retired: item.retired === true,
          });
        }
      }
      if (message) problems.option[index] = message;
    }
    const live = input.options.filter(
      (o) => (o as OptionInput).retired !== true,
    ).length;
    if (input.creating && live === 0 && !problems.options) {
      problems.options = OPTIONS_NONE;
      problems.summary.push({ target: "options", text: OPTIONS_NONE });
    }
  }
  if (problems.summary.length > 0) return { status: "invalid", problems };
  if (name.status !== "ok") return { status: "malformed" };
  return { status: "ok", name: name.text, type, options };
}

/** "Fix 3 things to create this field." */
export function summaryTitle(count: number, verb: "create" | "save"): string {
  return `Fix ${count} ${count === 1 ? "thing" : "things"} to ${verb} this field.`;
}

/** The line under a field's name in the list. */
export function fieldMeta(field: {
  type: FieldType;
  options: number;
  tasks: number;
}): string {
  const on = `on ${field.tasks} ${field.tasks === 1 ? "task" : "tasks"}`;
  if (field.type !== "DROPDOWN") return on;
  return `${field.options} ${field.options === 1 ? "option" : "options"} · ${on}`;
}

/** "6 of 20 fields". */
export const counterText = (active: number) => `${active} of ${MAX_FIELDS} fields`;

/**
 * Moves the item at `index` one place; the same array when it is already at
 * that end.
 */
export function shifted<T>(items: readonly T[], index: number, by: -1 | 1): T[] {
  const to = index + by;
  const copy = [...items];
  if (index < 0 || index >= copy.length || to < 0 || to >= copy.length) {
    return copy;
  }
  [copy[index], copy[to]] = [copy[to]!, copy[index]!];
  return copy;
}
