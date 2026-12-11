// "Today" for a workspace: its local calendar day, not the server's. One
// constant until workspaces get a time zone of their own (S106). Pure.

export const WORKSPACE_TZ = "Asia/Kolkata";

const DAY_MS = 86_400_000;
/** Upcoming reaches this many days past today. */
export const UPCOMING_DAYS = 7;

const parts = new Intl.DateTimeFormat("en-US", {
  timeZone: WORKSPACE_TZ,
  year: "numeric",
  month: "numeric",
  day: "numeric",
});

/**
 * The workspace-local calendar day of `now`, as midnight UTC: the same form
 * in which due dates are stored.
 */
export function localToday(now: Date): Date {
  const found = Object.fromEntries(
    parts.formatToParts(now).map(({ type, value }) => [type, Number(value)]),
  );
  return new Date(Date.UTC(found.year, found.month - 1, found.day));
}

/** The Monday (midnight UTC form) of the workspace-local week of `now`. */
export function localWeekStart(now: Date): Date {
  const today = localToday(now);
  const sinceMonday = (today.getUTCDay() + 6) % 7;
  return new Date(today.getTime() - sinceMonday * DAY_MS);
}

/**
 * The real instant at which a workspace-local calendar day (given in the
 * stored midnight UTC form) begins. The zone has no daylight saving, so the
 * offset read at `now` holds for the day.
 */
export function localDayStart(day: Date, now: Date): Date {
  const found = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: WORKSPACE_TZ,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    })
      .formatToParts(now)
      .map(({ type, value }) => [type, Number(value)]),
  );
  const wall = Date.UTC(
    found.year,
    found.month - 1,
    found.day,
    found.hour,
    found.minute,
    found.second,
  );
  const offset = wall - Math.floor(now.getTime() / 1000) * 1000;
  return new Date(day.getTime() - offset);
}

export const addDays =(date: Date, days: number) =>
  new Date(date.getTime() + days * DAY_MS);

/** Whole days from `from` to `to`, both midnight UTC. */
export const daysBetween = (from: Date, to: Date) =>
  Math.round((to.getTime() - from.getTime()) / DAY_MS);
