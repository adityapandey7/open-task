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

export const addDays = (date: Date, days: number) =>
  new Date(date.getTime() + days * DAY_MS);

/** Whole days from `from` to `to`, both midnight UTC. */
export const daysBetween = (from: Date, to: Date) =>
  Math.round((to.getTime() - from.getTime()) / DAY_MS);
