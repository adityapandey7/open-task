// My Work (S25): the actor's own tasks that are due. No Next.js imports; the
// clock is passed in.
import { day, weekdayDay } from "../../lib/dates";
import { taskKey } from "../../lib/task";
import { sectionsFor, type WorkSectionId } from "../../lib/work-sections";
import {
  addDays,
  daysBetween,
  localToday,
  UPCOMING_DAYS,
} from "../../lib/work-day";
import {
  forWorkspace,
  type ScopedData,
  type TaskFilter,
  type TaskLine,
  type TaskRecord,
} from "../data";
import { logFailure } from "../log";
import { type Db, type WorkActor } from "./actor";
import { workspaceStatuses } from "./statuses";
import { couldDecideReview, toChoice, type StatusChoice } from "./task-status";
import { listFilter } from "./tasks";

/** Most rows one section holds; My Work has no paging. */
export const SECTION_LIMIT = 200;

export interface WorkRow {
  key: string;
  title: string;
  /** Null for a Guest, who is not shown client names here. */
  client: string | null;
  project: string | null;
  status: { name: string; category: TaskRecord["status"]["category"] };
  /** For the one-tap status change: what it is checked against. */
  statusId: string;
  version: number;
  hasDeliverable: boolean;
  /** Under review, and the actor (who owns it) could not decide the review. */
  waitingForReviewer: boolean;
  priority: TaskRecord["priority"];
  /** "Mon 7 Dec" */
  due: string;
  /** Whole days past due; 0 unless overdue. */
  overdueDays: number;
}

export interface WorkDay {
  /** "Thu 10 Dec" */
  label: string;
  rows: WorkRow[];
}

export interface MyWork {
  /** False for a Guest. */
  showClient: boolean;
  today: WorkRow[];
  /** Days that have tasks, soonest first. */
  upcoming: WorkDay[];
  /** The last day Upcoming reaches: "Wed 16 Dec". */
  horizon: string;
  /** Every status, for the menu on each row; empty if they could not be read. */
  choices: StatusChoice[];
}

/**
 * The statuses on offer in each row's menu. If they cannot be read, the rows
 * show the status as text rather than the whole page failing.
 */
async function statusChoices(
  data: Pick<ScopedData, "statuses">,
): Promise<StatusChoice[]> {
  try {
    return (await workspaceStatuses(data)).map(toChoice);
  } catch (error) {
    logFailure("status-choices-failed", error);
    return [];
  }
}

/**
 * The actor's own tasks due today or overdue, and due in the next 7 days, in
 * the workspace's calendar. Null for a role that has no task list. Buckets go
 * by status category, never by name: Completed and Parked tasks never appear.
 */
export async function getMyWork(
  actor: WorkActor,
  now: Date,
  db?: Db,
): Promise<MyWork | null> {
  const data = forWorkspace(actor, db);
  const base = await listFilter(actor, data);
  if (!base) return null;
  const today = localToday(now);
  const horizon = addDays(today, UPCOMING_DAYS);
  const mine: TaskFilter = {
    ...base,
    ownerId: actor.membershipId,
    notCategories: ["DONE", "PARKED"],
  };
  const options = { latestFirst: false, skip: 0, take: SECTION_LIMIT };
  const [choices, due, coming] = await Promise.all([
    statusChoices(data),
    data.tasks.page({ ...mine, due: { to: today } }, options),
    data.tasks.page(
      { ...mine, due: { from: addDays(today, 1), to: horizon } },
      options,
    ),
  ]);

  const showClient = actor.role !== "GUEST";
  const row = (line: TaskLine): WorkRow => ({
    key: taskKey(line.number),
    title: line.title,
    client: showClient ? (line.client?.name ?? null) : null,
    project: showClient ? (line.project?.name ?? null) : null,
    status: { name: line.status.name, category: line.status.category },
    statusId: line.status.id,
    version: line.version,
    hasDeliverable: line.hasDeliverable,
    // These rows are all the actor's own tasks.
    waitingForReviewer:
      choices.some((one) => one.id === line.status.id && one.review) &&
      !couldDecideReview(actor, { isTaskOwner: true }),
    priority: line.priority,
    due: weekdayDay(line.dueDate!),
    overdueDays: Math.max(0, daysBetween(line.dueDate!, today)),
  });

  const days: WorkDay[] = [];
  for (const line of coming) {
    const label = weekdayDay(line.dueDate!);
    const group = days.at(-1);
    if (group?.label === label) group.rows.push(row(line));
    else days.push({ label, rows: [row(line)] });
  }
  return {
    showClient,
    today: due.map(row),
    upcoming: days,
    horizon: weekdayDay(horizon),
    choices,
  };
}

/** One line of Waiting on others, To review or Assigned by me. */
export interface SectionRow {
  key: string;
  title: string;
  /** Null for a Guest, who is not shown client names here. */
  client: string | null;
  project: string | null;
  status: { name: string; category: TaskRecord["status"]["category"] };
  /** Who owns it; shown where it is not the viewer. */
  owner: string;
  /** "4 Dec", or null without a due date. */
  due: string | null;
  overdue: boolean;
}

export interface WorkSection {
  showClient: boolean;
  rows: SectionRow[];
}

/**
 * One section below Today and Upcoming, each loaded on its own. Null when the
 * role has no such section. Sections go by status category and status role,
 * never by name; what the actor may see is what the task list shows them.
 *
 * - waiting: their own tasks in a Waiting category.
 * - review: tasks in the review status, in the clients they manage (every
 *   client for an Admin), never ones they own.
 * - assigned: open tasks they gave to someone else.
 */
export async function getWorkSection(
  actor: WorkActor,
  id: WorkSectionId,
  now: Date,
  db?: Db,
): Promise<WorkSection | null> {
  if (!sectionsFor(actor.role).includes(id)) return null;
  const data = forWorkspace(actor, db);
  const base = await listFilter(actor, data);
  if (!base) return null;
  const me = actor.membershipId;
  const filter: TaskFilter =
    id === "waiting"
      ? { ...base, ownerId: me, categories: ["WAITING"] }
      : id === "review"
        ? { ...base, statusRole: "REVIEW", notOwnerId: me }
        : {
            ...base,
            assignedById: me,
            notOwnerId: me,
            notCategories: ["DONE"],
          };
  const lines = await data.tasks.page(filter, {
    latestFirst: false,
    skip: 0,
    take: SECTION_LIMIT,
  });
  const today = localToday(now);
  const showClient = actor.role !== "GUEST";
  return {
    showClient,
    rows: lines.map((line) => ({
      key: taskKey(line.number),
      title: line.title,
      client: showClient ? (line.client?.name ?? null) : null,
      project: showClient ? (line.project?.name ?? null) : null,
      status: { name: line.status.name, category: line.status.category },
      owner: line.owner.name ?? line.owner.email,
      due: line.dueDate && day(line.dueDate),
      overdue: !!line.dueDate && daysBetween(line.dueDate, today) > 0,
    })),
  };
}
