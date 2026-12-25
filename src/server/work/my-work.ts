// My Work (S25): the actor's own tasks that are due. No Next.js imports; the
// clock is passed in.
import { day, localDay, localTime, weekdayDay } from "../../lib/dates";
import { markerWords } from "../../lib/recurrence-view";
import { forSurface } from "../../lib/saved-views";
import { taskKey } from "../../lib/task";
import { usableCustom, type FilterOptions } from "../../lib/task-filters";
import {
  hasFilters,
  ignoredFilters,
  parseTaskQuery,
  type RawQuery,
  type TaskQuery,
} from "../../lib/task-query";
import { sectionsFor, type WorkSectionId } from "../../lib/work-sections";
import {
  addDays,
  daysBetween,
  localToday,
  UPCOMING_DAYS,
} from "../../lib/work-day";
import {
  forWorkspace,
  type ScopedData,
  type TaskFilter,
  type TaskLine,
  type TaskRecord,
} from "../data";
import { logFailure } from "../log";
import { type Db, type WorkActor } from "./actor";
import { workspaceStatuses } from "./statuses";
import { filterOptions, ignoredWithCustom, usableConditions } from "./task-query";
import { couldDecideReview, toChoice, type StatusChoice } from "./task-status";
import { listFilter } from "./tasks";

/** Most rows one section holds; My Work has no paging, so a cut one says so (S110). */
export const SECTION_LIMIT = 200;

/** How many tasks a section has, counted only when its rows may have been cut. */
async function totalOf(
  data: ScopedData,
  rows: readonly unknown[],
  filter: TaskFilter,
): Promise<number> {
  if (rows.length < SECTION_LIMIT) return rows.length;
  // Never fewer than what is shown, if tasks went between the two reads.
  return Math.max(rows.length, await data.tasks.count(filter));
}

export interface WorkRow {
  key: string;
  title: string;
  /** Null for a Guest, who is not shown client names here. */
  client: string | null;
  project: string | null;
  status: { name: string; category: TaskRecord["status"]["category"] };
  /** For the one-tap status change: what it is checked against. */
  statusId: string;
  version: number;
  hasDeliverable: boolean;
  /** Under review, and the actor (who owns it) could not decide the review. */
  waitingForReviewer: boolean;
  priority: TaskRecord["priority"];
  /** "Mon 7 Dec" */
  due: string;
  /** Whole days past due; 0 unless overdue. */
  overdueDays: number;
  /** "T-142" for a subtask (E08 S64): the marker's link. */
  parentKey?: string;
  /** Done and all subtasks of a parent; absent with none. */
  subtasks?: { done: number; total: number };
  /** The rule that made it (E08 S66); the rows are the viewer's own tasks, so it opens. */
  repeat?: { ruleId: string; words: string; stopped: boolean; linked: boolean };
}

export interface WorkDay {
  /** "Thu 10 Dec" */
  label: string;
  rows: WorkRow[];
}

/** One heading of My Work grouped by client, project or status (S52). */
export interface WorkGroup {
  label: string;
  rows: WorkRow[];
}

/** What the address asked of My Work (S52), once the viewer's options are known. */
export interface MyWorkAsk {
  /** As parsed and cleaned for My Work (no assignee, groups of its own). */
  query: TaskQuery;
  /** Null when the address was not read (callers that pass no query). */
  options: FilterOptions | null;
  /** A filter asked only for values the viewer may not use. */
  forcedEmpty: boolean;
  ignored: string[];
  asOf: string;
  /** Tasks in the base list, whatever the filters; only counted when filtered. */
  everything: number;
  /** Rows by the chosen grouping, when it is client, project or status. */
  groups: WorkGroup[] | null;
}

export interface MyWork extends MyWorkAsk {
  /** False for a Guest. */
  showClient: boolean;
  /** Due before today, the longest overdue first (S152). */
  overdue: WorkRow[];
  /** How many there are; more than `overdue` holds when it was cut. */
  overdueTotal: number;
  /** Due today. */
  today: WorkRow[];
  /** How many there are, likewise. */
  todayTotal: number;
  /** Days that have tasks, soonest first. */
  upcoming: WorkDay[];
  /** How many there are in all of `upcoming`, likewise. */
  upcomingTotal: number;
  /** The last day Upcoming reaches: "Wed 16 Dec". */
  horizon: string;
  /** Every status, for the menu on each row; empty if they could not be read. */
  choices: StatusChoice[];
}

/**
 * The user's conditions ANDed with a section's fixed ones. Where both set the
 * same field the two are combined (categories intersect, excluded categories
 * add up, dates intersect), never replaced, so a filter only ever narrows.
 */
function narrowed(user: TaskFilter, fixed: TaskFilter): TaskFilter {
  const out: TaskFilter = { ...user, ...fixed };
  if (user.notCategories || fixed.notCategories) {
    out.notCategories = [
      ...new Set([...(user.notCategories ?? []), ...(fixed.notCategories ?? [])]),
    ];
  }
  if (user.categories && fixed.categories) {
    out.categories = user.categories.filter((c) => fixed.categories!.includes(c));
  } else if (user.categories) {
    out.categories = user.categories;
  }
  if (user.statusRole && fixed.statusRole && user.statusRole !== fixed.statusRole) {
    // Two different roles at once: nothing has both.
    out.categories = [];
  } else if (user.statusRole) {
    out.statusRole = user.statusRole;
  }
  if (user.due && fixed.due) {
    const froms = [user.due.from, fixed.due.from].filter((d): d is Date => !!d);
    const tos = [user.due.to, fixed.due.to].filter((d): d is Date => !!d);
    out.due = {
      ...(froms.length && { from: new Date(Math.max(...froms.map(Number))) }),
      ...(tos.length && { to: new Date(Math.min(...tos.map(Number))) }),
    };
  } else if (user.due) {
    out.due = user.due;
  }
  return out;
}

/** The query of the address as My Work reads it. */
const myWorkQuery = (raw: RawQuery | undefined, showClient: boolean): TaskQuery => {
  const query = forSurface("MY_WORK", parseTaskQuery(raw));
  // A Guest is not shown client or project names, so cannot group by them.
  return showClient || (query.group !== "client" && query.group !== "project")
    ? query
    : { ...query, group: null };
};

/** The user's conditions of the address for this viewer, with the options read. */
async function ask(
  actor: WorkActor,
  raw: RawQuery | undefined,
  now: Date,
  db?: Db,
  /** The page also draws the filter bar, so it needs the options even unfiltered. */
  forBar = false,
) {
  const query = myWorkQuery(raw, actor.role !== "GUEST");
  if (raw === undefined || (!forBar && !hasFilters(query))) {
    return { query, options: null, user: {} as TaskFilter, forcedEmpty: false };
  }
  // The bar is an extra: if its options cannot be read, My Work still shows
  // the base list (with no bar) rather than failing as a whole.
  const options = await filterOptions(actor, db).catch((error: unknown) => {
    if (!forBar) throw error;
    logFailure("my-work-options-failed", error);
    return null;
  });
  if (!options) {
    return { query, options, user: {} as TaskFilter, forcedEmpty: false };
  }
  const { conditions, forcedEmpty } = usableConditions(query, now, options);
  return { query, options, user: conditions as TaskFilter, forcedEmpty };
}

/**
 * The statuses on offer in each row's menu. If they cannot be read, the rows
 * show the status as text rather than the whole page failing.
 */
async function statusChoices(
  data: Pick<ScopedData, "statuses">,
): Promise<StatusChoice[]> {
  try {
    return (await workspaceStatuses(data)).map(toChoice);
  } catch (error) {
    logFailure("status-choices-failed", error);
    return [];
  }
}

/**
 * The actor's own tasks due today or overdue, and due in the next 7 days, in
 * the workspace's calendar. Null for a role that has no task list. Buckets go
 * by status category, never by name: Completed and Parked tasks never appear.
 */
export async function getMyWork(
  actor: WorkActor,
  now: Date,
  db?: Db,
  /** The address's query (S52): ANDed onto the base list; omitted means none. */
  raw?: RawQuery,
): Promise<MyWork | null> {
  const data = forWorkspace(actor, db);
  const base = await listFilter(actor, data);
  if (!base) return null;
  const today = localToday(now);
  const horizon = addDays(today, UPCOMING_DAYS);
  const { query, options: filterChoices, user, forcedEmpty } = await ask(
    actor,
    raw,
    now,
    db,
    true,
  );
  const mine: TaskFilter = {
    ...base,
    ownerId: actor.membershipId,
    notCategories: ["DONE", "PARKED"],
  };
  const windows = [
    { to: addDays(today, -1) },
    { from: today, to: today },
    { from: addDays(today, 1), to: horizon },
  ] as const;
  const options = { latestFirst: false, skip: 0, take: SECTION_LIMIT };
  const filtered = hasFilters(query);
  const [lateFilter, dueFilter, comingFilter] = windows.map((window) =>
    narrowed(user, { ...mine, due: window }),
  );
  const [choices, late, due, coming, everything] = await Promise.all([
    statusChoices(data),
    data.tasks.page(lateFilter, options),
    data.tasks.page(dueFilter, options),
    data.tasks.page(comingFilter, options),
    filtered
      ? Promise.all(
          windows.map((window) => data.tasks.count({ ...mine, due: window })),
        ).then((counts) => counts.reduce((sum, count) => sum + count, 0))
      : null,
  ]);
  const [overdueTotal, todayTotal, upcomingTotal] = await Promise.all([
    totalOf(data, late, lateFilter),
    totalOf(data, due, dueFilter),
    totalOf(data, coming, comingFilter),
  ]);

  const showClient = actor.role !== "GUEST";
  const row = (line: TaskLine): WorkRow => ({
    key: taskKey(line.number),
    title: line.title,
    client: showClient ? (line.client?.name ?? null) : null,
    project: showClient ? (line.project?.name ?? null) : null,
    status: { name: line.status.name, category: line.status.category },
    statusId: line.status.id,
    version: line.version,
    hasDeliverable: line.hasDeliverable,
    // These rows are all the actor's own tasks.
    waitingForReviewer:
      choices.some((one) => one.id === line.status.id && one.review) &&
      !couldDecideReview(actor, { isTaskOwner: true }),
    priority: line.priority,
    due: weekdayDay(line.dueDate!),
    overdueDays: Math.max(0, daysBetween(line.dueDate!, today)),
    ...(line.parentNumber ? { parentKey: taskKey(line.parentNumber) } : {}),
    ...(line.subtasks ? { subtasks: line.subtasks } : {}),
    ...(line.repeat
      ? {
          repeat: {
            ruleId: line.repeat.ruleId,
            words: markerWords(line.repeat),
            stopped: line.repeat.stopped,
            linked: true,
          },
        }
      : {}),
  });

  const days: WorkDay[] = [];
  for (const line of coming) {
    const label = weekdayDay(line.dueDate!);
    const group = days.at(-1);
    if (group?.label === label) group.rows.push(row(line));
    else days.push({ label, rows: [row(line)] });
  }
  const overdueRows = late.map(row);
  const todayRows = due.map(row);
  return {
    showClient,
    overdue: overdueRows,
    overdueTotal,
    today: todayRows,
    todayTotal,
    upcoming: days,
    upcomingTotal,
    horizon: weekdayDay(horizon),
    choices,
    query: filterChoices ? usableCustom(query, filterChoices).query : query,
    options: filterChoices,
    forcedEmpty,
    ignored:
      raw === undefined
        ? []
        : filterChoices
          ? ignoredWithCustom(raw, query, filterChoices)
          : ignoredFilters(raw),
    asOf: now.toISOString(),
    everything: everything ?? overdueTotal + todayTotal + upcomingTotal,
    groups: grouped(query, [...overdueRows, ...todayRows, ...days.flatMap((d) => d.rows)], choices),
  };
}

/** How many tasks a query holds in My Work (the sheet's "Show N tasks"). */
export async function countMyWork(
  actor: WorkActor,
  raw: RawQuery,
  now: Date,
  db?: Db,
): Promise<number | null> {
  const data = forWorkspace(actor, db);
  const base = await listFilter(actor, data);
  if (!base) return null;
  const { user } = await ask(actor, raw, now, db);
  const today = localToday(now);
  const mine: TaskFilter = {
    ...base,
    ownerId: actor.membershipId,
    notCategories: ["DONE", "PARKED"],
  };
  const counts = await Promise.all(
    [{ to: today }, { from: addDays(today, 1), to: addDays(today, UPCOMING_DAYS) }].map(
      (due) => data.tasks.count(narrowed(user, { ...mine, due })),
    ),
  );
  return counts[0] + counts[1];
}

/**
 * The rows under one heading per client, project or status (S52), headings A to
 * Z with "none" last, statuses in workflow order; null for the Day layout.
 */
function grouped(
  query: TaskQuery,
  rows: WorkRow[],
  choices: StatusChoice[],
): WorkGroup[] | null {
  const by = query.group;
  if (by !== "client" && by !== "project" && by !== "status") return null;
  const none = by === "client" ? "No client" : by === "project" ? "No project" : "No status";
  const labelOf = (row: WorkRow) =>
    (by === "client" ? row.client : by === "project" ? row.project : row.status.name) ??
    none;
  const found = new Map<string, WorkRow[]>();
  for (const row of rows) {
    const label = labelOf(row);
    found.set(label, [...(found.get(label) ?? []), row]);
  }
  const position = (label: string) => {
    const at = choices.findIndex((choice) => choice.name === label);
    return at === -1 ? choices.length : at;
  };
  return [...found.entries()]
    .sort(([a], [b]) => {
      if (by === "status") return position(a) - position(b) || a.localeCompare(b);
      if ((a === none) !== (b === none)) return a === none ? 1 : -1;
      return a.localeCompare(b, "en", { sensitivity: "base", numeric: true });
    })
    .map(([label, groupRows]) => ({ label, rows: groupRows }));
}

/** One line of Waiting on others, To review or Assigned by me. */
export interface SectionRow {
  key: string;
  title: string;
  /** Null for a Guest, who is not shown client names here. */
  client: string | null;
  project: string | null;
  status: { name: string; category: TaskRecord["status"]["category"] };
  /** Who owns it; shown where it is not the viewer. */
  owner: string;
  /** "4 Dec", or null without a due date. */
  due: string | null;
  overdue: boolean;
  /** Only in To confirm (E10 S86): who reported it done, and when. */
  reported?: { by: string; at: string };
}

export interface WorkSection {
  showClient: boolean;
  rows: SectionRow[];
  /** How many there are; more than `rows` holds when it was cut. */
  total: number;
}

/**
 * One section below Today and Upcoming, each loaded on its own. Null when the
 * role has no such section. Sections go by status category and status role,
 * never by name; what the actor may see is what the task list shows them.
 *
 * - waiting: their own tasks in a Waiting category.
 * - review: tasks in the review status, in the clients they manage (every
 *   client for an Admin), never ones they own.
 * - assigned: open tasks they gave to someone else.
 */
export async function getWorkSection(
  actor: WorkActor,
  id: WorkSectionId,
  now: Date,
  db?: Db,
  /** The address's query (S52), ANDed onto the section's own conditions. */
  raw?: RawQuery,
): Promise<WorkSection | null> {
  if (!sectionsFor(actor.role).includes(id)) return null;
  const data = forWorkspace(actor, db);
  const base = await listFilter(actor, data);
  if (!base) return null;
  const { user } = await ask(actor, raw, now, db);
  const me = actor.membershipId;
  const fixed: TaskFilter =
    id === "waiting"
      ? { ...base, ownerId: me, categories: ["WAITING"] }
      : id === "review"
        ? { ...base, statusRole: "REVIEW", notOwnerId: me }
        : id === "confirm"
          ? // Reports in the clients the viewer may confirm for, never their own.
            { ...base, reportedDone: true, notReportedBy: me }
          : {
              ...base,
              assignedById: me,
              notOwnerId: me,
              notCategories: ["DONE"],
            };
  const filter = narrowed(user, fixed);
  const found = await data.tasks.page(filter, {
    latestFirst: false,
    skip: 0,
    take: SECTION_LIMIT,
  });
  const total = await totalOf(data, found, filter);
  // Oldest report first.
  const lines =
    id === "confirm"
      ? [...found].sort(
          (a, b) =>
            (a.reportedDone?.at.getTime() ?? 0) - (b.reportedDone?.at.getTime() ?? 0),
        )
      : found;
  const today = localToday(now);
  const showClient = actor.role !== "GUEST";
  return {
    showClient,
    total,
    rows: lines.map((line) => ({
      key: taskKey(line.number),
      title: line.title,
      client: showClient ? (line.client?.name ?? null) : null,
      project: showClient ? (line.project?.name ?? null) : null,
      status: { name: line.status.name, category: line.status.category },
      owner: line.owner.name ?? line.owner.email,
      due: line.dueDate && day(line.dueDate),
      overdue: !!line.dueDate && daysBetween(line.dueDate, today) > 0,
      ...(id === "confirm" && line.reportedDone
        ? {
            reported: {
              by: line.reportedDone.by,
              at: `${localDay(line.reportedDone.at)}, ${localTime(line.reportedDone.at)}`,
            },
          }
        : {}),
    })),
  };
}
