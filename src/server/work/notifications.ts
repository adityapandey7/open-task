// The in-app inbox (E07 S58): the signed-in person's own notifications, for the
// bell and the /notifications page. They are for the viewer alone, so like My
// Work there is no policy action: every function reads only the actor's own rows,
// and a client user has none. What a row says about its task is checked again
// every time it is built; a task the viewer can no longer see shows no title,
// key, client or person. No Next.js imports.
import { weekdayDay } from "../../lib/dates";
import { ESCALATION_DAYS } from "../../lib/escalation";
import { taskKey } from "../../lib/task";
import { daysBetween, localToday } from "../../lib/work-day";
import {
  alertTail,
  COUNT_CEILING,
  dueOfKey,
  isAlert,
  noticeKind,
  NOTIFICATIONS_PAGE_SIZE,
  PANEL_SIZE,
  quoteOf,
  whenInList,
  whenInPanel,
  type NoticeKind,
} from "../../lib/notification-view";
import { pageOf } from "../../lib/task-list";
import {
  forWorkspace,
  NotFoundError,
  type NotificationLine,
  type ScopedData,
} from "../data";
import { can } from "../policy/permissions";
import type { Db, WorkActor } from "./actor";

/** What a row says, for a task the viewer may still see. */
export interface NoticeDetail {
  kind: NoticeKind;
  /** "Priya Sharma", or "Meera Kapoor (Acme Retail)" for a client user. Null for an overdue alert. */
  who: string | null;
  /** An overdue alert's words after the title ("is overdue"); null for any other row. */
  tail: string | null;
  /** An overdue alert's due date, "Thu 10 Dec". */
  wasDue: string | null;
  key: string;
  title: string;
  /** Null for a Guest, who is not shown client names. */
  client: string | null;
  /** The start of the comment, for a mention. */
  quote: string | null;
}

export interface NotificationItem {
  id: string;
  unread: boolean;
  /** When it happened, in the page's wording and the panel's. */
  inList: string;
  inPanel: string;
  /** Null: the viewer may no longer see the task, so nothing about it is here. */
  detail: NoticeDetail | null;
}

/** Notifications are staff only: the portal has no inbox. */
const mayHave = (actor: WorkActor) => actor.role !== "CLIENT";

const named = (person: { name: string | null; email: string }) =>
  person.name?.trim() || person.email;

/** The viewer's facts about each task, as the role table needs them. */
async function seeing(actor: WorkActor, data: Pick<ScopedData, "clients">) {
  const managed = new Set(
    actor.role === "MANAGER"
      ? (await data.clients.listManagedBy(actor.membershipId)).map(
          (client) => client.id,
        )
      : [],
  );
  return (line: NotificationLine) => {
    const facts = {
      inAssignedClient: line.task.clientId !== null && managed.has(line.task.clientId),
      isTaskOwner: line.task.ownerId === actor.membershipId,
      isWatcher: line.task.watcherIds.includes(actor.membershipId),
    };
    if (!can(actor, "task.view", facts)) return false;
    // A mention in an Internal comment the viewer may not read is no more theirs
    // to see than the comment.
    return !(
      line.comment?.visibility === "INTERNAL" &&
      !can(actor, "comment.viewInternal", facts)
    );
  };
}

function toItem(
  actor: WorkActor,
  line: NotificationLine,
  mayStillSee: boolean,
  now: Date,
): NotificationItem {
  const base = {
    id: line.id,
    unread: line.readAt === null,
    inList: whenInList(line.createdAt, now),
    inPanel: whenInPanel(line.createdAt, now),
  };
  if (!mayStillSee) return { ...base, detail: null };
  const kind = noticeKind(line.event, line.decision);
  const alert = isAlert(kind) ? kind : null;
  const due = alert ? dueOfKey(line.dedupeKey) : null;
  return {
    ...base,
    detail: {
      kind,
      who: alert
        ? null
        : line.actor
          ? `${named(line.actor)}${line.actor.company ? ` (${line.actor.company})` : ""}`
          : "Open Task",
      tail: alert
        ? alertTail(
            alert,
            due ? daysBetween(due, localToday(line.createdAt)) : ESCALATION_DAYS,
            line.task.ownerName,
          )
        : null,
      wasDue: due ? weekdayDay(due) : null,
      key: taskKey(line.task.number),
      title: line.task.title,
      client: actor.role === "GUEST" ? null : line.task.clientName,
      quote: kind === "mentioned" && line.comment ? quoteOf(line.comment.body) : null,
    },
  };
}

async function build(
  actor: WorkActor,
  data: ScopedData,
  lines: NotificationLine[],
  now: Date,
): Promise<NotificationItem[]> {
  const mayStillSee = await seeing(actor, data);
  return lines.map((line) => toItem(actor, line, mayStillSee(line), now));
}

/** The bell's badge: unread, counted up to one past the cap. Null for a client user. */
export async function getUnreadCount(
  actor: WorkActor,
  db?: Db,
): Promise<number | null> {
  if (!mayHave(actor)) return null;
  const { unread } = await forWorkspace(actor, db).notifications.counts(
    actor.membershipId,
    COUNT_CEILING,
  );
  return unread;
}

export interface NotificationPanel {
  unread: number;
  total: number;
  items: NotificationItem[];
}

/** The latest few, newest first. Null for a client user. */
export async function getPanel(
  actor: WorkActor,
  now: Date,
  db?: Db,
): Promise<NotificationPanel | null> {
  if (!mayHave(actor)) return null;
  const data = forWorkspace(actor, db);
  const [counts, lines] = await Promise.all([
    data.notifications.counts(actor.membershipId, COUNT_CEILING),
    data.notifications.list(actor.membershipId, { skip: 0, take: PANEL_SIZE }),
  ]);
  return { ...counts, items: await build(actor, data, lines, now) };
}

export interface NotificationPage {
  page: number;
  pages: number;
  total: number;
  unread: number;
  items: NotificationItem[];
}

/** One page of the full list, newest first. Null for a client user. */
export async function getNotificationPage(
  actor: WorkActor,
  asked: unknown,
  now: Date,
  db?: Db,
): Promise<NotificationPage | null> {
  if (!mayHave(actor)) return null;
  const data = forWorkspace(actor, db);
  const number =
    typeof asked === "string" && /^\d{1,7}$/.test(asked)
      ? Math.max(1, Number(asked))
      : 1;
  const counts = await data.notifications.counts(actor.membershipId, COUNT_CEILING);
  const { page, pages, skip } = pageOf(counts.total, number);
  const lines = await data.notifications.list(actor.membershipId, {
    skip,
    take: NOTIFICATIONS_PAGE_SIZE,
  });
  return { page, pages, ...counts, items: await build(actor, data, lines, now) };
}

/** Marks one of the viewer's own as read. False for one that is not theirs. */
export async function readNotification(
  actor: WorkActor,
  id: unknown,
  now: Date,
  db?: Db,
): Promise<boolean> {
  if (!mayHave(actor) || typeof id !== "string") return false;
  try {
    return await forWorkspace(actor, db).notifications.markRead(
      actor.membershipId,
      id,
      now,
    );
  } catch (error) {
    // An id that cannot name anything is no notification of theirs.
    if (error instanceof NotFoundError) return false;
    throw error;
  }
}

/** Marks every unread one of the viewer's own as read, not just those on a page. */
export async function readAllNotifications(
  actor: WorkActor,
  now: Date,
  db?: Db,
): Promise<number | null> {
  if (!mayHave(actor)) return null;
  return forWorkspace(actor, db).notifications.markAllRead(actor.membershipId, now);
}

export type OpenOutcome =
  /** Opened: marked read, and the viewer may still see the task. */
  | { status: "task"; key: string }
  /** Marked read, but the viewer may no longer see the task (or it is gone). */
  | { status: "no-access" };

/**
 * Opening a notification marks it read and checks again that the viewer may
 * still see its task. Null for a client user. Someone else's id, or none, gives
 * the same answer as lost access: it reveals nothing.
 */
export async function openNotification(
  actor: WorkActor,
  id: unknown,
  now: Date,
  db?: Db,
): Promise<OpenOutcome | null> {
  if (!mayHave(actor)) return null;
  if (typeof id !== "string") return { status: "no-access" };
  const data = forWorkspace(actor, db);
  let line: NotificationLine | null;
  try {
    line = await data.notifications.find(actor.membershipId, id);
  } catch (error) {
    if (error instanceof NotFoundError) return { status: "no-access" };
    throw error;
  }
  if (!line) return { status: "no-access" };
  await data.notifications.markRead(actor.membershipId, id, now);
  const mayStillSee = await seeing(actor, data);
  return mayStillSee(line)
    ? { status: "task", key: taskKey(line.task.number) }
    : { status: "no-access" };
}
