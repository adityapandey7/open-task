// The Calendar (E06 S56): a month of tasks on their due dates, from the same
// permitted query as the list and the board (the viewer's own scope is ANDed
// last). The whole visible grid is read, Monday before the 1st to Sunday after
// the last day, so spill-over days show their tasks too. Day totals come from
// one groupBy; each day's first three tasks are its chips; a day's full list is
// read on demand. No Next.js imports.
import {
  CALENDAR_SCAN,
  DAY_CHIPS,
  DAY_LIST_MAX,
  dayOf,
  firstSelected,
  isOverdue,
  isoDay,
  monthGrid,
  shownMonth,
  withinDays,
} from "../../lib/calendar";
import { usableCustom, type FilterOptions } from "../../lib/task-filters";
import {
  EMPTY_QUERY,
  hasFilters,
  MONTH_YEARS,
  parseTaskQuery,
  validDay,
  type RawQuery,
  type TaskQuery,
} from "../../lib/task-query";
import { localToday } from "../../lib/work-day";
import { forWorkspace, type ScopedData, type TaskFilter, type TaskLine } from "../data";
import { scopeFor } from "../policy/permissions";
import type { Db, WorkActor } from "./actor";
import {
  filterOptions,
  ignoredWithCustom,
  permittedFilter,
  taskQueryFilter,
  usableConditions,
} from "./task-query";
import { listRow, type TaskListRow } from "./tasks";

/** One task as a chip, a popover line or a phone card shows it. */
export interface CalendarTask
  extends Pick<TaskListRow, "key" | "title" | "client" | "owner" | "status"> {
  /** YYYY-MM-DD */
  dueIso: string;
  /** Due before today (Asia/Kolkata), and not Completed or Parked. */
  overdue: boolean;
}

export interface CalendarDay {
  iso: string;
  /** Every task of the filters due this day. */
  total: number;
  /** The first `DAY_CHIPS` of them, by number. */
  chips: CalendarTask[];
}

export interface DayList {
  iso: string;
  total: number;
  /** Up to `DAY_LIST_MAX`, by number. */
  tasks: CalendarTask[];
}

export interface CalendarMonth {
  /** What the address asked for, parsed. */
  query: TaskQuery;
  /** The month shown, YYYY-MM. */
  month: string;
  /** The workspace's today, YYYY-MM-DD. */
  today: string;
  /** The days of the grid that have tasks, in date order. */
  days: CalendarDay[];
  /** Tasks due in the month itself (spill-over days not counted). */
  inMonth: number;
  /** Matching tasks with no due date. */
  noDue: number;
  /** Every task matching the filters, in any month or none. */
  total: number;
  /** Every task the viewer may see, whatever the filters. */
  everything: number;
  /** The phone's day list: today if in the month, else its first day with tasks. */
  selected: DayList;
  options: FilterOptions;
  forcedEmpty: boolean;
  ignored: string[];
  asOf: string;
}

function taskOf(line: TaskLine, todayIso: string): CalendarTask {
  const row = listRow(line);
  const dueIso = line.dueDate ? isoDay(line.dueDate) : todayIso;
  return {
    key: row.key,
    title: row.title,
    client: row.client,
    owner: row.owner,
    status: row.status,
    dueIso,
    overdue: isOverdue(dueIso, line.status.category, todayIso),
  };
}

/**
 * The viewer's permitted filter for an address and its filter options; null
 * for a role with no task list (a client user).
 */
async function calendarFilter(
  actor: WorkActor,
  query: TaskQuery,
  now: Date,
  data: ScopedData,
  db?: Db,
) {
  if (actor.role === "CLIENT" || scopeFor(actor.role, "task.view") === "none") {
    return null;
  }
  const options = await filterOptions(actor, db);
  if (!options) return null;
  const { conditions, forcedEmpty } = usableConditions(query, now, options);
  const filter = await permittedFilter(actor, conditions, data);
  return filter ? { filter, conditions, options, forcedEmpty } : null;
}

/**
 * The same filter narrowed to some days. The viewer's scope never names a due
 * date (it is a client list or "own or watched"), so narrowing `due` after it
 * is applied cannot widen it.
 */
const onDays = (
  filter: TaskFilter,
  asked: TaskFilter["due"],
  from: Date,
  to: Date,
): TaskFilter => ({ ...filter, due: withinDays(asked, from, to) });

/** A day's tasks, by number, with its total. */
async function dayList(
  data: ScopedData,
  filter: TaskFilter,
  asked: TaskFilter["due"],
  iso: string,
  todayIso: string,
  total?: number,
): Promise<DayList> {
  const day = dayOf(iso);
  const inDay = onDays(filter, asked, day, day);
  const [count, lines] = await Promise.all([
    total ?? data.tasks.count(inDay),
    total === 0
      ? []
      : data.tasks.page(inDay, {
          latestFirst: false,
          skip: 0,
          take: DAY_LIST_MAX,
          watcherId: filter.involving,
        }),
  ]);
  return { iso, total: count, tasks: lines.map((line) => taskOf(line, todayIso)) };
}

/** The month for this address; null for a role with no task list. */
export async function calendarMonth(
  actor: WorkActor,
  raw: RawQuery,
  now: Date,
  db?: Db,
): Promise<CalendarMonth | null> {
  const data = forWorkspace(actor, db);
  const query = parseTaskQuery(raw);
  const found = await calendarFilter(actor, query, now, data, db);
  if (!found) return null;
  const { filter, conditions, options, forcedEmpty } = found;
  const month = shownMonth(query, now);
  const grid = monthGrid(month);
  const today = isoDay(localToday(now));
  const inGrid = onDays(filter, conditions.due, grid.from, grid.to);

  const [counted, numbers, total, dated, everything] = await Promise.all([
    data.tasks.dueCounts(inGrid),
    data.tasks.dueNumbers(inGrid, CALENDAR_SCAN),
    data.tasks.count(filter),
    // With a due filter, undated tasks match nothing anyway.
    conditions.due ? null : data.tasks.count({ ...filter, due: {} }),
    hasFilters(query)
      ? taskQueryFilter(actor, EMPTY_QUERY, now, data).then((all) =>
          all ? data.tasks.count(all) : 0,
        )
      : null,
  ]);

  const counts: Record<string, number> = {};
  for (const { day, count } of counted) counts[isoDay(day)] = count;

  // Each day's first chips: the due dates are read in (day, number) order.
  const chipNumbers: number[] = [];
  const perDay: Record<string, number> = {};
  for (const { number, dueDate } of numbers) {
    const iso = isoDay(dueDate);
    if ((perDay[iso] ?? 0) < DAY_CHIPS) {
      perDay[iso] = (perDay[iso] ?? 0) + 1;
      chipNumbers.push(number);
    }
  }

  const selectedIso = firstSelected(grid, today, counts);
  const [lines, selected] = await Promise.all([
    chipNumbers.length === 0
      ? []
      : data.tasks.page(
          { ...inGrid, inNumbers: chipNumbers },
          {
            latestFirst: false,
            skip: 0,
            take: chipNumbers.length,
            watcherId: filter.involving,
          },
        ),
    dayList(data, filter, conditions.due, selectedIso, today, counts[selectedIso] ?? 0),
  ]);

  const chips: Record<string, CalendarTask[]> = {};
  for (const line of lines) {
    const task = taskOf(line, today);
    (chips[task.dueIso] ??= []).push(task);
  }
  const days = Object.keys(counts)
    .sort()
    .map((iso) => ({ iso, total: counts[iso], chips: chips[iso] ?? [] }));
  const inMonth = days
    .filter((day) => day.iso.startsWith(month))
    .reduce((sum, day) => sum + day.total, 0);

  return {
    query: usableCustom(query, options).query,
    month,
    today,
    days,
    inMonth,
    noDue: dated === null ? 0 : Math.max(0, total - dated),
    total,
    everything: everything ?? total,
    selected,
    options,
    forcedEmpty,
    ignored: ignoredWithCustom(raw, query, options),
    asOf: now.toISOString(),
  };
}

export type DayOutcome =
  /** No calendar for this role, or not a day. */
  | { status: "denied" }
  | ({ status: "ok" } & DayList);

/**
 * Everything due on one day for the same address (the "+N more" popover and
 * the phone's day list), up to `DAY_LIST_MAX`, with the day's total.
 */
export async function calendarDay(
  actor: WorkActor,
  raw: RawQuery,
  iso: unknown,
  now: Date,
  db?: Db,
): Promise<DayOutcome> {
  if (
    typeof iso !== "string" ||
    !validDay(iso) ||
    Number(iso.slice(0, 4)) < MONTH_YEARS.from ||
    Number(iso.slice(0, 4)) > MONTH_YEARS.to
  ) {
    return { status: "denied" };
  }
  const data = forWorkspace(actor, db);
  const found = await calendarFilter(actor, parseTaskQuery(raw), now, data, db);
  if (!found) return { status: "denied" };
  const list = await dayList(
    data,
    found.filter,
    found.conditions.due,
    iso,
    isoDay(localToday(now)),
  );
  return { status: "ok", ...list };
}
