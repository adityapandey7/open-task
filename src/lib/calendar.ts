// The Calendar view (E06 S56): which month is shown, its Monday-first grid,
// where a due date puts a task, the colour of its chip, the addresses of the
// month controls and of a day's list, and the words. Pure: no I/O.
//
// Due dates are calendar dates, stored at midnight UTC, so a task sits on the
// same day for every viewer. Only "today" (and so the default month) is the
// workspace's own, Asia/Kolkata.
import { formatCount } from "./dashboard";
import { calendarQuery } from "./kanban";
import { taskQueryHref, validMonth, type TaskQuery } from "./task-query";
import { addDays, localToday, WORKSPACE_TZ } from "./work-day";

/** Chips a day shows before "+N more". */
export const DAY_CHIPS = 3;
/** Cards the phone's day list shows before "Show N more". */
export const PHONE_CARDS = 5;
/** A day's full list (the "+N more" popover, the phone's day) reads at most this many. */
export const DAY_LIST_MAX = 200;
/**
 * Due dates read to place chips. The day counts are exact whatever this is;
 * past it, later days show "+N more" without chips.
 */
export const CALENDAR_SCAN = 10_000;

type Category = "NOT_STARTED" | "ACTIVE" | "WAITING" | "PARKED" | "DONE";

/** "2026-12-15" of a stored day. */
export const isoDay = (day: Date): string => day.toISOString().slice(0, 10);
/** The stored (midnight UTC) form of "2026-12-15". */
export const dayOf = (iso: string): Date => new Date(`${iso}T00:00:00Z`);

/** "2026-12" of a stored day. */
export const monthOf = (day: Date): string => isoDay(day).slice(0, 7);

/** The workspace's current month as of `now` (Asia/Kolkata). */
export const currentMonth = (now: Date): string => monthOf(localToday(now));

/** The month a query shows: its own, else the current one. */
export const shownMonth = (query: Pick<TaskQuery, "month">, now: Date): string =>
  query.month ?? currentMonth(now);

const startOf = (month: string) => dayOf(`${month}-01`);

/** The month `by` months after (or before) `month`. */
export function addMonths(month: string, by: number): string {
  const start = startOf(month);
  return monthOf(
    new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + by, 1)),
  );
}

/** The month before or after, or null past the years a month may be in. */
export function stepMonth(month: string, by: -1 | 1): string | null {
  const next = addMonths(month, by);
  return validMonth(next) ? next : null;
}

export interface GridDay {
  /** "2026-12-15" */
  iso: string;
  /** Day of the month. */
  date: number;
  /** In the month shown, not a spill-over day of the one before or after. */
  inMonth: boolean;
  /** 0 is Monday, 6 is Sunday. */
  weekday: number;
}

export interface MonthGrid {
  month: string;
  /** The Monday the grid starts on and the Sunday it ends on (stored form). */
  from: Date;
  to: Date;
  /** Four to six weeks, Monday first. */
  weeks: GridDay[][];
}

/** The month's grid: whole weeks from Monday, covering every day of the month. */
export function monthGrid(month: string): MonthGrid {
  const first = startOf(month);
  const last = addDays(dayOf(`${addMonths(month, 1)}-01`), -1);
  const from = addDays(first, -((first.getUTCDay() + 6) % 7));
  const to = addDays(last, (7 - last.getUTCDay()) % 7);
  const weeks: GridDay[][] = [];
  for (let day = from; day.getTime() <= to.getTime(); day = addDays(day, 1)) {
    const weekday = (day.getUTCDay() + 6) % 7;
    if (weekday === 0) weeks.push([]);
    weeks[weeks.length - 1].push({
      iso: isoDay(day),
      date: day.getUTCDate(),
      inMonth: monthOf(day) === month,
      weekday,
    });
  }
  return { month, from, to, weeks };
}

/**
 * A due range narrowed to [from, to]. Ends the user asked for that are inside
 * the window are kept; a range wholly outside it becomes one that matches
 * nothing (from after to).
 */
export function withinDays(
  due: { from?: Date; to?: Date } | undefined,
  from: Date,
  to: Date,
): { from: Date; to: Date } {
  const start =
    due?.from && due.from.getTime() > from.getTime() ? due.from : from;
  const end = due?.to && due.to.getTime() < to.getTime() ? due.to : to;
  return { from: start, to: end };
}

/** Due before today and not finished or parked: the red chip. */
export function isOverdue(
  dueIso: string,
  category: Category,
  todayIso: string,
): boolean {
  return dueIso < todayIso && category !== "DONE" && category !== "PARKED";
}

export type ChipTone = "act" | "wait" | "nst" | "done" | "parked" | "over";

/** The colour of a chip: overdue first, then the status's category. */
export function chipTone(category: Category, overdue: boolean): ChipTone {
  if (overdue) return "over";
  switch (category) {
    case "ACTIVE":
      return "act";
    case "WAITING":
      return "wait";
    case "DONE":
      return "done";
    case "PARKED":
      return "parked";
    default:
      return "nst";
  }
}

/** The key under the grid, in its order. */
export const LEGEND: { tone: ChipTone; label: string }[] = [
  { tone: "act", label: "In progress or under review" },
  { tone: "wait", label: "Waiting for client or changes requested" },
  { tone: "nst", label: "Not started" },
  { tone: "parked", label: "Parked" },
  { tone: "done", label: "Completed" },
  { tone: "over", label: "Overdue" },
];

const MONTHS =
  "January February March April May June July August September October November December".split(
    " ",
  );
const WEEKDAYS = "Monday Tuesday Wednesday Thursday Friday Saturday Sunday".split(" ");
const SHORT_MONTHS = MONTHS.map((name) => name.slice(0, 3));

/** "December 2026" */
export function monthLabel(month: string): string {
  const start = startOf(month);
  return `${MONTHS[start.getUTCMonth()]} ${start.getUTCFullYear()}`;
}

/** The week's day names, Monday first. */
export const WEEKDAY_NAMES = WEEKDAYS;

/** "Tuesday 15 December" */
export function longDay(iso: string): string {
  const day = dayOf(iso);
  return `${WEEKDAYS[(day.getUTCDay() + 6) % 7]} ${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]}`;
}

/** "Tue 15 December" */
export function dayHeading(iso: string): string {
  const day = dayOf(iso);
  return `${WEEKDAYS[(day.getUTCDay() + 6) % 7].slice(0, 3)} ${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]}`;
}

/** "Tue 15 December 2026" */
export const dayHeadingYear = (iso: string): string =>
  `${dayHeading(iso)} ${iso.slice(0, 4)}`;

/** "Dec", for the first day of a month in the grid. */
export const shortMonth = (iso: string): string =>
  SHORT_MONTHS[dayOf(iso).getUTCMonth()];

/** "15 Dec" */
const shortDay = (iso: string) => {
  const day = dayOf(iso);
  return `${day.getUTCDate()} ${SHORT_MONTHS[day.getUTCMonth()]}`;
};

/** "1 task due", "14 tasks due" */
export const tasksDue = (count: number): string =>
  `${formatCount(count)} ${count === 1 ? "task" : "tasks"} due`;

/** "Tuesday 15 December, 2 tasks due" (what a day says to a screen reader). */
export const dayName = (iso: string, count: number): string =>
  count === 0 ? `${longDay(iso)}, no tasks due` : `${longDay(iso)}, ${tasksDue(count)}`;

/** "47 tasks due in December 2026" */
export const monthSummary = (count: number, month: string): string =>
  `${tasksDue(count)} in ${monthLabel(month)}`;

/** What a chip says to a screen reader: number, title, client, status, due. */
export function chipName(task: {
  key: string;
  title: string;
  client: string | null;
  status: { name: string };
  dueIso: string;
  overdue: boolean;
}): string {
  return `${task.key} ${task.title}, ${task.client ?? "No client"}, ${task.status.name}${
    task.overdue ? ", overdue" : ""
  }, due ${shortDay(task.dueIso)}.`;
}

/** "Weeks start Monday. Today is Fri 11 Dec 2026 (Asia/Kolkata)." */
export function todayNote(todayIso: string): string {
  const day = dayOf(todayIso);
  return `Weeks start Monday. Today is ${WEEKDAYS[(day.getUTCDay() + 6) % 7].slice(0, 3)} ${shortDay(todayIso)} ${day.getUTCFullYear()} (${WORKSPACE_TZ}).`;
}

/** The line under the grid about matching tasks with no due date. */
export function noDueText(count: number, filtered: boolean): string {
  const which = filtered ? " matching these filters" : "";
  if (count === 0) {
    return filtered
      ? "Every task matching these filters has a due date and is on the calendar (in some month)."
      : "Every task has a due date and is on the calendar (in some month).";
  }
  return count === 1
    ? `1 task${which} has no due date and cannot appear on the calendar.`
    : `${formatCount(count)} tasks${which} have no due date and cannot appear on the calendar.`;
}

/** What an empty month says: a title, and a hint only when filters are set. */
export function emptyMonthText(
  month: string,
  filtered: boolean,
): { title: string; hint: string | null } {
  return filtered
    ? {
        title: `No tasks due in ${monthLabel(month)} match these filters`,
        hint: "Try another month or remove a filter.",
      }
    : { title: `No tasks are due in ${monthLabel(month)}.`, hint: null };
}

/** The day a phone's list opens on: today if it is in the month, else the first day with tasks. */
export function firstSelected(
  grid: MonthGrid,
  todayIso: string,
  counts: Readonly<Record<string, number>>,
): string {
  const days = grid.weeks.flat().filter((day) => day.inMonth);
  if (days.some((day) => day.iso === todayIso)) return todayIso;
  return (days.find((day) => (counts[day.iso] ?? 0) > 0) ?? days[0]).iso;
}

/**
 * The Calendar's address for another month, every filter kept. The current
 * month (`current`, from `currentMonth`) is the default and is left out.
 */
export function monthHref(
  path: string,
  query: TaskQuery,
  month: string,
  current: string,
): string {
  return taskQueryHref(path, {
    ...calendarQuery(query),
    month: month === current ? null : month,
  });
}

/**
 * The List view of the same filters for one day: what "Open these N in the
 * list" opens. "Overdue" also means open (not Completed or Parked), which a
 * one-day range does not say, so it becomes the open filter.
 */
export function dayListQuery(query: TaskQuery, iso: string): TaskQuery {
  return {
    ...query,
    view: "list",
    month: null,
    group: null,
    page: 1,
    due: null,
    dueFrom: iso,
    dueTo: iso,
    open: query.open || query.due === "overdue",
    savedView: null,
  };
}

/** Grid navigation: where a key moves focus from `iso`, or null. */
export function moveDay(iso: string, key: string): string | null {
  const day = dayOf(iso);
  const weekday = (day.getUTCDay() + 6) % 7;
  switch (key) {
    case "ArrowLeft":
      return isoDay(addDays(day, -1));
    case "ArrowRight":
      return isoDay(addDays(day, 1));
    case "ArrowUp":
      return isoDay(addDays(day, -7));
    case "ArrowDown":
      return isoDay(addDays(day, 7));
    case "Home":
      return isoDay(addDays(day, -weekday));
    case "End":
      return isoDay(addDays(day, 6 - weekday));
    default:
      return null;
  }
}

/** The same day of the month in another month, or its last day if shorter. */
export function sameDayIn(iso: string, month: string): string {
  const wanted = Number(iso.slice(8, 10));
  const last = addDays(dayOf(`${addMonths(month, 1)}-01`), -1).getUTCDate();
  return `${month}-${String(Math.min(wanted, last)).padStart(2, "0")}`;
}
