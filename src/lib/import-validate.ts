// Import, step 2 (E09 S75): one row of the file checked against the real
// clients, people and statuses of the workspace, and turned into the task it
// would become. S76 runs the very same function, so the preview and the run
// never disagree. Pure: the lookups come in as arguments.
import { checkTask, TITLE_MAX_LENGTH, parseDay, type TaskPriority } from "./task";
import { TAG_MAX_LENGTH } from "./task-activity";
import {
  IMPORT_FIELDS,
  valueKey,
  type DateOrder,
  type Fix,
  type ImportField,
  type ImportMapping,
} from "./import-mapping";

export interface ImportLookups {
  /** `assigned`: the importer may file tasks under it (true for every client for an Admin). */
  clients: { id: string; name: string; assigned: boolean }[];
  projects: { id: string; name: string; clientId: string }[];
  /** Active staff who may own a task; `clientIds` null means any client. */
  people: { id: string; name: string; email: string; clientIds: string[] | null }[];
  statuses: { id: string; name: string }[];
  defaultStatusId: string;
  importer: { id: string; name: string };
  /** A Manager: every row needs an assigned client. */
  limited: boolean;
}

export interface ImportSettings {
  mapping: ImportMapping;
  dateOrder: DateOrder;
  fixes: readonly Fix[];
}

export interface ResolvedTask {
  title: string;
  description: string;
  clientId: string | null;
  projectId: string | null;
  ownerId: string;
  statusId: string;
  priority: TaskPriority;
  /** YYYY-MM-DD, or null. */
  startDate: string | null;
  dueDate: string | null;
  tags: string[];
}

export type ProblemCode =
  | "title-missing"
  | "title-long"
  | "description-long"
  | "bad-characters"
  | "client-unknown"
  | "client-unassigned"
  | "client-required"
  | "project-unknown"
  | "project-no-client"
  | "person-unknown"
  | "person-twice"
  | "person-scope"
  | "status-unknown"
  | "priority-unknown"
  | "date-invalid"
  | "dates-reversed"
  | "tag-long";

export interface RowProblem {
  field: ImportField;
  level: "flag" | "warn";
  code: ProblemCode;
  text: string;
  /** Set for a value that could be pointed at an existing record. */
  unknown?: { kind: "client" | "person" | "status"; value: string };
}

export interface RowCheck {
  rowNumber: number;
  state: "ready" | "warning" | "flagged";
  /** What each mapped field shows in the preview. */
  shown: Partial<Record<ImportField, string>>;
  problems: RowProblem[];
  /** The words stored for S76: why it is skipped, or what was assumed. */
  reason: string | null;
  /** The task, unless the row is flagged. */
  task: ResolvedTask | null;
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const PRIORITY_WORDS: Record<string, TaskPriority> = {
  low: "LOW",
  medium: "MEDIUM",
  med: "MEDIUM",
  high: "HIGH",
  urgent: "URGENT",
};

export type DateRead =
  | { ok: true; iso: string; ambiguous: boolean }
  | { ok: false; why: string };

const pad = (n: number) => String(n).padStart(2, "0");

function build(year: number, month: number, day: number, ambiguous = false): DateRead {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return { ok: false, why: "Use a date such as 2027-01-15." };
  }
  const iso = `${year}-${pad(month)}-${pad(day)}`;
  if (!parseDay(iso)) {
    const longest = new Date(Date.UTC(2024, month, 0)).getUTCDate();
    return {
      ok: false,
      why:
        day > longest
          ? `There is no ${day} ${MONTHS[month - 1]}.`
          : day === 29 && month === 2
            ? `There is no 29 February in ${year}.`
            : "Use a date such as 2027-01-15.",
    };
  }
  return { ok: true, iso, ambiguous };
}

const monthNumber = (word: string) => {
  const text = word.toLowerCase();
  if (text.length < 3) return 0;
  const index = MONTHS.findIndex((name) => name.toLowerCase().startsWith(text));
  return index + 1;
};

/** A date as people write it; the order only matters for 03/04/2027. */
export function readDate(text: string, order: DateOrder): DateRead {
  const t = text.trim();
  const bad: DateRead = { ok: false, why: "Use a date such as 2027-01-15." };
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z?)?$/.exec(t);
  if (iso) return build(+iso[1], +iso[2], +iso[3]);
  const numeric = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?$/.exec(t);
  if (numeric) {
    const [a, b] = [+numeric[1], +numeric[2]];
    const year = numeric[3].length === 2 ? 2000 + +numeric[3] : +numeric[3];
    const ambiguous = a <= 12 && b <= 12 && a !== b;
    return order === "dmy" ? build(year, b, a, ambiguous) : build(year, a, b, ambiguous);
  }
  const dayFirst = /^(\d{1,2})(?:st|nd|rd|th)?[ -](\p{L}{3,9})\.?,?[ -](\d{4})$/u.exec(t);
  if (dayFirst) {
    const month = monthNumber(dayFirst[2]);
    return month ? build(+dayFirst[3], month, +dayFirst[1]) : bad;
  }
  const monthFirst = /^(\p{L}{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})$/u.exec(t);
  if (monthFirst) {
    const month = monthNumber(monthFirst[1]);
    return month ? build(+monthFirst[3], month, +monthFirst[2]) : bad;
  }
  return bad;
}

/** The first date in the cells that reads two ways, as written; null if none. */
export function firstAmbiguousDate(cells: readonly string[]): string | null {
  for (const cell of cells) {
    const found = readDate(cell, "dmy");
    if (found.ok && found.ambiguous) return cell.trim();
  }
  return null;
}

const SHORT = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** 2027-01-15 as "15 Jan 2027". */
export const showDay = (iso: string) => SHORT.format(new Date(`${iso}T00:00:00Z`));

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const above = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return row[b.length];
}

/** The known name nearest to what was typed, if it is near. */
export function closestName(typed: string, names: readonly string[]): string | null {
  const key = valueKey(typed);
  let best: { name: string; d: number } | null = null;
  for (const name of names) {
    const d = distance(key, valueKey(name));
    if (!best || d < best.d) best = { name, d };
  }
  const limit = Math.max(1, Math.floor(key.length * 0.25));
  return best && best.d <= limit ? best.name : null;
}

const chars = (text: string) => [...text].length;

/** The tags in a cell: split on commas, trimmed, each once (ignoring case). */
export function splitTags(cell: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const part of cell.split(",")) {
    const tag = part.trim().replace(/\s+/g, " ");
    if (tag !== "" && !seen.has(tag.toLowerCase())) {
      seen.add(tag.toLowerCase());
      tags.push(tag);
    }
  }
  return tags;
}

export function checkImportRow(
  row: { rowNumber: number; cells: readonly string[] },
  settings: ImportSettings,
  lookups: ImportLookups,
): RowCheck {
  const cell = (field: ImportField) => {
    const at = settings.mapping.indexOf(field);
    return at < 0 ? "" : (row.cells[at] ?? "").trim();
  };
  const mapped = (field: ImportField) => settings.mapping.includes(field);
  const problems: RowProblem[] = [];
  const flag = (
    field: ImportField,
    code: ProblemCode,
    text: string,
    unknown?: RowProblem["unknown"],
  ) => problems.push({ field, level: "flag", code, text, unknown });
  const warn = (field: ImportField, code: ProblemCode, text: string) =>
    problems.push({ field, level: "warn", code, text });
  const fix = (field: Fix["field"], text: string) =>
    settings.fixes.find((f) => f.field === field && f.value === valueKey(text));
  const shown: Partial<Record<ImportField, string>> = {};
  for (const field of IMPORT_FIELDS) if (mapped(field)) shown[field] = cell(field);

  // Client, and for a Manager the assignment to it.
  let clientId: string | null = null;
  let clientName: string | null = null;
  const clientText = cell("client");
  if (clientText === "") {
    if (lookups.limited) {
      flag("client", "client-required", "A client is required. Managers import tasks for their assigned clients.");
    }
  } else {
    const chosen = fix("client", clientText);
    const client = chosen
      ? lookups.clients.find((c) => c.id === chosen.id)
      : lookups.clients.find((c) => valueKey(c.name) === valueKey(clientText));
    if (client && (!lookups.limited || client.assigned)) {
      clientId = client.id;
      clientName = client.name;
      shown.client = client.name;
    } else if (client) {
      flag("client", "client-unassigned", "Not assigned to you. Ask an Admin to import this client.");
    } else {
      const near = closestName(
        clientText,
        lookups.clients.filter((c) => c.assigned).map((c) => c.name),
      );
      flag(
        "client",
        "client-unknown",
        `Unknown client "${clientText}".${near ? ` Closest: ${near}.` : ""}`,
        { kind: "client", value: clientText },
      );
    }
  }

  // Project: one of that client's.
  let projectId: string | null = null;
  const projectText = cell("project");
  if (projectText !== "") {
    if (clientText === "") {
      flag("project", "project-no-client", `A project needs a client. "${projectText}" has none.`);
    } else if (clientId) {
      const project = lookups.projects.find(
        (p) => p.clientId === clientId && valueKey(p.name) === valueKey(projectText),
      );
      if (project) {
        projectId = project.id;
        shown.project = project.name;
      } else {
        const near = closestName(
          projectText,
          lookups.projects.filter((p) => p.clientId === clientId).map((p) => p.name),
        );
        flag(
          "project",
          "project-unknown",
          `Unknown project "${projectText}" for ${clientName}.${near ? ` Closest: ${near}.` : ""}`,
        );
      }
    }
  }

  // Owner: the importer unless the row says someone else.
  let ownerId = lookups.importer.id;
  const ownerText = cell("owner");
  if (ownerText !== "") {
    const chosen = fix("person", ownerText);
    const matches = chosen
      ? lookups.people.filter((p) => p.id === chosen.id)
      : lookups.people.filter(
          (p) => valueKey(p.name) === valueKey(ownerText) || valueKey(p.email) === valueKey(ownerText),
        );
    if (matches.length === 0) {
      flag("owner", "person-unknown", `Unknown person "${ownerText}". Not a member of this workspace.`, {
        kind: "person",
        value: ownerText,
      });
    } else if (matches.length > 1) {
      flag("owner", "person-twice", `More than one person is named "${ownerText}". Use their email address.`);
    } else {
      const person = matches[0];
      shown.owner = person.name;
      if (person.clientIds !== null && (!clientId || !person.clientIds.includes(clientId))) {
        if (clientId || clientText === "") {
          flag("owner", "person-scope", `${person.name} is a Manager and can only own tasks for their assigned clients.`);
        }
      } else {
        ownerId = person.id;
      }
    }
  } else if (mapped("owner")) {
    shown.owner = lookups.importer.name;
  }

  // Status.
  let statusId = lookups.defaultStatusId;
  const statusText = cell("status");
  if (statusText !== "") {
    const chosen = fix("status", statusText);
    const status = chosen
      ? lookups.statuses.find((s) => s.id === chosen.id)
      : lookups.statuses.find((s) => valueKey(s.name) === valueKey(statusText));
    if (status) {
      statusId = status.id;
      shown.status = status.name;
    } else {
      flag(
        "status",
        "status-unknown",
        `Unknown status "${statusText}". Your statuses: ${lookups.statuses.map((s) => s.name).join(", ")}.`,
        { kind: "status", value: statusText },
      );
    }
  } else if (mapped("status")) {
    shown.status = lookups.statuses.find((s) => s.id === statusId)?.name ?? "";
  }

  // Priority: a default is safe, so this only warns.
  let priority: TaskPriority = "MEDIUM";
  const priorityText = cell("priority");
  if (priorityText !== "") {
    const found = PRIORITY_WORDS[valueKey(priorityText)];
    if (found) {
      priority = found;
      shown.priority = found.charAt(0) + found.slice(1).toLowerCase();
    } else {
      warn(
        "priority",
        "priority-unknown",
        `Priority "${priorityText}" is not recognised, so Medium is used. The row is still imported.`,
      );
    }
  } else if (mapped("priority")) {
    shown.priority = "Medium";
  }

  // Dates.
  const days: Record<"startDate" | "dueDate", string | null> = { startDate: null, dueDate: null };
  for (const field of ["startDate", "dueDate"] as const) {
    const text = cell(field);
    if (text === "") continue;
    const read = readDate(text, settings.dateOrder);
    if (read.ok) {
      days[field] = read.iso;
      shown[field] = showDay(read.iso);
    } else {
      flag(field, "date-invalid", `Invalid date "${text}". ${read.why}`);
    }
  }

  // Tags.
  const tags = splitTags(cell("tags"));
  const longTag = tags.find((tag) => chars(tag) > TAG_MAX_LENGTH);
  if (longTag) {
    flag("tags", "tag-long", `Tag "${longTag.slice(0, 40)}" is ${chars(longTag)} characters. Use ${TAG_MAX_LENGTH} or fewer.`);
  }

  // Title, description and the order of the dates: the task form's own rules.
  const checked = checkTask({
    title: cell("title"),
    description: cell("description"),
    clientId: "",
    projectId: "",
    ownerId: "",
    statusId: "",
    priority: "MEDIUM",
    startDate: days.startDate ?? "",
    dueDate: days.dueDate ?? "",
  });
  let title = cell("title");
  let description = cell("description");
  if (checked.status === "malformed") {
    flag("title", "bad-characters", "This row has characters that cannot be stored. Remove them and upload again.");
  } else if (checked.status === "invalid") {
    const { errors } = checked;
    if (errors.title === "Enter a title.") {
      flag("title", "title-missing", "Missing title. Every task needs one.");
    } else if (errors.title) {
      flag("title", "title-long", `Title is ${chars(title)} characters. Use ${TITLE_MAX_LENGTH} or fewer.`);
    }
    if (errors.description) {
      flag("description", "description-long", `Description is ${chars(description).toLocaleString("en-US")} characters. ${errors.description}`);
    }
    if (errors.dueDate && days.dueDate && days.startDate) {
      flag("dueDate", "dates-reversed", "Due date is before the start date.");
    }
  } else {
    title = checked.values.title;
    description = checked.values.description;
  }
  if (mapped("title")) shown.title = title;
  if (mapped("tags")) shown.tags = tags.join(", ");

  const flagged = problems.some((p) => p.level === "flag");
  const warnings = problems.filter((p) => p.level === "warn");
  const reasons = (flagged ? problems.filter((p) => p.level === "flag") : warnings).map((p) => p.text);
  return {
    rowNumber: row.rowNumber,
    state: flagged ? "flagged" : warnings.length > 0 ? "warning" : "ready",
    shown,
    problems,
    reason: reasons.length > 0 ? reasons.join(" ") : null,
    task: flagged
      ? null
      : {
          title,
          description,
          clientId,
          projectId,
          ownerId,
          statusId,
          priority,
          startDate: days.startDate,
          dueDate: days.dueDate,
          tags,
        },
  };
}

export interface PreviewSummary {
  rows: number;
  /** Rows that will be imported, warnings included. */
  ready: number;
  flagged: number;
  warnings: number;
}

export function summarise(checks: readonly RowCheck[]): PreviewSummary {
  const flagged = checks.filter((c) => c.state === "flagged").length;
  return {
    rows: checks.length,
    ready: checks.length - flagged,
    flagged,
    warnings: checks.filter((c) => c.state === "warning").length,
  };
}

export type RowFilter = "all" | "flagged" | "ready" | "warnings";
export const ROW_FILTERS: readonly RowFilter[] = ["all", "flagged", "ready", "warnings"];

export const matchesFilter = (check: RowCheck, filter: RowFilter) =>
  filter === "all" ||
  (filter === "flagged" && check.state === "flagged") ||
  (filter === "ready" && check.state !== "flagged") ||
  (filter === "warnings" && check.state === "warning");

export interface UnknownGroup {
  kind: "client" | "person" | "status";
  /** As the first row wrote it. */
  value: string;
  rows: number;
}

/** The distinct unknown values of the flagged rows, the commonest first. */
export function unknownGroups(checks: readonly RowCheck[]): UnknownGroup[] {
  const groups = new Map<string, UnknownGroup>();
  for (const check of checks) {
    for (const problem of check.problems) {
      if (!problem.unknown) continue;
      const key = `${problem.unknown.kind}\t${valueKey(problem.unknown.value)}`;
      const group = groups.get(key);
      if (group) group.rows += 1;
      else groups.set(key, { ...problem.unknown, rows: 1 });
    }
  }
  return [...groups.values()].sort((a, b) => b.rows - a.rows || a.value.localeCompare(b.value));
}

/** The commonest reason among flagged rows, by code. */
export function commonestFlag(checks: readonly RowCheck[]): { code: ProblemCode; text: string } | null {
  const counts = new Map<ProblemCode, { n: number; text: string }>();
  for (const check of checks) {
    for (const problem of check.problems) {
      if (problem.level !== "flag") continue;
      const now = counts.get(problem.code);
      counts.set(problem.code, { n: (now?.n ?? 0) + 1, text: now?.text ?? problem.text });
    }
  }
  const [best] = [...counts].sort((a, b) => b[1].n - a[1].n);
  return best ? { code: best[0], text: best[1].text } : null;
}
