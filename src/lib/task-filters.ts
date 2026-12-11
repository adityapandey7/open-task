// The filters of the task list and the dashboard (E06 S49, S50): which fields
// there are, how a tick changes the query, which values a viewer may not use.
// Eight fields pick from a list (OR within a field); the due date is one
// choice of its own and is handled by the helpers at the end. Pure; the
// options themselves are read by the server from what the viewer can see.
import { day, fullDay } from "./dates";
import {
  APPROVAL_CHOICES,
  PRIORITIES,
  validDay,
  type ApprovalChoice,
  type DuePreset,
  type PriorityChoice,
  type TaskQuery,
} from "./task-query";
import { addDays, localWeekStart } from "./work-day";

export const FILTER_FIELDS = [
  "clients",
  "projects",
  "assignees",
  "assignedBy",
  "statuses",
  "priorities",
  "approvals",
  "tags",
] as const;
export type FilterField = (typeof FILTER_FIELDS)[number];

export const FIELD_LABELS: Record<FilterField, string> = {
  clients: "Client",
  projects: "Project",
  assignees: "Assignee",
  assignedBy: "Assigned by",
  statuses: "Status",
  priorities: "Priority",
  approvals: "Approval",
  tags: "Tag",
};

export interface FilterOption {
  id: string;
  label: string;
  /** A second line: a project's client, "Deactivated". */
  note?: string;
}

export type FilterOptions = Record<FilterField, FilterOption[]>;

export const PRIORITY_LABELS: Record<PriorityChoice, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
};

export const PRIORITY_OPTIONS: FilterOption[] = PRIORITIES.map((id) => ({
  id,
  label: PRIORITY_LABELS[id],
}));

export const APPROVAL_LABELS: Record<ApprovalChoice, string> = {
  none: "None",
  pending: "Pending",
  approved: "Approved",
  "changes-requested": "Changes requested",
};

export const APPROVAL_OPTIONS: FilterOption[] = APPROVAL_CHOICES.map((id) => ({
  id,
  label: APPROVAL_LABELS[id],
}));

/** What the list's Approval column says for a task's stored state. */
export const APPROVAL_STATE_LABELS = {
  NONE: "None",
  PENDING: "Pending",
  APPROVED: "Approved",
  CHANGES_REQUESTED: "Changes requested",
} as const;

export const EMPTY_OPTIONS: FilterOptions = {
  clients: [],
  projects: [],
  assignees: [],
  assignedBy: [],
  statuses: [],
  priorities: PRIORITY_OPTIONS,
  approvals: APPROVAL_OPTIONS,
  tags: [],
};

export const valuesOf = (query: TaskQuery, field: FilterField): string[] =>
  query[field];

/** The query with this field's values replaced; always back to page 1. */
export function withField(
  query: TaskQuery,
  field: FilterField,
  values: readonly string[],
): TaskQuery {
  const unique = [...new Set(values)];
  const next =
    field === "priorities"
      ? PRIORITIES.filter((p) => unique.includes(p))
      : field === "approvals"
        ? APPROVAL_CHOICES.filter((a) => unique.includes(a))
        : unique.sort();
  return { ...query, [field]: next, page: 1 };
}

/** Ticks or unticks one value. */
export function toggleValue(
  query: TaskQuery,
  field: FilterField,
  id: string,
): TaskQuery {
  const now = valuesOf(query, field);
  return withField(
    query,
    field,
    now.includes(id) ? now.filter((v) => v !== id) : [...now, id],
  );
}

/**
 * Every field of the bar emptied, the due date too; the summary and attention
 * presets (open, done this week, attention) and the rest are kept.
 */
export function clearFilters(query: TaskQuery): TaskQuery {
  return {
    ...query,
    clients: [],
    projects: [],
    assignees: [],
    assignedBy: [],
    statuses: [],
    priorities: [],
    approvals: [],
    tags: [],
    due: null,
    dueFrom: null,
    dueTo: null,
    page: 1,
  };
}

export const hasDue = (query: TaskQuery): boolean =>
  query.due !== null || query.dueFrom !== null || query.dueTo !== null;

/** How many values are chosen over the fields; the due date counts as one. */
export const filterCount = (query: TaskQuery): number =>
  FILTER_FIELDS.reduce((sum, field) => sum + valuesOf(query, field).length, 0) +
  (hasDue(query) ? 1 : 0);

export interface Split {
  /** The same query with only values the viewer may use. */
  usable: TaskQuery;
  /** How many asked-for values are not the viewer's to use. */
  unusable: number;
  /** Fields that asked for values and were left with none: they match nothing. */
  emptied: FilterField[];
}

/**
 * Drops what the viewer's options do not hold. A field whose values are all
 * unusable stays in `emptied`, so the list is empty rather than unfiltered.
 */
export function splitUnusable(query: TaskQuery, options: FilterOptions): Split {
  let usable = query;
  let unusable = 0;
  const emptied: FilterField[] = [];
  for (const field of FILTER_FIELDS) {
    const asked = valuesOf(query, field);
    if (asked.length === 0) continue;
    const allowed = new Set(options[field].map((option) => option.id));
    const kept = asked.filter((id) => allowed.has(id));
    unusable += asked.length - kept.length;
    if (kept.length === 0) emptied.push(field);
    if (kept.length !== asked.length) {
      usable = { ...usable, [field]: kept };
    }
  }
  return { usable, unusable, emptied };
}

export interface ChipGroup {
  field: FilterField | "due";
  label: string;
  chips: { id: string; label: string }[];
}

/**
 * The chips to draw, grouped by field in the bar's order (the due date sits
 * after Priority); unusable values are not in them. `now` lets the due chip
 * spell out the dates of "This week".
 */
export function chipGroups(
  query: TaskQuery,
  options: FilterOptions,
  now?: Date,
): ChipGroup[] {
  const groups: ChipGroup[] = [];
  const due = dueLabel(query, now);
  for (const field of FILTER_FIELDS) {
    if (field === "approvals" && due) {
      groups.push({ field: "due", label: "Due", chips: [{ id: "due", label: due }] });
    }
    // In the order the picker lists them, not the order of the ids.
    const chosen = new Set(valuesOf(query, field));
    const chips = options[field]
      .filter((option) => chosen.has(option.id))
      .map(({ id, label }) => ({ id, label }));
    if (chips.length) groups.push({ field, label: FIELD_LABELS[field], chips });
  }
  return groups;
}

// ---- The due date: one choice, not a list ----

export type DueMode = "any" | "today" | "this-week" | "overdue" | "custom";

type DueFields = Pick<TaskQuery, "due" | "dueFrom" | "dueTo">;

export const dueMode = (query: DueFields): DueMode =>
  query.due ?? (query.dueFrom || query.dueTo ? "custom" : "any");

/** The query with its due choice replaced; always back to page 1. */
export function withDue(
  query: TaskQuery,
  due: {
    due?: DuePreset | null;
    dueFrom?: string | null;
    dueTo?: string | null;
  },
): TaskQuery {
  const preset = due.due ?? null;
  return {
    ...query,
    due: preset,
    dueFrom: preset ? null : (due.dueFrom ?? null),
    dueTo: preset ? null : (due.dueTo ?? null),
    page: 1,
  };
}

/**
 * Why a typed range cannot be applied, or null. Either end may be empty; a
 * filled end must be a real day, and the end may not come before the start.
 */
export function dueRangeError(from: string, to: string): string | null {
  if ((from && !validDay(from)) || (to && !validDay(to))) {
    return "Enter real dates.";
  }
  if (from && to && from > to) {
    return "The end date must be on or after the start date. Filters stay as they were.";
  }
  return null;
}

const dayOf = (iso: string) => new Date(`${iso}T00:00:00Z`);

/** "7 to 13 Dec", or "29 Dec to 4 Jan" across a month. */
export function weekText(now: Date): string {
  const monday = localWeekStart(now);
  const sunday = addDays(monday, 6);
  return monday.getUTCMonth() === sunday.getUTCMonth()
    ? `${monday.getUTCDate()} to ${day(sunday)}`
    : `${day(monday)} to ${day(sunday)}`;
}

/**
 * The notice for an address whose filters lost a value (names from
 * `ignoredFilters`): "Part of this link was not a valid filter and was
 * ignored. The date range and the tag filter were removed; the other filters
 * were applied." The second sentence's tail only when some filter remains.
 */
export function ignoredNotice(
  ignored: readonly string[],
  othersApplied: boolean,
): { headline: string; detail: string } {
  const named = ignored.map((name) => `the ${name}`);
  const list =
    named.length > 1
      ? `${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}`
      : named.join("");
  const text = list.charAt(0).toUpperCase() + list.slice(1);
  return {
    headline: "Part of this link was not a valid filter and was ignored.",
    detail: `${text} ${ignored.length === 1 ? "was" : "were"} removed${
      othersApplied ? "; the other filters were applied." : "."
    }`,
  };
}

/** "Monday 7 to Sunday 13 Dec", the week the "This week" choice means. */
export function weekLong(now: Date): string {
  const monday = localWeekStart(now);
  const sunday = addDays(monday, 6);
  return monday.getUTCMonth() === sunday.getUTCMonth()
    ? `Monday ${monday.getUTCDate()} to Sunday ${day(sunday)}`
    : `Monday ${day(monday)} to Sunday ${day(sunday)}`;
}

/** What the chip and the sheet's summary say for the due choice; null for any. */
export function dueLabel(query: DueFields, now?: Date): string | null {
  switch (dueMode(query)) {
    case "any":
      return null;
    case "today":
      return "Today";
    case "this-week":
      return now ? `This week (${weekText(now)})` : "This week";
    case "overdue":
      return "Overdue";
    case "custom": {
      // The year only when it is not this one.
      const text = (iso: string) => {
        const date = dayOf(iso);
        return now && date.getUTCFullYear() !== now.getUTCFullYear()
          ? fullDay(date)
          : day(date);
      };
      if (query.dueFrom && query.dueTo) {
        return `${text(query.dueFrom)} to ${text(query.dueTo)}`;
      }
      return query.dueFrom
        ? `From ${text(query.dueFrom)}`
        : `Until ${text(query.dueTo as string)}`;
    }
  }
}
