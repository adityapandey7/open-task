// The WhatsApp due-date reminder (E10 S87 mockup) and the rules for who gets one.
// Pure. One reminder is about ONE task, so a reply (S88) is never ambiguous. The
// message names the task and its ID, the client and the due day, says how to
// reply, and carries a sign-in link. It never carries comment text, file names or
// other people's names.
import { firstName, oneLine } from "./approval-message";
import { weekdayDay } from "./dates";
import { shorten, WHATSAPP_TITLE_MAX } from "./instant-message";

export const NOTIFY_REMINDER_JOB = "notify.reminder";
/** Delivers one person's reminders of one morning, in task-number order. */
export const NOTIFY_REMINDER_SEND_JOB = "notify.reminder-send";

/** At most this many reminders a person a morning; the rest are in My Work and the digest. */
export const REMINDERS_PER_MORNING = 5;

const dayText = (day: Date) => day.toISOString().slice(0, 10);

/** One reminder job per workspace and workspace-local day. */
export const reminderJobKey = (workspaceId: string, day: Date) =>
  `${NOTIFY_REMINDER_JOB}:${workspaceId}:${dayText(day)}`;

/** The once-only record of a person's reminders for a morning: the job that sends them. */
export const reminderSendKey = (membershipId: string, day: Date) =>
  `reminder:${membershipId}:${dayText(day)}`;

/** The facts of one task, as the eligibility rules read them. */
export interface ReminderCandidate {
  id: string;
  number: number;
  /** Midnight UTC; null for a task with no due date. */
  dueDate: Date | null;
  ownerId: string | null;
  /** The status is in the Done category. */
  closed: boolean;
  /** The status is Parked (not due, not open work). */
  parked: boolean;
  /** "Reported done" is up and waiting for a confirmer (E10 S86). */
  reportedDone: boolean;
}

export type ReminderStage = "today" | "tomorrow";

export interface ReminderPick {
  task: ReminderCandidate;
  stage: ReminderStage;
}

/**
 * Whether one task is reminded to its owner this morning, and at which stage.
 * Open tasks the person owns, with a due date that is today, or tomorrow when
 * they chose the morning before. Done, parked and reported-done tasks are not.
 */
export function stageOf(
  task: ReminderCandidate,
  today: Date,
  eve: boolean,
): ReminderStage | null {
  if (task.dueDate === null || task.closed || task.parked || task.reportedDone) return null;
  const days = Math.round((task.dueDate.getTime() - today.getTime()) / 86_400_000);
  if (days === 0) return "today";
  if (days === 1 && eve) return "tomorrow";
  return null;
}

/**
 * What one person is reminded about this morning: the eligible tasks they own,
 * those due today first, each group in task-number order, at most five.
 */
export function remindersFor(
  ownerId: string,
  tasks: readonly ReminderCandidate[],
  today: Date,
  eve: boolean,
): ReminderPick[] {
  const picks: ReminderPick[] = [];
  for (const task of tasks) {
    if (task.ownerId !== ownerId) continue;
    const stage = stageOf(task, today, eve);
    if (stage) picks.push({ task, stage });
  }
  picks.sort(
    (a, b) =>
      (a.stage === b.stage ? 0 : a.stage === "today" ? -1 : 1) || a.task.number - b.task.number,
  );
  return picks.slice(0, REMINDERS_PER_MORNING);
}

export interface ReminderFacts {
  recipientName: string | null;
  /** "T-318" */
  key: string;
  title: string;
  /** The client company; null for work with no client. */
  client: string | null;
  due: Date;
  stage: ReminderStage;
  taskUrl: string;
}

export interface ReminderMessage {
  template: "task_due_reminder";
  params: Record<string, string>;
}

/** The six values the template is filled with. */
export function reminderMessage(facts: ReminderFacts): ReminderMessage {
  return {
    template: "task_due_reminder",
    params: {
      name: firstName(facts.recipientName) ?? "there",
      key: facts.key,
      title: shorten(facts.title, WHATSAPP_TITLE_MAX),
      client: facts.client ? oneLine(facts.client) : "Internal",
      due: `${facts.stage}, ${weekdayDay(facts.due)}`,
      link: facts.taskUrl,
    },
  };
}
