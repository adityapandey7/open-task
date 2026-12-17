// The rules of the overdue escalation (E07 S62), without the database. Pure.
//
// A task is overdue when it is open and due before the workspace's today (as in
// My Work). The owner is alerted once, the first morning it is overdue; the
// manager once, when it has been overdue for N calendar days (weekends count).
// Each alert is keyed by the task and its due date, so a task given a new due
// date starts a new cycle and is never alerted twice for the same date.
import { daysBetween } from "./work-day";

/** Calendar days overdue before the manager is told. Not a setting in MVP. */
export const ESCALATION_DAYS = 2;

/** Whole days past the due date; 0 if not overdue or without a due date. */
export const daysOverdue = (due: Date | null, today: Date): number =>
  due ? Math.max(0, daysBetween(due, today)) : 0;

export interface OverdueTask {
  dueDate: Date | null;
  /** The status category; Done and Parked are not live work. */
  category: string;
}

/** Open and past its due day. */
export const isOverdueTask = (task: OverdueTask, today: Date): boolean =>
  task.category !== "DONE" &&
  task.category !== "PARKED" &&
  daysOverdue(task.dueDate, today) >= 1;

export interface DueStages {
  /** The owner is to be told (first day overdue or later). */
  owner: boolean;
  /** The manager is to be told (N days overdue or more). */
  manager: boolean;
}

/**
 * Which alerts the task has reached today. Each is sent once however many days
 * pass, because its key does not change until the task is re-dated; a task
 * that is not overdue has reached none.
 */
export function stagesDue(task: OverdueTask, today: Date): DueStages {
  if (!isOverdueTask(task, today)) return { owner: false, manager: false };
  return {
    owner: true,
    manager: daysOverdue(task.dueDate, today) >= ESCALATION_DAYS,
  };
}

/** The day the manager is told if the task stays overdue and open. */
export const managerDay = (due: Date): Date =>
  new Date(due.getTime() + ESCALATION_DAYS * 86_400_000);
