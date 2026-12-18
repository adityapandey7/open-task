// The date maths and the rules of recurring tasks (E08 S65). Pure.
//
// Days are workspace-local (Asia/Kolkata) calendar days held as midnight UTC,
// like form due dates. Weeks are anchored on the Monday of the start date's
// week, so "every 2 weeks" never drifts. A monthly rule counts its months from
// the start date's month and always works from the chosen day of the month, so
// the 31st gives Feb 28, then Mar 31 (never Mar 28). "Custom" is not a type of
// its own: it is `interval` above 1 (every N days, weeks or months), or a
// weekly rule with chosen weekdays.
import { CHECKLIST_MAX_ITEMS, CHECKLIST_TEXT_MAX } from "./checklist";
import { addDays, daysBetween } from "./work-day";

export const RECURRENCE_FREQS = ["DAILY", "WEEKLY", "MONTHLY"] as const;
export type RecurrenceFreq = (typeof RECURRENCE_FREQS)[number];

/** The job that creates the day's tasks of one workspace. */
export const RECURRENCE_JOB = "recurrence.generate";
export const recurrenceJobKey = (workspaceId: string, day: Date) =>
  `${RECURRENCE_JOB}:${workspaceId}:${day.toISOString().slice(0, 10)}`;
/** Once-only key of the Admin notice for a skipped day (per rule and day). */
export const skipNoticeKey = (ruleId: string, day: Date) =>
  `recurrence-skip:${ruleId}:${day.toISOString().slice(0, 10)}`;

export const MAX_RULES_PER_WORKSPACE = 100;
export const INTERVAL_MIN = 1;
export const INTERVAL_MAX = 99;
export const TITLE_MAX = 120;
export const DUE_OFFSET_MAX = 365;
/** Skipped dates a history line keeps. */
export const SKIPPED_DATES_KEPT = 10;
/** The longest span of days one run looks back over. */
export const LOOKBACK_DAYS = 3660;

/** What decides which days a rule falls on. */
export interface Schedule {
  freq: RecurrenceFreq;
  interval: number;
  /** 1 = Monday ... 7 = Sunday. Weekly only. */
  weekdays: number[];
  /** 1 to 31. Monthly only; null means the start date's day. */
  dayOfMonth: number | null;
  startDate: Date;
  endDate: Date | null;
}

const isoWeekday = (day: Date) => ((day.getUTCDay() + 6) % 7) + 1;
const monthIndex = (day: Date) => day.getUTCFullYear() * 12 + day.getUTCMonth();
const daysIn = (year: number, month: number) =>
  new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
const mondayOf = (day: Date) => addDays(day, -(isoWeekday(day) - 1));

/** The day a monthly rule falls on in the month with this index. */
function monthlyDay(schedule: Schedule, index: number): Date {
  const year = Math.floor(index / 12);
  const month = index % 12;
  const wanted = schedule.dayOfMonth ?? schedule.startDate.getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(wanted, daysIn(year, month))));
}

/** Whether a monthly date is the clamped last day (the 31st in a 30-day month). */
export function isClamped(schedule: Schedule, day: Date): boolean {
  if (schedule.freq !== "MONTHLY") return false;
  return (schedule.dayOfMonth ?? schedule.startDate.getUTCDate()) > day.getUTCDate();
}

const weekdaysOf = (schedule: Schedule) =>
  schedule.weekdays.length > 0
    ? schedule.weekdays
    : [isoWeekday(schedule.startDate)];

/** Whether the rule falls on this day (ignoring the end date). */
export function occursOn(schedule: Schedule, day: Date): boolean {
  if (day < schedule.startDate) return false;
  switch (schedule.freq) {
    case "DAILY":
      return daysBetween(schedule.startDate, day) % schedule.interval === 0;
    case "WEEKLY": {
      const weeks = daysBetween(mondayOf(schedule.startDate), mondayOf(day)) / 7;
      return (
        weeks % schedule.interval === 0 && weekdaysOf(schedule).includes(isoWeekday(day))
      );
    }
    case "MONTHLY": {
      const months = monthIndex(day) - monthIndex(schedule.startDate);
      return (
        months >= 0 &&
        months % schedule.interval === 0 &&
        monthlyDay(schedule, monthIndex(day)).getTime() === day.getTime()
      );
    }
  }
}

/** The first day on or after `from` the rule falls on, within its end date; else null. */
export function firstOnOrAfter(schedule: Schedule, from: Date): Date | null {
  const start = from < schedule.startDate ? schedule.startDate : from;
  let found: Date | null = null;
  switch (schedule.freq) {
    case "DAILY": {
      const since = daysBetween(schedule.startDate, start);
      const steps = Math.ceil(since / schedule.interval);
      found = addDays(schedule.startDate, steps * schedule.interval);
      break;
    }
    case "WEEKLY": {
      // At most one full cycle of weeks ahead.
      const last = 7 * schedule.interval;
      for (let i = 0; i <= last; i += 1) {
        const day = addDays(start, i);
        if (occursOn(schedule, day)) {
          found = day;
          break;
        }
      }
      break;
    }
    case "MONTHLY": {
      const base = monthIndex(schedule.startDate);
      let months = Math.max(0, monthIndex(start) - base);
      months = Math.ceil(months / schedule.interval) * schedule.interval;
      for (let guard = 0; guard < 4; guard += 1) {
        const day = monthlyDay(schedule, base + months);
        if (day >= start) {
          found = day;
          break;
        }
        months += schedule.interval;
      }
      break;
    }
  }
  if (!found) return null;
  return schedule.endDate && found > schedule.endDate ? null : found;
}

/** The first day strictly after `day`. */
export const nextAfter = (schedule: Schedule, day: Date) =>
  firstOnOrAfter(schedule, addDays(day, 1));

/** Every day the rule falls on from `from` to `to`, both included. */
export function occurrencesBetween(schedule: Schedule, from: Date, to: Date): Date[] {
  const days: Date[] = [];
  let next = firstOnOrAfter(schedule, from);
  while (next && next <= to && days.length < 5000) {
    days.push(next);
    next = nextAfter(schedule, next);
  }
  return days;
}

/** The next `count` days on or after `from` (the "Next 5 dates" preview). */
export function nextDates(schedule: Schedule, count: number, from: Date): Date[] {
  const days: Date[] = [];
  let next = firstOnOrAfter(schedule, from);
  while (next && days.length < count) {
    days.push(next);
    next = nextAfter(schedule, next);
  }
  return days;
}

/** The due date of the task made for an occurrence. */
export const dueFor = (occurrence: Date, offsetDays: number) =>
  addDays(occurrence, offsetDays);

// ---- Checking a rule's fields ----

export interface RuleInput {
  title: unknown;
  description?: unknown;
  clientId: unknown;
  projectId?: unknown;
  ownerId: unknown;
  priority?: unknown;
  freq: unknown;
  interval?: unknown;
  weekdays?: unknown;
  dayOfMonth?: unknown;
  startDate: unknown;
  endDate?: unknown;
  dueOffsetDays?: unknown;
  checklist?: unknown;
}

export interface RuleValues extends Schedule {
  title: string;
  description: string;
  clientId: string;
  projectId: string | null;
  ownerId: string;
  priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  dueOffsetDays: number;
  checklist: string[];
}

export type RuleErrors = Partial<Record<keyof RuleInput, string>>;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
function parseDay(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(+value) ? null : new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
  }
  if (typeof value !== "string" || !DAY.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(+date) || date.toISOString().slice(0, 10) !== value ? null : date;
}

const whole = (value: unknown, fallback: number) =>
  value === undefined || value === null || value === "" ? fallback : Number(value);

/**
 * Checks a rule's fields as S66's mockup (state 5) words them. `today` is the
 * workspace-local day: a start date before it is refused.
 */
export function checkRule(
  input: RuleInput,
  today: Date,
):
  | { status: "ok"; values: RuleValues }
  | { status: "invalid"; errors: RuleErrors } {
  const errors: RuleErrors = {};
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (title === "") errors.title = "Enter a title for the new tasks.";
  else if (title.length > TITLE_MAX) errors.title = "Title must be 120 characters or fewer.";
  if (typeof input.clientId !== "string" || input.clientId === "") errors.clientId = "Choose a client.";
  if (typeof input.ownerId !== "string" || input.ownerId === "") errors.ownerId = "Choose who owns the new tasks.";

  const freq = RECURRENCE_FREQS.find((f) => f === input.freq);
  if (!freq) errors.freq = "Choose how often it repeats.";
  const interval = whole(input.interval, 1);
  if (!Number.isInteger(interval) || interval < INTERVAL_MIN || interval > INTERVAL_MAX) {
    errors.interval = "Enter a number from 1 to 99.";
  }
  const startDate = parseDay(input.startDate);
  if (!startDate) errors.startDate = "Enter a start date.";
  else if (startDate < today) errors.startDate = "Start date can't be before today.";
  let endDate: Date | null = null;
  if (input.endDate !== undefined && input.endDate !== null && input.endDate !== "") {
    endDate = parseDay(input.endDate);
    if (!endDate) errors.endDate = "Enter a valid end date.";
    else if (startDate && endDate <= startDate) errors.endDate = "The end date must be after the start date.";
  }
  const weekdays = Array.isArray(input.weekdays) ? input.weekdays : [];
  if (
    !weekdays.every((d) => Number.isInteger(d) && d >= 1 && d <= 7) ||
    new Set(weekdays).size !== weekdays.length
  ) {
    errors.weekdays = "Pick weekdays from Monday to Sunday.";
  } else if (freq === "WEEKLY" && weekdays.length === 0) {
    errors.weekdays = "Pick at least one weekday.";
  }
  let dayOfMonth: number | null = null;
  if (freq === "MONTHLY") {
    dayOfMonth = whole(input.dayOfMonth, startDate ? startDate.getUTCDate() : 0);
    if (!Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 31) {
      errors.dayOfMonth = "Enter a day from 1 to 31.";
    }
  }
  const dueOffsetDays = whole(input.dueOffsetDays, 0);
  if (!Number.isInteger(dueOffsetDays) || dueOffsetDays < 0 || dueOffsetDays > DUE_OFFSET_MAX) {
    errors.dueOffsetDays = "Enter a number of days from 0 to 365.";
  }
  const priority = ["LOW", "MEDIUM", "HIGH", "URGENT"].find((p) => p === (input.priority ?? "MEDIUM"));
  if (!priority) errors.priority = "Choose a priority.";
  const items = Array.isArray(input.checklist) ? input.checklist : input.checklist === undefined ? [] : null;
  const checklist: string[] = [];
  if (items === null) errors.checklist = "The checklist is not valid.";
  else {
    for (const item of items) {
      const text = typeof item === "string" ? item.trim() : "";
      if (text === "" || text.length > CHECKLIST_TEXT_MAX) {
        errors.checklist = `Each item needs 1 to ${CHECKLIST_TEXT_MAX} characters.`;
      } else checklist.push(text);
    }
    if (checklist.length > CHECKLIST_MAX_ITEMS) {
      errors.checklist = `A checklist holds ${CHECKLIST_MAX_ITEMS} items at most.`;
    }
  }
  if (Object.keys(errors).length > 0 || !freq || !startDate || !priority) {
    return { status: "invalid", errors };
  }
  return {
    status: "ok",
    values: {
      title,
      description: typeof input.description === "string" ? input.description : "",
      clientId: input.clientId as string,
      projectId: typeof input.projectId === "string" && input.projectId !== "" ? input.projectId : null,
      ownerId: input.ownerId as string,
      priority: priority as RuleValues["priority"],
      freq,
      interval,
      weekdays: freq === "WEEKLY" ? [...(weekdays as number[])].sort((a, b) => a - b) : [],
      dayOfMonth,
      startDate,
      endDate,
      dueOffsetDays,
      checklist,
    },
  };
}
