// The client portal's Activity log (S39): wording of times, the cursor and the
// grouping by day. Pure: no I/O, shared by the server and the page.
import { weekdayDay } from "./dates";
import { offsetAt } from "./portal-home";
import { addDays, localToday, WORKSPACE_TZ } from "./work-day";

/** How many events a page holds. */
export const ACTIVITY_PAGE = 50;

/**
 * The only kinds of event a client is told about. A new kind needs a new line
 * here, in the server's whitelist and in the page's wording.
 */
export const ACTIVITY_KINDS = [
  "shared",
  "version",
  "status",
  "approved",
  "changes",
  "comment",
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

/**
 * Which of two events written at the same moment is newer: sharing a task, then
 * adding the version, then the decision, then the status that follows it.
 */
export const ACTIVITY_RANK: Record<ActivityKind, number> = {
  shared: 1,
  version: 2,
  approved: 3,
  changes: 3,
  status: 4,
  comment: 5,
};

/** One event as the client reads it. Names only; see ./portal-home for times. */
export interface PortalActivityEvent {
  /** Opaque; unique in the log. */
  id: string;
  kind: ActivityKind;
  /** "2026-12-09T16:12+05:30" */
  at: string;
  /** "2026-12-09": the day in the workspace's time zone. */
  day: string;
  /** "Wed 9 Dec" (with the year when it is not this year's). */
  dayLabel: string;
  dayNote: "Today" | "Yesterday" | null;
  /** "4:12 pm" */
  time: string;
  /** Who did it, when the log names anyone. Staff and colleagues by name only. */
  by: { name: string; you: boolean } | null;
  /** "T-12" */
  key: string;
  title: string;
  /** The version a "version", "approved" or "changes" event is about. */
  version: number | null;
  /** What a "status" event changed the status to, in the client's words. */
  status: string | null;
}

/** A position in the log: events strictly older than it follow. */
export interface ActivityCursor {
  ms: number;
  rank: number;
  id: string;
}

const CURSOR = /^(\d{1,15}):([1-5]):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export const formatCursor = ({ ms, rank, id }: ActivityCursor): string =>
  `${ms}:${rank}:${id}`;

/** The cursor in a string, or null for anything that is not one. */
export function parseCursor(raw: unknown): ActivityCursor | null {
  const match = typeof raw === "string" ? CURSOR.exec(raw) : null;
  return match
    ? { ms: Number(match[1]), rank: Number(match[2]), id: match[3] }
    : null;
}

/** Newest first: by time, then by rank, then by id (any fixed order will do). */
export function newestFirst(a: ActivityCursor, b: ActivityCursor): number {
  return b.ms - a.ms || b.rank - a.rank || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
}

/** Whether `a` comes after `cursor` in the log (is older than it). */
export const isOlder = (a: ActivityCursor, cursor: ActivityCursor): boolean =>
  newestFirst(cursor, a) < 0;

const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: WORKSPACE_TZ,
  hourCycle: "h23",
  hour: "numeric",
  minute: "numeric",
});

const two = (value: number) => String(value).padStart(2, "0");

/** The offset of the workspace's zone at `at`, as "+05:30". */
function offsetLabel(at: Date): string {
  const minutes = Math.round(offsetAt(at, WORKSPACE_TZ) / 60_000);
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  return `${sign}${two(Math.floor(abs / 60))}:${two(abs % 60)}`;
}

/** The time fields of an event, in the workspace's time zone. */
export function whenOf(at: Date, now: Date) {
  const found = Object.fromEntries(
    clock.formatToParts(at).map(({ type, value }) => [type, Number(value)]),
  );
  const hour = found.hour % 24;
  const localDay = localToday(at);
  const today = localToday(now);
  const day = localDay.toISOString().slice(0, 10);
  const dayLabel =
    weekdayDay(localDay) +
    (localDay.getUTCFullYear() === today.getUTCFullYear()
      ? ""
      : ` ${localDay.getUTCFullYear()}`);
  return {
    at: `${day}T${two(hour)}:${two(found.minute)}${offsetLabel(at)}`,
    day,
    dayLabel,
    dayNote:
      localDay.getTime() === today.getTime()
        ? ("Today" as const)
        : localDay.getTime() === addDays(today, -1).getTime()
          ? ("Yesterday" as const)
          : null,
    time: `${hour % 12 || 12}:${two(found.minute)} ${hour < 12 ? "am" : "pm"}`,
  };
}

export interface DayGroup {
  day: string;
  label: string;
  note: "Today" | "Yesterday" | null;
  events: PortalActivityEvent[];
}

/** Consecutive events of one day under one heading, in the order given. */
export function groupByDay(events: readonly PortalActivityEvent[]): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const event of events) {
    const last = groups[groups.length - 1];
    if (last && last.day === event.day) last.events.push(event);
    else {
      groups.push({
        day: event.day,
        label: event.dayLabel,
        note: event.dayNote,
        events: [event],
      });
    }
  }
  return groups;
}

/** "T-12 Homepage design" as one link text. */
export const taskLabel = (event: Pick<PortalActivityEvent, "key" | "title">) =>
  `${event.key} ${event.title}`;

/** Said of someone the log names: the viewer is "You". */
export const whoLabel = (by: NonNullable<PortalActivityEvent["by"]>) =>
  by.you ? "You" : by.name;
