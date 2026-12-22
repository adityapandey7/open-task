// The rules of notifications, without the database (E07 S124). Pure.
//
// One pipeline decides who is told (never the person who acted, never a Client,
// never someone deactivated, never someone who cannot see the task) and names
// each event's source with a key that is unique per recipient, so that the same
// event is stored once. The tick keys and the daily moments are here too.
import { localDayStart, localToday } from "./work-day";

export const NOTIFICATION_EVENTS = [
  "ASSIGNED",
  "MENTIONED",
  "APPROVAL_DECIDED",
  "OVERDUE_OWNER",
  "OVERDUE_MANAGER",
  /** A recurring rule skipped a day (E08 S65); about a rule, told to the Admins. */
  "RECURRENCE_SKIPPED",
  /** A template turned Advanced mode on (E09 S71); about the workspace, told to the Admins. */
  "TEMPLATE_MODE",
  /** An emailed "Done" waits for confirmation (E10 S86); told to the confirmers. */
  "REPORT_ARRIVED",
  /** A reported "Done" was confirmed or dismissed (E10 S86); told to the reporter. */
  "REPORT_DECIDED",
  /** The day's summary (S140); about the person's own day, counts only. */
  "DAILY_DIGEST",
] as const;
export type NotificationEventKind = (typeof NOTIFICATION_EVENTS)[number];

// ---- Recipients ----

export interface Candidate {
  id: string;
  role: string;
  deactivatedAt: Date | null;
  /** The role table says this person may view the task. */
  canSeeTask: boolean;
}

export type Suppression =
  | "own-action"
  | "client"
  | "deactivated"
  | "cannot-see-task";

/** Why this person is not told, or null if they are. First matching rule wins. */
export function suppression(
  actorId: string | null,
  candidate: Candidate,
): Suppression | null {
  if (actorId !== null && candidate.id === actorId) return "own-action";
  if (candidate.role === "CLIENT") return "client";
  if (candidate.deactivatedAt !== null) return "deactivated";
  if (!candidate.canSeeTask) return "cannot-see-task";
  return null;
}

export interface Chosen {
  /** Each person once, in the order given. */
  recipients: string[];
  skipped: { id: string; reason: Suppression }[];
}

/** Applies `suppression` to each distinct candidate. */
export function chooseRecipients(
  actorId: string | null,
  candidates: Candidate[],
): Chosen {
  const seen = new Set<string>();
  const chosen: Chosen = { recipients: [], skipped: [] };
  for (const candidate of candidates) {
    if (seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    const reason = suppression(actorId, candidate);
    if (reason) chosen.skipped.push({ id: candidate.id, reason });
    else chosen.recipients.push(candidate.id);
  }
  return chosen;
}

// ---- Once-only keys (unique per recipient in the database) ----

/** `version` is the task's version after the change that assigned it. */
export const assignKey = (taskId: string, assigneeId: string, version: number) =>
  `assign:${taskId}:${assigneeId}:${version}`;
export const mentionKey = (commentId: string, recipientId: string) =>
  `mention:${commentId}:${recipientId}`;
export const decisionKey = (approvalId: string) => `decision:${approvalId}`;
/** `dueDate` is the stored midnight-UTC day: a re-dated task is a new cycle. */
export const escalationKey = (
  stage: "owner" | "mgr",
  taskId: string,
  dueDate: Date,
) => `escalate:${stage}:${taskId}:${dueDate.toISOString().slice(0, 10)}`;

// ---- What each thing that happens tells, and to whom (S58) ----

/** The three things that tell someone something in the app. */
export type Occurrence =
  /** A task was given to `ownerId`; `version` is the task's after the change. */
  | { kind: "assigned"; taskId: string; ownerId: string; version: number }
  /** A comment named these people. */
  | { kind: "mentioned"; commentId: string; mentionIds: string[] }
  /** A client's request on a task was decided; the owner hears of it. */
  | { kind: "decided"; approvalId: string; ownerId: string };

export interface Told {
  event: NotificationEventKind;
  /** Everyone it is about; the pipeline then leaves out those who must not be told. */
  recipientIds: string[];
  keyFor: (recipientId: string) => string;
}

/** The event, its recipients and its once-only key. Nothing else notifies. */
export function told(occurrence: Occurrence): Told {
  switch (occurrence.kind) {
    case "assigned":
      return {
        event: "ASSIGNED",
        recipientIds: [occurrence.ownerId],
        keyFor: (id) => assignKey(occurrence.taskId, id, occurrence.version),
      };
    case "mentioned":
      return {
        event: "MENTIONED",
        recipientIds: [...new Set(occurrence.mentionIds)],
        keyFor: (id) => mentionKey(occurrence.commentId, id),
      };
    case "decided":
      return {
        event: "APPROVAL_DECIDED",
        recipientIds: [occurrence.ownerId],
        keyFor: () => decisionKey(occurrence.approvalId),
      };
  }
}

// ---- The tick ----

export const NOTIFY_TICK_JOB = "notify.tick";
export const NOTIFY_DIGEST_JOB = "notify.digest";
export const NOTIFY_ESCALATION_JOB = "notify.escalation";
/** Sends the email and WhatsApp message of one stored notification (S60). */
export const NOTIFY_DELIVER_JOB = "notify.deliver";

/** One delivery job per stored notification; the workspace first, so a run can be scoped to it. */
export const deliverJobKey = (workspaceId: string, notificationId: string) =>
  `${NOTIFY_DELIVER_JOB}:${workspaceId}:${notificationId}`;

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
/** The digest, and the day's escalation check, are due from 08:00 workspace time. */
export const DAILY_HOUR = 8;
/** Finished ticks are kept this long, then pruned by a later tick. */
export const TICK_KEEP_MS = 24 * HOUR_MS;

/** The start of the minute `now` falls in. */
export const minuteStart = (now: Date) =>
  new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);

/** At most one tick job per workspace and minute. */
export const tickKey = (workspaceId: string, minute: Date) =>
  `${NOTIFY_TICK_JOB}:${workspaceId}:${minuteStart(minute).toISOString()}`;

/** The minute after the one `now` is in: when the next tick is due. */
export const nextTickAt = (now: Date) =>
  new Date(minuteStart(now).getTime() + MINUTE_MS);

const dayText = (day: Date) => day.toISOString().slice(0, 10);

/** One digest job per person and workspace-local day. */
export const digestJobKey = (workspaceId: string, membershipId: string, day: Date) =>
  `${NOTIFY_DIGEST_JOB}:${workspaceId}:${membershipId}:${dayText(day)}`;

/** Sends the queued email and WhatsApp message of one person's digest (S61). */
export const NOTIFY_DIGEST_SEND_JOB = "notify.digest-send";

/**
 * The once-only record of a person's digest for a workspace-local day (S61): the
 * job that sends it. `day` is the stored midnight-UTC form, as for the other keys.
 */
export const digestKey = (membershipId: string, day: Date) =>
  `digest:${membershipId}:${dayText(day)}`;

/** One escalation check per workspace and workspace-local day. */
export const escalationJobKey = (workspaceId: string, day: Date) =>
  `${NOTIFY_ESCALATION_JOB}:${workspaceId}:${dayText(day)}`;

export interface DailyWork {
  /** The workspace-local day, as midnight UTC (the form due dates have). */
  day: Date;
  /** The instant it became due: 08:00 that day, workspace time. */
  runAt: Date;
}

/** The day's digest and escalation work, once it is 08:00 or later; else null. */
export function dailyWorkDue(now: Date): DailyWork | null {
  const day = localToday(now);
  const runAt = new Date(localDayStart(day, now).getTime() + DAILY_HOUR * HOUR_MS);
  return now >= runAt ? { day, runAt } : null;
}
