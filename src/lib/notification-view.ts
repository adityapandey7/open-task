// How an in-app notification is worded and counted (E07 S58). Pure: the server
// builds the rows from these rules and the bell and the list draw them.
import { weekdayDay } from "./dates";
import type { NotificationEventKind } from "./notification";
import { daysBetween, localToday, WORKSPACE_TZ } from "./work-day";

/** More than this many unread shows as "99+"; counting stops one past it. */
export const UNREAD_CAP = 99;
export const COUNT_CEILING = UNREAD_CAP + 1;
/** The bell panel's latest items. */
export const PANEL_SIZE = 5;
/** The /notifications page. */
export const NOTIFICATIONS_PAGE_SIZE = 25;
/** A mention shows the start of the comment, never a whole long one. */
export const QUOTE_MAX = 300;

/** What the row says happened. */
export type NoticeKind =
  | "assigned"
  | "mentioned"
  | "approved"
  | "changes"
  /** The owner's overdue alert (S62): no actor, the text starts with the task. */
  | "overdue"
  /** The manager's alert, N days later (S62). */
  | "escalated"
  /** An Admin's notice that a recurring task was skipped for its owner (E08 S66). */
  | "skipped"
  /** An Admin's notice that a template turned Advanced mode on (E09 S71). */
  | "template"
  /** A confirmer is told an emailed "Done" waits for them (E10 S86). */
  | "reportArrived"
  /** The reporter is told their report was confirmed (E10 S86). */
  | "reportConfirmed"
  /** The reporter is told their report was dismissed (E10 S86). */
  | "reportDismissed"
  /** The day's summary: counts only, about no task (S140). */
  | "summary";

/** The three notices about a reported "Done"; they word themselves (see `reportWords`). */
export const isReportNotice = (
  kind: NoticeKind,
): kind is "reportArrived" | "reportConfirmed" | "reportDismissed" =>
  kind === "reportArrived" || kind === "reportConfirmed" || kind === "reportDismissed";

/** The words around the key of a report notice: "Priya Nair" + before + "T-305" + after. */
export function reportWords(
  kind: "reportArrived" | "reportConfirmed" | "reportDismissed",
  via: "WhatsApp" | null = null,
): {
  before: string;
  after: string;
} {
  switch (kind) {
    case "reportArrived":
      return {
        before: "reported",
        after: `done by ${via ?? "email"}. Needs your confirmation.`,
      };
    case "reportConfirmed":
      return { before: "confirmed your report on", after: ". It is now Completed." };
    case "reportDismissed":
      return { before: "dismissed your report on", after: ". It is still open." };
  }
}

export function noticeKind(
  event: NotificationEventKind,
  decision: "APPROVED" | "CHANGES_REQUESTED" | null,
  report: "confirmed" | "dismissed" | null = null,
): NoticeKind {
  switch (event) {
    case "REPORT_ARRIVED":
      return "reportArrived";
    case "REPORT_DECIDED":
      return report === "confirmed" ? "reportConfirmed" : "reportDismissed";
    case "RECURRENCE_SKIPPED":
      return "skipped";
    case "TEMPLATE_MODE":
      return "template";
    case "DAILY_DIGEST":
      return "summary";
    case "ASSIGNED":
      return "assigned";
    case "MENTIONED":
      return "mentioned";
    case "APPROVAL_DECIDED":
      return decision === "CHANGES_REQUESTED" ? "changes" : "approved";
    case "OVERDUE_MANAGER":
      return "escalated";
    default:
      return "overdue";
  }
}

/** The kinds that name a person doing something to the task. */
export type ActorKind = Exclude<
  NoticeKind,
  | "overdue"
  | "escalated"
  | "skipped"
  | "template"
  | "reportArrived"
  | "reportConfirmed"
  | "reportDismissed"
  | "summary"
>;
export const isAlert = (kind: NoticeKind): kind is "overdue" | "escalated" =>
  kind === "overdue" || kind === "escalated";

/** The words between the person and the task: "Priya assigned you T-245 ...". */
export const VERBS: Record<ActorKind, string> = {
  assigned: "assigned you",
  mentioned: "mentioned you on",
  approved: "approved",
  changes: "asked for changes on",
};

/** What a screen reader hears first, once the row says it is unread or not. */
export const KIND_LABELS: Record<NoticeKind, string> = {
  assigned: "Assigned to you.",
  mentioned: "Mention.",
  approved: "Approval decision.",
  changes: "Approval decision.",
  overdue: "Overdue.",
  escalated: "Still overdue.",
  skipped: "Recurring task skipped.",
  template: "Workspace mode.",
  reportArrived: "Reported done.",
  reportConfirmed: "Report confirmed.",
  reportDismissed: "Report dismissed.",
  // The row's own words begin with "Your daily summary".
  summary: "",
};

/** The day a skipped-recurrence notice is about: its once-only key ends with it. */
export function skippedDayOfKey(dedupeKey: string): Date | null {
  const day = /^recurrence-skip:[^:]+:(\d{4}-\d{2}-\d{2})$/.exec(dedupeKey)?.[1];
  if (!day) return null;
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * What a skipped-day notice says (S66 mockup 18a): the heading, and the line
 * under it. The owner is named as they are now.
 */
export function skippedWords(
  title: string,
  ownerName: string,
  ownerDeactivated: boolean,
  dayText: string | null,
): { heading: string; text: string } {
  const reason = ownerDeactivated
    ? `the owner ${ownerName} is deactivated`
    : `the owner ${ownerName} could not be given the task`;
  return {
    heading: `Recurring task skipped: ${title}`,
    text: `No task was created${dayText ? ` on ${dayText}` : ""} because ${reason}. We try again tomorrow. Choose a new owner to fix it.`,
  };
}

/**
 * What an overdue alert says after the task's key and title (S62 mockup):
 * "is overdue", or "is still overdue after 2 days. Owner: Neha Iyer". The owner
 * is null when nobody (active) is assigned.
 */
export function alertTail(
  kind: "overdue" | "escalated",
  days: number,
  ownerName: string | null,
): string {
  if (kind === "overdue") return "is overdue";
  const after = `is still overdue after ${days} ${days === 1 ? "day" : "days"}.`;
  return ownerName ? `${after} Owner: ${ownerName}` : `${after} Nobody is assigned`;
}

/** The due date an overdue alert is about: its once-only key ends with it. */
export function dueOfKey(dedupeKey: string): Date | null {
  const day = /^escalate:(?:owner|mgr):[^:]+:(\d{4}-\d{2}-\d{2})$/.exec(dedupeKey)?.[1];
  if (!day) return null;
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

export const LOCKED_TEXT = "You no longer have access to this task.";

/** The text of the badge: "99+" past 99, nothing for none. */
export const badgeText = (unread: number | null): string | null =>
  unread === null || unread <= 0
    ? null
    : unread > UNREAD_CAP
      ? `${UNREAD_CAP}+`
      : String(unread);

/** The bell button's name: the badge is a decoration, this carries the count. */
export function bellName(unread: number | null): string {
  if (unread === null || unread <= 0) return "Notifications";
  return unread > UNREAD_CAP
    ? `Notifications, more than ${UNREAD_CAP} unread`
    : `Notifications, ${unread} unread`;
}

/** "3 unread", "More than 99 unread", or the caught-up line. */
export function panelSub(unread: number, total: number): string {
  if (total === 0) return "Nothing yet";
  if (unread === 0) return "You are all caught up";
  return unread > UNREAD_CAP
    ? `More than ${UNREAD_CAP} unread`
    : `${unread} unread`;
}

const plural = (count: number) => (count === 1 ? "notification" : "notifications");

/** The status line above the list. */
export function pageSummary(
  unread: number,
  total: number,
  page: number,
): { strong: string; rest: string } {
  if (unread > UNREAD_CAP) {
    return {
      strong: `More than ${UNREAD_CAP} unread`,
      rest: page === 1 ? ". Showing the newest 25." : `. Showing page ${page}.`,
    };
  }
  return {
    strong: `${unread} unread`,
    rest: ` of ${total} ${plural(total)}${unread === 0 ? ". You are all caught up." : ""}`,
  };
}

/** "26 to 50 of 63 notifications. Page 2 of 3." */
export function pagerText(page: number, pages: number, total: number, shown: number) {
  const first = (page - 1) * NOTIFICATIONS_PAGE_SIZE + 1;
  return `${first} to ${first + shown - 1} of ${total} ${plural(total)}. Page ${page} of ${pages}.`;
}

/** The comment's start, with its line breaks flattened. */
export function quoteOf(body: string): string {
  const flat = body.replace(/\s+/g, " ").trim();
  return flat.length > QUOTE_MAX ? `${flat.slice(0, QUOTE_MAX).trimEnd()}...` : flat;
}

// ---- Time, in the workspace's own zone ----

const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: WORKSPACE_TZ,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const dayMonth = new Intl.DateTimeFormat("en-GB", {
  timeZone: WORKSPACE_TZ,
  day: "numeric",
  month: "short",
});
const year = new Intl.DateTimeFormat("en-GB", {
  timeZone: WORKSPACE_TZ,
  year: "numeric",
});

/** Whole workspace-local days between the day of `at` and the day of `now`. */
const daysAgo = (at: Date, now: Date) =>
  daysBetween(localToday(at), localToday(now));

const dateText = (at: Date, now: Date) =>
  `${dayMonth.format(at)}${year.format(at) === year.format(now) ? "" : ` ${year.format(at)}`}`;

/**
 * The line under a daily summary (S61 mockup, state 6): "Sat 12 Dec · counts as
 * at 08:00", for My Work, which it opens, shows the numbers of now.
 */
export const summaryLine = (day: Date, madeAt: Date) =>
  `${weekdayDay(day)} · counts as at ${clock.format(madeAt)}`;

/** The list: "Today, 10:52", "Yesterday, 17:05", "10 Dec, 15:32". */
export function whenInList(at: Date, now: Date): string {
  const ago = daysAgo(at, now);
  const time = clock.format(at);
  if (ago <= 0) return `Today, ${time}`;
  if (ago === 1) return `Yesterday, ${time}`;
  return `${dateText(at, now)}, ${time}`;
}

/** The panel: "13 minutes ago", "3 hours ago", "Yesterday", "10 Dec". */
export function whenInPanel(at: Date, now: Date): string {
  const minutes = Math.floor((now.getTime() - at.getTime()) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
  const ago = daysAgo(at, now);
  if (ago <= 0) {
    const hours = Math.floor(minutes / 60);
    return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  }
  if (ago === 1) return "Yesterday";
  return dateText(at, now);
}
