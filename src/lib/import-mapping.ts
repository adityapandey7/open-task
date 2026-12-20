// Import, step 2 (E09 S75): which task field each column of the file feeds.
// Names, suggestions from the headers, and the checks that need no data.
// Pure: no I/O, so the page and the server agree.

export const IMPORT_FIELDS = [
  "title",
  "client",
  "project",
  "owner",
  "status",
  "priority",
  "startDate",
  "dueDate",
  "tags",
  "description",
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

/** "" is "Do not import". */
export type ImportMapping = (ImportField | "")[];

export const FIELD_LABELS: Record<ImportField, string> = {
  title: "Title",
  client: "Client",
  project: "Project",
  owner: "Owner",
  status: "Status",
  priority: "Priority",
  startDate: "Start date",
  dueDate: "Due date",
  tags: "Tags",
  description: "Description",
};

export const isImportField = (value: unknown): value is ImportField =>
  typeof value === "string" && (IMPORT_FIELDS as readonly string[]).includes(value);

/** Rows to a page of the preview. */
export const IMPORT_PAGE_SIZE = 50;

/** What a header may say, besides the field's own name. */
const ALIASES: Record<ImportField, string[]> = {
  title: ["task", "task name", "name", "summary", "subject", "item"],
  client: ["customer", "company", "account"],
  project: ["campaign", "workstream"],
  owner: ["assignee", "assigned to", "assigned", "responsible", "person"],
  status: ["state", "stage", "progress"],
  priority: ["importance", "urgency"],
  startDate: ["start", "begin", "begins", "start on", "starts"],
  dueDate: ["due", "deadline", "due on", "finish", "end date", "due by"],
  tags: ["labels", "label", "tag", "keywords"],
  description: ["details", "desc", "body", "summary text"],
};

/** Lower case words only, so "Due_Date" and "due date" meet. */
const plain = (text: string) =>
  text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

export interface Suggestion {
  field: ImportField | "";
  /** How it was found: the field's own name, another word, or not at all. */
  how: "name" | "alias" | "none";
}

/**
 * A field for each header, by its name. A field is given to the first header
 * that fits it and to no other, and a header that fits nothing is "".
 */
export function suggestMapping(headers: readonly string[]): Suggestion[] {
  const taken = new Set<ImportField>();
  const result: Suggestion[] = headers.map(() => ({ field: "", how: "none" }));
  // Own names first, so that "Name" never beats a real "Title" column.
  for (const how of ["name", "alias"] as const) {
    headers.forEach((header, index) => {
      if (result[index].field !== "") return;
      const text = plain(header);
      const field = IMPORT_FIELDS.find(
        (candidate) =>
          !taken.has(candidate) &&
          (how === "name"
            ? text === plain(FIELD_LABELS[candidate]) ||
              // "Task" is what most spreadsheets call a title (the mockup says "by name").
              (candidate === "title" && text === "task")
            : ALIASES[candidate].includes(text)),
      );
      if (field) {
        taken.add(field);
        result[index] = { field, how };
      }
    });
  }
  return result;
}

export interface MappingProblems {
  /** Title has no column. */
  titleMissing: boolean;
  /** A field with more than one column: the columns' indexes. */
  duplicates: { field: ImportField; columns: number[] }[];
}

export function mappingProblems(mapping: ImportMapping): MappingProblems {
  const by = new Map<ImportField, number[]>();
  mapping.forEach((field, index) => {
    if (field !== "") by.set(field, [...(by.get(field) ?? []), index]);
  });
  return {
    titleMissing: !by.has("title"),
    duplicates: [...by]
      .filter(([, columns]) => columns.length > 1)
      .map(([field, columns]) => ({ field, columns })),
  };
}

export const mappingUsable = (problems: MappingProblems) =>
  !problems.titleMissing && problems.duplicates.length === 0;

/** "a", "a and b", "a, b and c". */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export type FixField = "client" | "person" | "status";

export interface Fix {
  field: FixField;
  /** The value as `valueKey` makes it. */
  value: string;
  id: string;
}

/** A value as it is compared: case, spaces and composed forms do not matter. */
export const valueKey = (text: string) =>
  text.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();

const FIX_FIELDS: readonly string[] = ["client", "person", "status"];

export const encodeFix = (fix: Fix) => `${fix.field}\t${fix.value}\t${fix.id}`;

export function decodeFixes(stored: readonly string[]): Fix[] {
  return stored.flatMap((entry) => {
    const [field, value, id, ...rest] = entry.split("\t");
    return FIX_FIELDS.includes(field) && value && id && rest.length === 0
      ? [{ field: field as FixField, value, id }]
      : [];
  });
}

export type DateOrder = "dmy" | "mdy";
export const isDateOrder = (value: unknown): value is DateOrder =>
  value === "dmy" || value === "mdy";

/** What the page sends, and what is stored. */
export interface MappingInput {
  mapping: ImportMapping;
  dateOrder: DateOrder | null;
  fixes: Fix[];
}

const MAX_FIXES = 300;
const MAX_VALUE = 500;

/**
 * Checks what a request carries (it may be forged). Null when it is not the
 * shape the page sends for a file with this many columns.
 */
export function checkMappingInput(
  input: unknown,
  columns: number,
): MappingInput | null {
  if (typeof input !== "object" || input === null) return null;
  const { mapping, dateOrder, fixes } = input as Record<string, unknown>;
  if (
    !Array.isArray(mapping) ||
    mapping.length !== columns ||
    !mapping.every((field) => field === "" || isImportField(field))
  ) {
    return null;
  }
  if (dateOrder !== null && !isDateOrder(dateOrder)) return null;
  if (!Array.isArray(fixes) || fixes.length > MAX_FIXES) return null;
  const cleaned: Fix[] = [];
  for (const fix of fixes) {
    if (typeof fix !== "object" || fix === null) return null;
    const { field, value, id } = fix as Record<string, unknown>;
    if (
      typeof field !== "string" ||
      !FIX_FIELDS.includes(field) ||
      typeof value !== "string" ||
      typeof id !== "string" ||
      value === "" ||
      value.length > MAX_VALUE ||
      id.length > 64 ||
      /[\t\n\r]/.test(value + id)
    ) {
      return null;
    }
    cleaned.push({ field: field as FixField, value: valueKey(value), id });
  }
  return {
    mapping: mapping as ImportMapping,
    dateOrder: dateOrder as DateOrder | null,
    fixes: cleaned,
  };
}
