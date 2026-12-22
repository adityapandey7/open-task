// The filters of the task list and the dashboard (E06 S49, S50): which fields
// there are, how a tick changes the query, which values a viewer may not use.
// Eight fields pick from a list (OR within a field); the due date is one
// choice of its own and is handled by the helpers at the end. Pure; the
// options themselves are read by the server from what the viewer can see.
import {
  filterText,
  filterWords,
  readFilterText,
  type CustomFilterValue,
  type ValueField,
} from "./custom-values";
import { day, fullDay } from "./dates";
import {
  CUSTOM_IGNORED,
  APPROVAL_CHOICES,
  PRIORITIES,
  taskQueryHref,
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

/** A custom field as the filter bar and the query know it (E08 S69). */
export type CustomFilterField = Omit<ValueField, "options"> & {
  /** Archived: offered only while some task still holds a value. */
  archived: boolean;
  /** "Thu 10 Dec 2026", for an archived field. */
  archivedOn?: string;
  /** At least one task holds a value for it. */
  inUse: boolean;
  options: { id: string; name: string; retired: boolean; inUse: boolean }[];
};

export type FilterOptions = Record<FilterField, FilterOption[]> & {
  /**
   * The custom fields of an Advanced workspace, all of them (archived ones too,
   * so a saved view can still name them). Absent in Simple mode and for
   * clients: then every `cf.` filter is ignored.
   */
  custom?: CustomFilterField[];
};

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
    recurring: null,
    cf: {},
    due: null,
    dueFrom: null,
    dueTo: null,
    page: 1,
  };
}

// ---- Custom field filters (E08 S69) ----

export interface CustomFilterEntry {
  field: CustomFilterField;
  filter: CustomFilterValue;
}

/**
 * The `cf.` filters of the query that fit a field of this workspace: the field
 * exists and the value reads for its type (a dropdown keeps only options the
 * field has). Nothing in Simple mode, where no field is known.
 */
export function customFilters(
  query: Pick<TaskQuery, "cf">,
  options: Pick<FilterOptions, "custom">,
): CustomFilterEntry[] {
  const found: CustomFilterEntry[] = [];
  for (const id of Object.keys(query.cf).sort()) {
    const field = options.custom?.find((candidate) => candidate.id === id);
    if (!field) continue;
    const read = readFilterText(field.type, query.cf[id]);
    if (!read) continue;
    if (read.type === "DROPDOWN") {
      const known = read.optionIds.filter((option) =>
        field.options.some((candidate) => candidate.id === option),
      );
      if (known.length === 0) continue;
      found.push({ field, filter: { type: "DROPDOWN", optionIds: known } });
    } else {
      found.push({ field, filter: read });
    }
  }
  return found;
}

/**
 * The query with only the custom field filters that fit; `dropped` says how
 * many asked-for filters did not (an unknown field, a value that is not one,
 * every filter in Simple mode).
 */
export function usableCustom(
  query: TaskQuery,
  options: Pick<FilterOptions, "custom">,
): { query: TaskQuery; dropped: number } {
  const asked = Object.keys(query.cf).length;
  if (asked === 0) return { query, dropped: 0 };
  const kept = customFilters(query, options);
  const cf: Record<string, string> = {};
  for (const { field, filter } of kept) cf[field.id] = filterText(filter);
  return { query: { ...query, cf }, dropped: asked - kept.length };
}

/** The query with this field's filter replaced, or removed for null; page 1. */
export function withCustom(
  query: TaskQuery,
  fieldId: string,
  filter: CustomFilterValue | null,
): TaskQuery {
  const cf = { ...query.cf };
  if (filter) cf[fieldId] = filterText(filter);
  else delete cf[fieldId];
  return { ...query, cf, page: 1 };
}

/** Only the custom field filters taken off; every other filter stays. */
export const clearCustom = (query: TaskQuery): TaskQuery => ({
  ...query,
  cf: {},
  page: 1,
});

/**
 * For an empty list: the custom field filters in words and where "Clear custom
 * field filters" goes (the other filters stay); null when none is on.
 */
export function customEmpty(
  path: string,
  query: TaskQuery,
  options: Pick<FilterOptions, "custom">,
): { words: string; clearHref: string } | null {
  const on = customFilters(query, options);
  if (on.length === 0) return null;
  const words = on
    .map(({ field, filter }) => {
      const { label, value } = customChipText(field, filter);
      return `${label} ${value}`;
    })
    .join(" and ");
  return { words, clearHref: taskQueryHref(path, clearCustom(query)) };
}

/** The sentence of one custom filter: label ("Brand code contains") and value. */
export function customChipText(
  field: Pick<CustomFilterField, "name" | "type" | "options" | "archived">,
  filter: CustomFilterValue,
): { label: string; value: string } {
  const { suffix, value } = filterWords(field, filter);
  return {
    label: `${field.name}${field.archived ? " (archived)" : ""}${suffix}`,
    value,
  };
}

/**
 * What an opened view says when a field or a dropdown option it filters by was
 * archived since: it keeps working on the kept values (S69 mockup state 21).
 * Null when nothing was.
 */
export function archivedNotice(
  query: Pick<TaskQuery, "cf">,
  options: Pick<FilterOptions, "custom">,
): { title: string; text: string } | null {
  const on = customFilters(query, options);
  const fields = on.flatMap(({ field }) =>
    field.archived
      ? [`${field.name} was archived${field.archivedOn ? ` on ${field.archivedOn}` : ""}.`]
      : [],
  );
  const choices = on.flatMap(({ field, filter }) =>
    filter.type === "DROPDOWN"
      ? field.options
          .filter((option) => option.retired && filter.optionIds.includes(option.id))
          .map((option) => `${field.name} option ${option.name} is archived`)
      : [],
  );
  if (fields.length > 0) {
    return {
      title: fields.join(" "),
      text: [
        "This view still filters on its kept values.",
        ...choices.map((one) => `${one} too and still matches the tasks that hold it.`),
      ].join(" "),
    };
  }
  if (choices.length === 0) return null;
  return {
    title: choices.map((one) => `${one}.`).join(" "),
    text: "This view still matches the tasks that hold it.",
  };
}

// ---- The Repeats filter: one choice, not a list (E08 S66) ----

/** The three choices of the menu; "any" is no filter. */
export const REPEAT_MODES = ["any", "yes", "no"] as const;
export type RepeatMode = (typeof REPEAT_MODES)[number];

export const REPEAT_LABELS: Record<RepeatMode, { name: string; note: string }> = {
  any: { name: "Any", note: "Recurring and one-time (no filter)" },
  yes: { name: "Recurring", note: "Created by a repeat rule" },
  no: { name: "One-time", note: "Not created by a rule" },
};

export const repeatMode = (query: Pick<TaskQuery, "recurring">): RepeatMode =>
  query.recurring ?? "any";

/**
 * For an empty list filtered on Recurring: what it says, and where "Clear
 * Repeats filter" goes (the other filters stay); null for any other list. The
 * client is named when it is the only other filter (S66 mockup state 22).
 */
export function repeatEmpty(
  path: string,
  query: TaskQuery,
  options: Pick<FilterOptions, "clients">,
): { title: string; text: string; clearHref: string } | null {
  if (query.recurring !== "yes") return null;
  const others = withRepeat(query, "any");
  const client =
    query.clients.length === 1 && filterCount(others) === 1
      ? options.clients.find((one) => one.id === query.clients[0])?.label
      : undefined;
  return {
    title: client
      ? `No recurring tasks for ${client}`
      : "No recurring tasks match these filters",
    text: client
      ? `Tasks made by a repeat rule show a Repeats marker. ${client} has no rules, or none has created a task yet.`
      : "Tasks made by a repeat rule show a Repeats marker. There are no rules here, or none has created a task yet.",
    clearHref: taskQueryHref(path, others),
  };
}

/** The query with its Repeats choice replaced; always back to page 1. */
export const withRepeat = (query: TaskQuery, mode: RepeatMode): TaskQuery => ({
  ...query,
  recurring: mode === "any" ? null : mode,
  page: 1,
});

export const hasDue = (query: TaskQuery): boolean =>
  query.due !== null || query.dueFrom !== null || query.dueTo !== null;

/** How many values are chosen over the fields; the due date counts as one. */
export const filterCount = (query: TaskQuery): number =>
  FILTER_FIELDS.reduce((sum, field) => sum + valuesOf(query, field).length, 0) +
  (hasDue(query) ? 1 : 0) +
  (query.recurring ? 1 : 0) +
  Object.keys(query.cf).length;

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

/** Whether only some of a field's asked-for values are the viewer's to use. */
export function partlyUsable(
  query: TaskQuery,
  options: FilterOptions,
  field: FilterField,
): boolean {
  const { usable, emptied } = splitUnusable(query, options);
  return (
    !emptied.includes(field) &&
    valuesOf(usable, field).length < valuesOf(query, field).length
  );
}

export interface ChipGroup {
  field: FilterField | "due" | "recurring" | "custom";
  label: string;
  chips: { id: string; label: string }[];
  /** For a custom field filter (E08 S69): the field it filters. */
  fieldId?: string;
  /** That field is archived: the chip has the archive icon. */
  archived?: boolean;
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
  // After Tag, where the bar has it.
  if (query.recurring) {
    groups.push({
      field: "recurring",
      label: "Repeats",
      chips: [{ id: query.recurring, label: REPEAT_LABELS[query.recurring].name }],
    });
  }
  // Custom field filters last, one chip each, worded as a sentence (E08 S69).
  for (const { field, filter } of customFilters(query, options)) {
    const { label, value } = customChipText(field, filter);
    groups.push({
      field: "custom",
      fieldId: field.id,
      archived: field.archived,
      label,
      chips: [{ id: field.id, label: value }],
    });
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
  /** Advanced mode is off: custom field filters are hidden, not wrong (E08 S69). */
  simpleMode = false,
): { headline: string; detail: string } {
  const named = ignored.map((name) => `the ${name}`);
  const list =
    named.length > 1
      ? `${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}`
      : named.join("");
  const text = list.charAt(0).toUpperCase() + list.slice(1);
  // Said only when it is the whole story: "The custom field filters were
  // removed because custom fields are off in Simple mode".
  const why =
    simpleMode && ignored.length === 1 && ignored[0] === CUSTOM_IGNORED
      ? " because custom fields are off in Simple mode"
      : "";
  return {
    headline: "Part of this link was not a valid filter and was ignored.",
    detail: `${text} ${ignored.length === 1 && ignored[0] !== CUSTOM_IGNORED ? "was" : "were"} removed${why}${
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
