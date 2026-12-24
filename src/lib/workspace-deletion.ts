// Deleting a whole workspace (E11 S145, S146): the waiting time, the check of the
// typed name and the emails to the Admins. Pure.
import { BACKUP_KEPT_DAYS } from "./data-requests";
import { localTime, zoneName } from "./dates";
import { localToday, WORKSPACE_TZ } from "./work-day";

export const DELETE_WORKSPACE_JOB = "workspace.delete";
export const DELETION_MAIL_JOB = "workspace.deletion-mail";
export const DELETE_WORKSPACE_PATH = "/settings/delete-workspace";

export const DELETION_WAIT_DAYS = 14;
export const DAY_MS = 24 * 60 * 60 * 1000;

export const deletionDue = (now: Date) =>
  new Date(now.getTime() + DELETION_WAIT_DAYS * DAY_MS);

export const deletionJobPrefix = (workspaceId: string) => `workspace-delete:${workspaceId}:`;

/** One an hour, so that a deletion whose job gave up is taken up again. */
export const deletionJobKey = (workspaceId: string, now: Date) =>
  `${deletionJobPrefix(workspaceId)}${now.toISOString().slice(0, 13)}`;

export const deletionMailPrefix = (workspaceId: string) => `workspace-deletion-mail:${workspaceId}:`;

/**
 * The date that holds when the reminder goes out at `now`. If it is late, for
 * example because the server was off, the deletion waits for a day more.
 */
export const dueAfterReminder = (dueAt: Date, now: Date) =>
  localToday(dueAt) > localToday(now) ? dueAt : new Date(now.getTime() + DAY_MS);

/** How long is left, in days of the calendar, as a sentence. */
export function daysLeftText(dueAt: Date, now: Date): string {
  const days = Math.round((localToday(dueAt).getTime() - localToday(now).getTime()) / DAY_MS);
  if (days <= 0) return "Today.";
  return days === 1 ? "Tomorrow." : `In ${days} days.`;
}

/** Whether `typed` is the name of the workspace, capitals and spaces included. */
export const isWorkspaceName = (typed: unknown, name: string) => typed === name;

const longDay = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: WORKSPACE_TZ,
});
const at = (due: Date) => `${longDay.format(due)}, at about ${localTime(due)} ${zoneName(due)}`;

interface Mail {
  subject: string;
  body: string;
}

const mail = (subject: string, ...paragraphs: string[]): Mail => ({
  subject,
  body: paragraphs.join("\n\n"),
});

/** `by`: the name of the Admin who asked, or their address. */
export const plannedMail = (workspace: string, by: string, dueAt: Date, link: string) =>
  mail(
    `${workspace} will be deleted on ${longDay.format(dueAt)}`,
    `${by} asked to delete the workspace ${workspace} on Open Task. On ${at(dueAt)}, everything in it is deleted for everyone: tasks, files, clients and all accounts. That cannot be undone.`,
    "Until then everything works as before, and any Admin can cancel or export the data here:",
    link,
  );

export const reminderMail = (workspace: string, dueAt: Date, link: string) =>
  mail(
    `Tomorrow: ${workspace} will be deleted`,
    `The workspace ${workspace} is deleted tomorrow, ${at(dueAt)}, with everything in it. That cannot be undone.`,
    "This is the last reminder. To cancel, or to export the data first:",
    link,
  );

export const cancelledMail = (workspace: string, by: string) =>
  mail(
    `${workspace} will not be deleted`,
    `${by} cancelled the deletion of the workspace ${workspace}. Nothing was deleted, and everything works as before.`,
  );

export const deletedMail = (workspace: string, by: string, plannedAt: Date, now: Date) =>
  mail(
    `${workspace} was deleted`,
    `The workspace ${workspace} and everything in it were deleted on ${longDay.format(now)}, as ${by} asked on ${longDay.format(plannedAt)}. Your account was deleted too.`,
    `Backups still hold the old data. Each one is deleted after about ${BACKUP_KEPT_DAYS} days. You can use this email address to start a new workspace at any time.`,
  );
