// How recurring rules are worded and put on a form (E08 S66): the schedule in
// words, the marker on a task, the "Next 5 dates" preview, the history lines and
// the form's state turned into what the server checks. Pure: no I/O.
import { weekdayDay } from "./dates";
import {
  INTERVAL_MAX,
  INTERVAL_MIN,
  isClamped,
  nextDates,
  type RecurrenceFreq,
  type Schedule,
} from "./recurrence";
import { addDays } from "./work-day";

const WEEKDAYS_LONG = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
export const WEEKDAYS_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** 1 = Monday ... 7 = Sunday. */
export const isoWeekday = (day: Date) => ((day.getUTCDay() + 6) % 7) + 1;

const list = (items: string[]) =>
  items.length <= 1
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

const plural = (n: number, one: string, many: string) =>
  n === 1 ? one : many;

/** "Mon 21 Dec 2026" */
export const fullWeekdayDay = (day: Date) =>
  `${weekdayDay(day)} ${day.getUTCFullYear()}`;

/** What the schedule is, as a sentence start: "Every week on Monday". */
export function scheduleWords(
  schedule: Pick<Schedule, "freq" | "interval" | "weekdays" | "dayOfMonth" | "startDate">,
): string {
  const { freq, interval } = schedule;
  switch (freq) {
    case "DAILY":
      return interval === 1 ? "Every day" : `Every ${interval} days`;
    case "WEEKLY": {
      const days =
        schedule.weekdays.length > 0
          ? [...schedule.weekdays].sort((a, b) => a - b)
          : [isoWeekday(schedule.startDate)];
      const names = days.map((d) => WEEKDAYS_LONG[d - 1]);
      if (interval === 1) return `Every week on ${list(names)}`;
      // "Every 2 weeks" says it all when the one day is the start date's own.
      return days.length === 1 && days[0] === isoWeekday(schedule.startDate)
        ? `Every ${interval} weeks`
        : `Every ${interval} weeks on ${list(names)}`;
    }
    case "MONTHLY": {
      const on = schedule.dayOfMonth ?? schedule.startDate.getUTCDate();
      return interval === 1
        ? `Every month on day ${on}`
        : `Every ${interval} months on day ${on}`;
    }
  }
}

/** "Repeats weekly", "Repeats every 2 weeks"; "Repeated weekly, stopped" once stopped. */
export function markerWords(rule: {
  freq: RecurrenceFreq;
  interval: number;
  stopped: boolean;
}): string {
  const every =
    rule.interval === 1
      ? { DAILY: "daily", WEEKLY: "weekly", MONTHLY: "monthly" }[rule.freq]
      : `every ${rule.interval} ${{ DAILY: "days", WEEKLY: "weeks", MONTHLY: "months" }[rule.freq]}`;
  return rule.stopped ? `Repeated ${every}, stopped` : `Repeats ${every}`;
}

/** "3 days after it is created". */
export function dueWords(offsetDays: number): string {
  if (offsetDays === 0) return "On the day it is created";
  return `${offsetDays} ${plural(offsetDays, "day", "days")} after it is created`;
}

/** The rule's "R-7" (its place in the workspace's rules, oldest first). */
export const ruleNumber = (place: number) => `R-${place}`;

// ---- The "Next 5 dates" preview ----

export interface PreviewRow {
  /** "Mon 21 Dec 2026" */
  date: string;
  /** "due Thu 24 Dec" */
  due: string;
  /** The 29th to 31st in a shorter month: the last day is used. */
  clamped: boolean;
  iso: string;
}

export const PREVIEW_COUNT = 5;

/** The next dates from `from` (the start date if later), with their due dates. */
export function previewRows(
  schedule: Schedule,
  dueOffsetDays: number,
  from: Date,
  count = PREVIEW_COUNT,
): PreviewRow[] {
  return nextDates(schedule, count, from).map((day) => ({
    date: fullWeekdayDay(day),
    due: `due ${weekdayDay(addDays(day, dueOffsetDays))}`,
    clamped: isClamped(schedule, day),
    iso: day.toISOString().slice(0, 10),
  }));
}

/** "Every week on Monday, from Mon 21 Dec 2026, no end date." */
export function previewSummary(schedule: Schedule): string {
  const end = schedule.endDate ? `until ${fullWeekdayDay(schedule.endDate)}` : "no end date";
  return `${scheduleWords(schedule)}, from ${fullWeekdayDay(schedule.startDate)}, ${end}.`;
}

/** The warning under a monthly day of 29 to 31 (mockup 4); null for any other day. */
export function monthEndHint(day: number): { lead: string; rest: string } | null {
  if (day === 31) {
    return {
      lead: "The 31st is not in every month.",
      rest: "In shorter months the task is created on the last day of that month instead: 28 Feb (29 in a leap year), 30 Apr, 30 Jun, 30 Sep and 30 Nov. Months with a 31st keep the 31st.",
    };
  }
  if (day === 30) {
    return {
      lead: "The 30th is not in February.",
      rest: "In February the task is created on the last day of the month instead: 28 Feb (29 in a leap year). Every other month keeps the 30th.",
    };
  }
  if (day === 29) {
    return {
      lead: "The 29th is not in February of most years.",
      rest: "In those years the task is created on 28 Feb instead. Every other month keeps the 29th.",
    };
  }
  return null;
}

// ---- The history on a rule's page ----

export interface RunLike {
  kind: "CREATED" | "CAUGHT_UP" | "SKIPPED";
  retry: boolean;
  runDay: Date;
  occurrenceDate: Date | null;
  ownerName: string | null;
  skippedCount: number;
  skippedDates: Date[];
}

/** The parts of a history line: text, and the task key to link. */
export type Line = (string | { task: string })[];

/**
 * One history line in the mockup's words (states 9 and 18). `key` is the made
 * task's T-n, `ownerGone` whether the owner (as the line saw them) could not be
 * given the task.
 */
export function runLine(run: RunLike, key: string | null): Line {
  const owner = run.ownerName ?? "the owner";
  if (run.kind === "SKIPPED") {
    return run.retry
      ? [`Tried again: ${owner} still can't be given the task. Nothing created.`]
      : [`Skipped: ${owner} can't be given the task. Admins were told.`];
  }
  const made: Line = key
    ? ["Created ", { task: key }, ` for ${owner}.`]
    : [`Created a task for ${owner}.`];
  if (run.kind === "CREATED") return made;
  const missed = run.skippedDates;
  const missedText =
    missed.length > 0
      ? ` ${list(missed.map((day) => weekdayDay(day)))} ${plural(run.skippedCount, "was", "were")} not created.`
      : "";
  return [
    `Caught up after a gap: ${run.skippedCount} earlier ${plural(run.skippedCount, "day was", "days were")} missed. Only the latest task was created: `,
    ...(key ? [{ task: key } as const] : []),
    `.${missedText}`,
  ];
}

// ---- The form ----

export type RepeatKind = "daily" | "weekly" | "monthly" | "custom";
export type CustomUnit = "days" | "weeks" | "months";
export type PriorityValue = "LOW" | "MEDIUM" | "HIGH" | "URGENT";

export interface RuleFormState {
  title: string;
  clientId: string;
  ownerId: string;
  priority: PriorityValue;
  /** Days after creation, as typed. */
  dueOffset: string;
  checklist: string[];
  kind: RepeatKind;
  /** Weekly: 1 = Monday ... 7 = Sunday. */
  weekdays: number[];
  /** Monthly: as typed. */
  dayOfMonth: string;
  /** Custom: "every N" as typed, and the unit. */
  every: string;
  unit: CustomUnit;
  /** YYYY-MM-DD, or "" */
  startDate: string;
  endDate: string;
  /** Carried from the task or rule; not on the form. */
  projectId: string;
  description: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export function dayOf(text: string): Date | null {
  if (!DAY.test(text)) return null;
  const date = new Date(`${text}T00:00:00Z`);
  return Number.isNaN(+date) || date.toISOString().slice(0, 10) !== text ? null : date;
}

const whole = (text: string) => (/^\s*\d+\s*$/.test(text) ? Number(text) : NaN);

/**
 * What the fields say as a schedule, or null when the schedule part cannot be
 * worked out yet (the preview then reads "Fix the highlighted fields").
 * `weekdaysKept` are a stored rule's own weekdays, used for "every N weeks"
 * while its start date is locked.
 */
export function scheduleOfState(
  state: RuleFormState,
  weekdaysKept?: number[],
): Schedule | null {
  const startDate = dayOf(state.startDate);
  if (!startDate) return null;
  let endDate: Date | null = null;
  if (state.endDate !== "") {
    endDate = dayOf(state.endDate);
    if (!endDate || endDate <= startDate) return null;
  }
  const base = { startDate, endDate };
  switch (state.kind) {
    case "daily":
      return { ...base, freq: "DAILY", interval: 1, weekdays: [], dayOfMonth: null };
    case "weekly":
      return state.weekdays.length === 0
        ? null
        : { ...base, freq: "WEEKLY", interval: 1, weekdays: [...state.weekdays].sort((a, b) => a - b), dayOfMonth: null };
    case "monthly": {
      const on = state.dayOfMonth.trim() === "" ? startDate.getUTCDate() : whole(state.dayOfMonth);
      return Number.isInteger(on) && on >= 1 && on <= 31
        ? { ...base, freq: "MONTHLY", interval: 1, weekdays: [], dayOfMonth: on }
        : null;
    }
    case "custom": {
      const every = whole(state.every);
      if (!Number.isInteger(every) || every < INTERVAL_MIN || every > INTERVAL_MAX) return null;
      if (state.unit === "days") {
        return { ...base, freq: "DAILY", interval: every, weekdays: [], dayOfMonth: null };
      }
      if (state.unit === "weeks") {
        return {
          ...base,
          freq: "WEEKLY",
          interval: every,
          weekdays: weekdaysKept?.length ? weekdaysKept : [isoWeekday(startDate)],
          dayOfMonth: null,
        };
      }
      return { ...base, freq: "MONTHLY", interval: every, weekdays: [], dayOfMonth: startDate.getUTCDate() };
    }
  }
}

/** What the server's `createRule` and `editRule` take. */
export function stateToInput(state: RuleFormState, weekdaysKept?: number[]) {
  const startDate = dayOf(state.startDate);
  const common = {
    title: state.title,
    description: state.description,
    clientId: state.clientId,
    projectId: state.projectId,
    ownerId: state.ownerId,
    priority: state.priority,
    dueOffsetDays: state.dueOffset.trim() === "" ? 0 : whole(state.dueOffset),
    checklist: state.checklist.filter((text) => text.trim() !== ""),
    startDate: state.startDate,
    endDate: state.endDate,
  };
  switch (state.kind) {
    case "daily":
      return { ...common, freq: "DAILY", interval: 1, weekdays: [], dayOfMonth: "" };
    case "weekly":
      return { ...common, freq: "WEEKLY", interval: 1, weekdays: state.weekdays, dayOfMonth: "" };
    case "monthly":
      return { ...common, freq: "MONTHLY", interval: 1, weekdays: [], dayOfMonth: state.dayOfMonth };
    case "custom": {
      const interval = state.every.trim() === "" ? "" : whole(state.every);
      if (state.unit === "days") {
        return { ...common, freq: "DAILY", interval, weekdays: [], dayOfMonth: "" };
      }
      if (state.unit === "weeks") {
        return {
          ...common,
          freq: "WEEKLY",
          interval,
          weekdays: weekdaysKept?.length ? weekdaysKept : startDate ? [isoWeekday(startDate)] : [],
          dayOfMonth: "",
        };
      }
      return { ...common, freq: "MONTHLY", interval, weekdays: [], dayOfMonth: "" };
    }
  }
}

/** A stored rule (or a task's template) as the form's fields. */
export function stateFromRule(rule: {
  title: string;
  description: string;
  clientId: string;
  projectId: string | null;
  ownerId: string;
  priority: PriorityValue;
  freq: RecurrenceFreq;
  interval: number;
  weekdays: number[];
  dayOfMonth: number | null;
  startDate: Date;
  endDate: Date | null;
  dueOffsetDays: number;
  checklist: string[];
}): RuleFormState {
  const plain = rule.interval === 1;
  const kind: RepeatKind = !plain
    ? "custom"
    : rule.freq === "DAILY"
      ? "daily"
      : rule.freq === "WEEKLY"
        ? "weekly"
        : "monthly";
  return {
    title: rule.title,
    clientId: rule.clientId,
    ownerId: rule.ownerId,
    priority: rule.priority,
    dueOffset: String(rule.dueOffsetDays),
    checklist: [...rule.checklist],
    kind,
    weekdays: rule.weekdays.length > 0 ? [...rule.weekdays] : [isoWeekday(rule.startDate)],
    dayOfMonth: String(rule.dayOfMonth ?? rule.startDate.getUTCDate()),
    every: String(rule.interval),
    unit: { DAILY: "days", WEEKLY: "weeks", MONTHLY: "months" }[rule.freq] as CustomUnit,
    startDate: rule.startDate.toISOString().slice(0, 10),
    endDate: rule.endDate ? rule.endDate.toISOString().slice(0, 10) : "",
    projectId: rule.projectId ?? "",
    description: rule.description,
  };
}

/** Which fields differ from the stored rule, for the "Changed" tags. */
export type ChangedField = "title" | "ownerId" | "priority" | "dueOffset" | "checklist" | "schedule" | "endDate";

export function changedFields(now: RuleFormState, was: RuleFormState): Set<ChangedField> {
  const found = new Set<ChangedField>();
  if (now.title.trim() !== was.title.trim()) found.add("title");
  if (now.ownerId !== was.ownerId) found.add("ownerId");
  if (now.priority !== was.priority) found.add("priority");
  if (now.dueOffset.trim() !== was.dueOffset.trim()) found.add("dueOffset");
  if (JSON.stringify(now.checklist.filter((t) => t.trim())) !== JSON.stringify(was.checklist.filter((t) => t.trim()))) {
    found.add("checklist");
  }
  const key = (s: RuleFormState) =>
    s.kind === "daily"
      ? "daily"
      : s.kind === "weekly"
        ? `weekly:${[...s.weekdays].sort().join(",")}`
        : s.kind === "monthly"
          ? `monthly:${s.dayOfMonth.trim()}`
          : `custom:${s.every.trim()}:${s.unit}`;
  if (key(now) !== key(was)) found.add("schedule");
  if (now.endDate !== was.endDate) found.add("endDate");
  return found;
}

/** The messages under the form's error summary, as the mockup words the summary. */
export function summaryWords(message: string): string {
  switch (message) {
    case "Enter a title for the new tasks.":
      return "Title is required";
    case "Choose who owns the new tasks.":
      return "Choose an owner";
    case "Start date can't be before today.":
      return "Start date can't be in the past";
    case "The end date must be after the start date.":
      return "End date must be after the start date";
    default:
      return message;
  }
}
