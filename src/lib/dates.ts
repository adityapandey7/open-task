import { WORKSPACE_TZ } from "./work-day";

// The formatters below use UTC: a workspace has no time zone of its own yet.
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

/** "2 Dec" */
export const day = (date: Date) =>
  `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;

const WEEKDAYS = "Sun Mon Tue Wed Thu Fri Sat".split(" ");

/** "Wed 2 Dec" */
export const weekdayDay = (date: Date) =>
  `${WEEKDAYS[date.getUTCDay()]} ${day(date)}`;

/** "2 Dec 2026" */
export const fullDay = (date: Date) => `${day(date)} ${date.getUTCFullYear()}`;

const two = (value: number) => String(value).padStart(2, "0");

/** "10 Dec 2026, 09:12 UTC" */
export const moment = (date: Date) =>
  `${fullDay(date)}, ${two(date.getUTCHours())}:${two(date.getUTCMinutes())} UTC`;

// ---- Recurring run times in a time zone (S45) ----

/** Wall-clock time in the zone, "HH:MM"; weekday 0 is Sunday. */
export type RunRule =
  | { every: "day"; time: string }
  | { every: "week"; weekday: number; time: string };

interface Wall {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function wallClock(instant: Date, zone: string): Wall & { second: number } {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(zone, formatter);
  }
  const found = Object.fromEntries(
    formatter.formatToParts(instant).map(({ type, value }) => [type, Number(value)]),
  );
  return {
    year: found.year,
    month: found.month,
    day: found.day,
    hour: found.hour,
    minute: found.minute,
    second: found.second,
  };
}

/** Milliseconds the zone is ahead of UTC at that instant. */
function offsetAt(instant: Date, zone: string): number {
  const w = wallClock(instant, zone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/**
 * The instant at which the zone's wall clock reads `wall`. In a gap (clocks
 * go forward) the time does not exist and the run moves later by the length
 * of the gap (02:30 becomes 03:30); in an overlap (clocks go back) it is the
 * first of the two.
 */
function zonedInstant(wall: Wall, zone: string): Date {
  const naive = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  const guesses = [
    naive - offsetAt(new Date(naive), zone),
    naive - offsetAt(new Date(naive - 86_400_000), zone),
    naive - offsetAt(new Date(naive + 86_400_000), zone),
  ];
  const exact = guesses
    .filter((guess) => {
      const w = wallClock(new Date(guess), zone);
      return (
        w.year === wall.year &&
        w.month === wall.month &&
        w.day === wall.day &&
        w.hour === wall.hour &&
        w.minute === wall.minute
      );
    })
    .sort((a, b) => a - b);
  if (exact.length > 0) return new Date(exact[0]);
  // A gap: the wall time does not exist; the largest guess is the later reading.
  return new Date(Math.max(...guesses));
}

function parseTime(time: string): { hour: number; minute: number } {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!match) throw new Error(`Invalid time "${time}"; use HH:MM.`);
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

/**
 * The first instant strictly after `from` at which the clock in `zone` reads
 * the rule's time (on the rule's weekday, for a weekly rule). Pure.
 */
export function nextRunAt(
  zone: string = WORKSPACE_TZ,
  rule: RunRule,
  from: Date,
): Date {
  const { hour, minute } = parseTime(rule.time);
  if (
    rule.every === "week" &&
    !(Number.isInteger(rule.weekday) && rule.weekday >= 0 && rule.weekday <= 6)
  ) {
    throw new Error("A weekly rule needs a weekday from 0 (Sunday) to 6.");
  }
  if (Number.isNaN(+from)) throw new Error("Invalid start date.");
  const start = wallClock(from, zone);
  // Calendar arithmetic on UTC midnights, so it is unaffected by the zone's DST.
  const startDay = Date.UTC(start.year, start.month - 1, start.day);
  for (let ahead = 0; ahead <= 8; ahead += 1) {
    const date = new Date(startDay + ahead * 86_400_000);
    if (rule.every === "week" && date.getUTCDay() !== rule.weekday) continue;
    const candidate = zonedInstant(
      {
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        day: date.getUTCDate(),
        hour,
        minute,
      },
      zone,
    );
    if (candidate > from) return candidate;
  }
  throw new Error("No run time found.");
}
