// The one task-query schema of the workspace dashboard (E06): what a task list
// URL may ask for, how it parses (never throws, drops what it cannot use), how
// it serialises in canonical order, and how it resolves to plain conditions the
// server turns into a permitted query. Pure; no server imports.
import { inReviewBefore, notUpdatedBefore } from "./attention";
import { FILTER_VALUE_MAX, type CustomConditionPlain } from "./custom-values";
import { parseListQuery, type DueOrder } from "./task-list";
import { addDays, localDayStart, localToday, localWeekStart } from "./work-day";

export const VIEWS = ["list", "kanban", "calendar"] as const;
export type View = (typeof VIEWS)[number];

export const GROUPS = ["client", "project", "assignee", "status"] as const;
export type GroupBy = (typeof GROUPS)[number];

export const PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export type PriorityChoice = (typeof PRIORITIES)[number];

/** What the approval filter calls the states of Task.approvalState. */
export const APPROVAL_CHOICES = [
  "none",
  "pending",
  "approved",
  "changes-requested",
] as const;
export type ApprovalChoice = (typeof APPROVAL_CHOICES)[number];

/** The values of `?recurring=`: made by a rule, or not. */
export const RECURRING_CHOICES = ["yes", "no"] as const;
export type RecurringChoice = (typeof RECURRING_CHOICES)[number];

/**
 * The values of `?email=` (E10 S82): "any" for the tasks an email created, "triage"
 * for those that also have no client yet, and "confirm" (S86) for those with a
 * reported "Done" waiting. The list's quick filters set it.
 */
export const EMAIL_CHOICES = ["any", "triage", "confirm"] as const;
export type EmailChoice = (typeof EMAIL_CHOICES)[number];

export const DUE_PRESETS = ["today", "this-week", "overdue"] as const;
export type DuePreset = (typeof DUE_PRESETS)[number];

/**
 * The two attention rules a plain filter cannot say (S48): open tasks that
 * have been in a review status for more than 72 hours, and open tasks not
 * updated for 7 days. The URL value is `attention=in-review-3d|stale-7d`.
 */
export const ATTENTION_PRESETS = ["in-review-3d", "stale-7d"] as const;
export type AttentionPreset = (typeof ATTENTION_PRESETS)[number];

/** How the notice names custom field filters that were left out (E08 S69). */
export const CUSTOM_IGNORED = "custom field filters";

/** Limits that keep a hostile URL cheap. */
export const MAX_VALUES_PER_FIELD = 50;
export const MAX_VALUE_LENGTH = 64;
/** More repeats of one key than this are not even looked at. */
const MAX_REPEATS_READ = 200;

export interface TaskQuery {
  clients: string[];
  projects: string[];
  assignees: string[];
  assignedBy: string[];
  statuses: string[];
  priorities: PriorityChoice[];
  approvals: ApprovalChoice[];
  tags: string[];
  /**
   * The Repeats filter (E08 S66): "yes" for tasks a recurrence rule made, "no"
   * for the rest; null for both. One choice, not a list.
   */
  recurring: RecurringChoice | null;
  /** Made from an email, or those that need triage too (E10 S82); null for all. */
  email: EmailChoice | null;
  /**
   * Custom field filters (E08 S69), `cf.<fieldId>=<value>` in the address: the
   * value as written. How it reads depends on the field's type, which only the
   * server and the filter bar know (`src/lib/custom-values.ts`).
   */
  cf: Record<string, string>;
  /** A preset, or the range below; a preset wins. */
  due: DuePreset | null;
  /** YYYY-MM-DD, both ends included. */
  dueFrom: string | null;
  dueTo: string | null;
  /** Only tasks that are not Done and not Parked. */
  open: boolean;
  /** Only Done tasks that became Done this (workspace-local) week. */
  doneThisWeek: boolean;
  /** One of the attention panel's time-based rules (S48). */
  attention: AttentionPreset | null;
  group: GroupBy | null;
  view: View;
  /**
   * The Calendar's month (S56), YYYY-MM; null for the workspace's current
   * month. Like page and order it never narrows a list.
   */
  month: string | null;
  page: number;
  order: DueOrder;
  /**
   * The saved view this address was opened from (S52): a marker only. It never
   * narrows the list and is never part of a saved view's own query.
   */
  savedView: string | null;
}

export const EMPTY_QUERY: TaskQuery = Object.freeze({
  clients: [],
  projects: [],
  assignees: [],
  assignedBy: [],
  statuses: [],
  priorities: [],
  approvals: [],
  tags: [],
  recurring: null,
  email: null,
  cf: {},
  due: null,
  dueFrom: null,
  dueTo: null,
  open: false,
  doneThisWeek: false,
  attention: null,
  group: null,
  view: "list",
  month: null,
  page: 1,
  order: "soonest",
  savedView: null,
}) as TaskQuery;

/** A URLSearchParams, or Next's searchParams object. */
export type RawQuery =
  | URLSearchParams
  | Record<string, string | string[] | undefined>;

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function valuesOf(raw: RawQuery | null | undefined, key: string): unknown[] {
  if (!raw || typeof raw !== "object") return [];
  if (raw instanceof URLSearchParams) {
    return raw.getAll(key).slice(0, MAX_REPEATS_READ);
  }
  if (!Object.prototype.hasOwnProperty.call(raw, key)) return [];
  const value = (raw as Record<string, unknown>)[key];
  if (Array.isArray(value)) return value.slice(0, MAX_REPEATS_READ);
  return value === undefined ? [] : [value];
}

/** Exactly one string value, else nothing: a repeated single value is dropped. */
function single(raw: RawQuery | null | undefined, key: string): string | null {
  const values = valuesOf(raw, key);
  return values.length === 1 && typeof values[0] === "string"
    ? values[0]
    : null;
}

function ids(raw: RawQuery | null | undefined, key: string): string[] {
  const found = new Set<string>();
  for (const value of valuesOf(raw, key)) {
    if (typeof value === "string" && value.length <= MAX_VALUE_LENGTH && ID.test(value)) {
      found.add(value);
      if (found.size === MAX_VALUES_PER_FIELD) break;
    }
  }
  return [...found].sort();
}

/** Exactly one well-formed id, else nothing. */
function oneId(raw: RawQuery | null | undefined, key: string): string | null {
  const value = single(raw, key);
  return value !== null && value.length <= MAX_VALUE_LENGTH && ID.test(value)
    ? value
    : null;
}

function choices<T extends string>(
  raw: RawQuery | null | undefined,
  key: string,
  allowed: readonly T[],
): T[] {
  const found = new Set<T>();
  for (const value of valuesOf(raw, key)) {
    const match = allowed.find((choice) => choice === value);
    if (match) found.add(match);
  }
  return allowed.filter((choice) => found.has(choice));
}

function oneOf<T extends string>(
  raw: RawQuery | null | undefined,
  key: string,
  allowed: readonly T[],
): T | null {
  const value = single(raw, key);
  return allowed.find((choice) => choice === value) ?? null;
}

/** The most custom field filters one address may hold (the field cap). */
const MAX_CUSTOM_FILTERS = 20;
const CUSTOM_PREFIX = "cf.";

function customKeys(raw: RawQuery | null | undefined): string[] {
  if (!raw || typeof raw !== "object") return [];
  const keys =
    raw instanceof URLSearchParams ? [...raw.keys()] : Object.keys(raw);
  return [...new Set(keys.filter((key) => key.startsWith(CUSTOM_PREFIX)))];
}

/**
 * The `cf.<id>` parameters that are well formed: one value each, a usable id,
 * a value of a length we read. `bad` says some parameter was none of that.
 */
function customParams(raw: RawQuery | null | undefined): {
  found: Record<string, string>;
  bad: boolean;
} {
  const found: Record<string, string> = {};
  let bad = false;
  for (const key of customKeys(raw).sort()) {
    const id = key.slice(CUSTOM_PREFIX.length);
    const value = single(raw, key);
    if (
      !ID.test(id) ||
      value === null ||
      value === "" ||
      value.length > FILTER_VALUE_MAX ||
      Object.keys(found).length >= MAX_CUSTOM_FILTERS
    ) {
      bad = true;
      continue;
    }
    found[id] = value;
  }
  return { found, bad };
}

/** A real calendar day, written YYYY-MM-DD. */
export function validDay(value: string | null): value is string {
  if (value === null || !DAY.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const MONTH = /^(\d{4})-(\d{2})$/;
/** The years a Calendar month may be in; anything else is not read. */
export const MONTH_YEARS = { from: 2000, to: 2100 } as const;

/** A month the Calendar can show, written YYYY-MM (S56). */
export function validMonth(value: string | null): value is string {
  const found = value === null ? null : MONTH.exec(value);
  if (!found) return false;
  const year = Number(found[1]);
  const month = Number(found[2]);
  return (
    year >= MONTH_YEARS.from &&
    year <= MONTH_YEARS.to &&
    month >= 1 &&
    month <= 12
  );
}

/** Whatever arrives, a usable query. Never throws. */
export function parseTaskQuery(raw: RawQuery | null | undefined): TaskQuery {
  try {
    const due = oneOf(raw, "due", DUE_PRESETS);
    let dueFrom = single(raw, "dueFrom");
    let dueTo = single(raw, "dueTo");
    if (!validDay(dueFrom)) dueFrom = null;
    if (!validDay(dueTo)) dueTo = null;
    // A range that ends before it starts is no range.
    if (dueFrom && dueTo && dueFrom > dueTo) {
      dueFrom = null;
      dueTo = null;
    }
    const { page, order } = parseListQuery({
      page: single(raw, "page") ?? undefined,
      order: single(raw, "order") ?? undefined,
    });
    const month = single(raw, "month");
    return {
      clients: ids(raw, "client"),
      projects: ids(raw, "project"),
      assignees: ids(raw, "assignee"),
      assignedBy: ids(raw, "assignedBy"),
      statuses: ids(raw, "status"),
      priorities: choices(raw, "priority", PRIORITIES),
      approvals: choices(raw, "approval", APPROVAL_CHOICES),
      tags: ids(raw, "tag"),
      recurring: oneOf(raw, "recurring", RECURRING_CHOICES),
      email: oneOf(raw, "email", EMAIL_CHOICES),
      cf: customParams(raw).found,
      due,
      dueFrom: due ? null : dueFrom,
      dueTo: due ? null : dueTo,
      open: single(raw, "open") === "1",
      doneThisWeek: single(raw, "done") === "this-week",
      attention: oneOf(raw, "attention", ATTENTION_PRESETS),
      group: oneOf(raw, "group", GROUPS),
      view: oneOf(raw, "view", VIEWS) ?? "list",
      month: validMonth(month) ? month : null,
      page,
      order,
      savedView: oneId(raw, "savedView"),
    };
  } catch {
    return { ...EMPTY_QUERY };
  }
}

/**
 * Which filters of an address had a value that could not be used and was
 * dropped (a date that is not a date, a reversed range, an unknown approval
 * state, a malformed id), named as the notice says them. Empty for a clean
 * address; never throws.
 */
export function ignoredFilters(raw: RawQuery | null | undefined): string[] {
  try {
    const bad = (key: string, ok: (value: string) => boolean) =>
      valuesOf(raw, key).some((v) => typeof v !== "string" || !ok(v));
    const isId = (v: string) => v.length <= MAX_VALUE_LENGTH && ID.test(v);
    const parsed = parseTaskQuery(raw);
    const asked = (key: string) => valuesOf(raw, key).length > 0;
    const found: string[] = [];
    // The range: an unreadable end, two ends the wrong way round, or a preset
    // that is not one.
    const dueBad =
      (asked("due") && parsed.due === null) ||
      (parsed.due === null &&
        ((asked("dueFrom") && parsed.dueFrom === null) ||
          (asked("dueTo") && parsed.dueTo === null)));
    if (dueBad) found.push("date range");
    if (bad("approval", (v) => APPROVAL_CHOICES.some((c) => c === v))) {
      found.push("approval filter");
    }
    if (bad("tag", isId)) found.push("tag filter");
    // Neither "yes" nor "no", or asked twice: no Repeats filter is applied.
    if (asked("recurring") && parsed.recurring === null) found.push("repeats filter");
    if (asked("email") && parsed.email === null) found.push("email filter");
    // A custom field filter that is no filter at all (E08 S69); whether its
    // field and value fit needs the field, which the server checks.
    if (customParams(raw).bad) found.push(CUSTOM_IGNORED);
    if (bad("client", isId)) found.push("client filter");
    if (bad("project", isId)) found.push("project filter");
    if (bad("assignee", isId)) found.push("assignee filter");
    if (bad("assignedBy", isId)) found.push("assigned by filter");
    if (bad("status", isId)) found.push("status filter");
    if (bad("priority", (v) => PRIORITIES.some((c) => c === v))) {
      found.push("priority filter");
    }
    // A grouping that is not one of the four (or asked twice) is dropped.
    if (asked("group") && parsed.group === null) found.push("grouping");
    // A view that is not one (S55): the list is shown.
    if (asked("view") && single(raw, "view") !== parsed.view) found.push("view");
    // A month that is not one (S56): the current month is shown.
    if (asked("month") && parsed.month === null) found.push("month");
    return found;
  } catch {
    return [];
  }
}

/** The query as search params, in canonical order, defaults left out. */
export function taskQueryParams(query: TaskQuery): URLSearchParams {
  const params = new URLSearchParams();
  const add = (key: string, values: readonly string[]) => {
    for (const value of values) params.append(key, value);
  };
  add("client", query.clients);
  add("project", query.projects);
  add("assignee", query.assignees);
  add("assignedBy", query.assignedBy);
  add("status", query.statuses);
  add("priority", query.priorities);
  if (query.due) params.set("due", query.due);
  if (!query.due && query.dueFrom) params.set("dueFrom", query.dueFrom);
  if (!query.due && query.dueTo) params.set("dueTo", query.dueTo);
  add("approval", query.approvals);
  add("tag", query.tags);
  if (query.recurring) params.set("recurring", query.recurring);
  if (query.email) params.set("email", query.email);
  for (const id of Object.keys(query.cf).sort()) {
    params.set(`${CUSTOM_PREFIX}${id}`, query.cf[id]);
  }
  if (query.open) params.set("open", "1");
  if (query.doneThisWeek) params.set("done", "this-week");
  if (query.attention) params.set("attention", query.attention);
  if (query.group) params.set("group", query.group);
  if (query.view !== "list") params.set("view", query.view);
  if (query.month) params.set("month", query.month);
  if (query.order === "latest") params.set("order", "latest");
  if (query.page > 1) params.set("page", String(query.page));
  if (query.savedView) params.set("savedView", query.savedView);
  return params;
}

/** The canonical query string, without a leading "?". */
export const serialiseTaskQuery = (query: TaskQuery): string =>
  taskQueryParams(query).toString();

/** Parse then serialise: the one form a saved view or a link stores. */
export const canonicalTaskQuery = (raw: RawQuery | null | undefined): string =>
  serialiseTaskQuery(parseTaskQuery(raw));

/** A path with the query, "/tasks" when the query is empty. */
export function taskQueryHref(path: string, query: TaskQuery): string {
  const text = serialiseTaskQuery(query);
  return text ? `${path}?${text}` : path;
}

/** Filters narrow the list; page, order, group and view do not. */
export function hasFilters(query: TaskQuery): boolean {
  return (
    query.clients.length +
      query.projects.length +
      query.assignees.length +
      query.assignedBy.length +
      query.statuses.length +
      query.priorities.length +
      query.approvals.length +
      query.tags.length >
      0 ||
    query.recurring !== null ||
    query.email !== null ||
    Object.keys(query.cf).length > 0 ||
    query.due !== null ||
    query.dueFrom !== null ||
    query.dueTo !== null ||
    query.open ||
    query.doneThisWeek ||
    query.attention !== null
  );
}

// ---- Resolving to conditions ----

type Category = "NOT_STARTED" | "ACTIVE" | "WAITING" | "PARKED" | "DONE";
type ApprovalState = "NONE" | "PENDING" | "APPROVED" | "CHANGES_REQUESTED";
type PriorityValue = "LOW" | "MEDIUM" | "HIGH" | "URGENT";

/**
 * Plain conditions, field for field those of the data layer's TaskFilter (the
 * server spreads them in). Empty lists are never produced: a field is either
 * absent or has values.
 */
export interface QueryConditions {
  inClients?: string[];
  inProjects?: string[];
  inOwners?: string[];
  inAssignedBy?: string[];
  inStatuses?: string[];
  inPriorities?: PriorityValue[];
  inApprovalStates?: ApprovalState[];
  inTags?: string[];
  /** true: made by a recurrence rule; false: not (E08 S66). */
  recurring?: boolean;
  /** true: only tasks an email created (E10 S82). */
  fromEmail?: boolean;
  /** true: only those an email created that have no client yet (E10 S82). */
  needsTriage?: boolean;
  /** true: only tasks with a reported "Done" waiting for confirmation (E10 S86). */
  reportedDone?: boolean;
  /** Custom field filters, added by the server once it knows the fields (E08 S69). */
  customFields?: CustomConditionPlain[];
  due?: { from?: Date; to?: Date };
  categories?: Category[];
  notCategories?: Category[];
  statusRole?: "REVIEW" | "CHANGES" | "CLIENT_REVIEW";
  /** Became its current status at or after this instant. */
  statusChangedFrom?: Date;
  /** Became its current status before this instant. */
  statusChangedBefore?: Date;
  /** Last updated before this instant. */
  updatedBefore?: Date;
}

const APPROVAL_STATE: Record<ApprovalChoice, ApprovalState> = {
  none: "NONE",
  pending: "PENDING",
  approved: "APPROVED",
  "changes-requested": "CHANGES_REQUESTED",
};

const OPEN_NOT: Category[] = ["DONE", "PARKED"];

const dayOf = (iso: string) => new Date(`${iso}T00:00:00Z`);

/**
 * What the query asks for as of `now`. The day and week are the workspace's
 * own (Asia/Kolkata), weeks start on Monday.
 */
export function resolveTaskQuery(query: TaskQuery, now: Date): QueryConditions {
  const found: QueryConditions = {};
  if (query.clients.length) found.inClients = [...query.clients];
  if (query.projects.length) found.inProjects = [...query.projects];
  if (query.assignees.length) found.inOwners = [...query.assignees];
  if (query.assignedBy.length) found.inAssignedBy = [...query.assignedBy];
  if (query.statuses.length) found.inStatuses = [...query.statuses];
  if (query.priorities.length) {
    found.inPriorities = query.priorities.map(
      (p) => p.toUpperCase() as PriorityValue,
    );
  }
  if (query.approvals.length) {
    found.inApprovalStates = query.approvals.map((a) => APPROVAL_STATE[a]);
  }
  if (query.tags.length) found.inTags = [...query.tags];
  if (query.recurring) found.recurring = query.recurring === "yes";
  if (query.email === "any") found.fromEmail = true;
  if (query.email === "triage") found.needsTriage = true;
  if (query.email === "confirm") found.reportedDone = true;

  const today = localToday(now);
  const notCategories = new Set<Category>();
  if (query.open) OPEN_NOT.forEach((c) => notCategories.add(c));
  if (query.due === "today") {
    found.due = { from: today, to: today };
  } else if (query.due === "this-week") {
    const monday = localWeekStart(now);
    found.due = { from: monday, to: addDays(monday, 6) };
  } else if (query.due === "overdue") {
    // Before today, and not finished or parked.
    found.due = { to: addDays(today, -1) };
    OPEN_NOT.forEach((c) => notCategories.add(c));
  } else if (query.dueFrom || query.dueTo) {
    found.due = {
      ...(query.dueFrom && { from: dayOf(query.dueFrom) }),
      ...(query.dueTo && { to: dayOf(query.dueTo) }),
    };
  }
  if (query.attention === "in-review-3d") {
    // In a review status for longer than 72 hours (elapsed, not calendar days).
    found.statusRole = "REVIEW";
    found.statusChangedBefore = inReviewBefore(now);
    OPEN_NOT.forEach((c) => notCategories.add(c));
  } else if (query.attention === "stale-7d") {
    found.updatedBefore = notUpdatedBefore(now);
    OPEN_NOT.forEach((c) => notCategories.add(c));
  }
  if (notCategories.size) found.notCategories = [...notCategories];
  if (query.doneThisWeek) {
    found.categories = ["DONE"];
    found.statusChangedFrom = localDayStart(localWeekStart(now), now);
  }
  return found;
}

// ---- Summary presets (the counts and the clicks that open them) ----

export const SUMMARY_PRESETS = [
  "open",
  "due-today",
  "overdue",
  "waiting",
  "completed-week",
] as const;
export type SummaryPreset = (typeof SUMMARY_PRESETS)[number];

/** The query a summary count stands for; clicking the count opens this one. */
export function presetQuery(preset: SummaryPreset): TaskQuery {
  switch (preset) {
    case "open":
      return { ...EMPTY_QUERY, open: true };
    case "due-today":
      return { ...EMPTY_QUERY, open: true, due: "today" };
    case "overdue":
      return { ...EMPTY_QUERY, open: true, due: "overdue" };
    case "waiting":
      return { ...EMPTY_QUERY, approvals: ["pending"] };
    case "completed-week":
      return { ...EMPTY_QUERY, doneThisWeek: true };
  }
}

/** The conditions of a preset: the same function the count and the list use. */
export const presetConditions = (
  preset: SummaryPreset,
  now: Date,
): QueryConditions => resolveTaskQuery(presetQuery(preset), now);

// ---- Attention rules (S48) ----

export const ATTENTION_RULES = [
  "overdue",
  "in-review",
  "pending-approval",
  "not-updated",
] as const;
export type AttentionRule = (typeof ATTENTION_RULES)[number];

/**
 * The query a group's count stands for; "View all N tasks" opens exactly this
 * one, so the list total is the count. Completed and Parked are out of every
 * group (`open`, or implied by the rule).
 */
export function attentionQuery(rule: AttentionRule): TaskQuery {
  switch (rule) {
    case "overdue":
      return presetQuery("overdue");
    case "in-review":
      return { ...EMPTY_QUERY, attention: "in-review-3d" };
    case "pending-approval":
      return { ...EMPTY_QUERY, approvals: ["pending"], open: true };
    case "not-updated":
      return { ...EMPTY_QUERY, attention: "stale-7d" };
  }
}

/** The conditions of a group: the same function the count and the list use. */
export const attentionConditions = (
  rule: AttentionRule,
  now: Date,
): QueryConditions => resolveTaskQuery(attentionQuery(rule), now);
