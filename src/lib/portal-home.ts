// What the client portal Home counts (S38). Pure: no I/O, shared by the server
// and the page.
import { countLabel } from "./portal-approvals";
import { fullDay, weekdayDay } from "./dates";
import { localToday, WORKSPACE_TZ } from "./work-day";

/** How many requests and shared tasks the two lists show. */
export const HOME_LIST = 5;

/** A count as shown on a card: "99+" beyond 99. */
export const cardCount = countLabel;

/** True when the card shows "99+" and a screen reader must hear more. */
export const isCapped = (count: number): boolean => count > 99;

const zoned = (timeZone: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  });

/** How far `timeZone` is ahead of UTC at the instant `at`, in milliseconds. */
export function offsetAt(at: Date, timeZone: string): number {
  const found = Object.fromEntries(
    zoned(timeZone)
      .formatToParts(at)
      .map(({ type, value }) => [type, Number(value)]),
  );
  const asUtc = Date.UTC(
    found.year,
    found.month - 1,
    found.day,
    found.hour,
    found.minute,
    found.second,
  );
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/**
 * The instant at which the calendar month containing `now` began in the
 * workspace's time zone (midnight on the 1st there), not in UTC.
 */
export function monthStart(now: Date, timeZone = WORKSPACE_TZ): Date {
  const local = zoned(timeZone)
    .formatToParts(now)
    .reduce<Record<string, number>>(
      (all, { type, value }) => ({ ...all, [type]: Number(value) }),
      {},
    );
  const wall = Date.UTC(local.year, local.month - 1, 1);
  // The offset in force at that wall-clock time, not at `now`.
  const guess = new Date(wall - offsetAt(new Date(wall), timeZone));
  return new Date(wall - offsetAt(guess, timeZone));
}

/** "1 Dec 2026": the first day of the month `now` falls in, there. */
export const monthStartLabel = (now: Date): string => {
  const today = localToday(now);
  return fullDay(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)));
};

/** "Tue 8 Dec": the workspace-local day of an instant. */
export const localDay = (at: Date): string => weekdayDay(localToday(at));

/** The part of a task Home counts by. */
export interface Countable {
  category: string;
  awaiting: boolean;
  statusChangedAt: Date;
}

export interface HomeCounts {
  inProgress: number;
  awaiting: number;
  completed: number;
}

/**
 * Open shared work that does not wait for the client and is neither Completed
 * nor Parked; Completed ones whose status last changed this month (workspace
 * time zone). `awaiting` is the number of requests waiting, counted by the
 * caller from the requests themselves.
 */
export function homeCounts(
  tasks: readonly Countable[],
  awaiting: number,
  now: Date,
): HomeCounts {
  const since = monthStart(now).getTime();
  const until = monthStart(
    new Date(monthStart(now).getTime() + 32 * 86_400_000),
  ).getTime();
  let inProgress = 0;
  let completed = 0;
  for (const task of tasks) {
    if (task.category === "DONE") {
      const at = task.statusChangedAt.getTime();
      if (at >= since && at < until) completed += 1;
    } else if (task.category !== "PARKED" && !task.awaiting) {
      inProgress += 1;
    }
  }
  return { inProgress, awaiting, completed };
}
