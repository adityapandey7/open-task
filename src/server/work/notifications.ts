// The in-app inbox (E07 S58): the signed-in person's own notifications, for the
// bell and the /notifications page. They are for the viewer alone, so like My
// Work there is no policy action: every function reads only the actor's own rows,
// and a client user has none. What a row says about its task is checked again
// every time it is built; a task the viewer can no longer see shows no title,
// key, client or person. No Next.js imports.
import { weekdayDay } from "../../lib/dates";
import { countWords, MY_WORK_PATH, summaryOfKey } from "../../lib/digest";
import { ESCALATION_DAYS } from "../../lib/escalation";
import { reportKeyIsWhatsApp } from "../../lib/report-confirm";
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
  skippedDayOfKey,
  skippedWords,
  summaryLine,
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
import { offeredTemplates } from "../template-registry";
import type { TemplateDefinition } from "../../lib/templates";
import {
  NOTIFICATION_HEADING,
  notificationText,
  templateOfKey,
} from "../../lib/templates/setup";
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
  /** Where opening it goes: the task, or the rule page for a skipped-day notice. */
  href: string;
  /** A skipped-day notice's words (E08 S66); null for any other row. */
  skipped: { heading: string; text: string } | null;
  /** A template notice's words (E09 S71); null for any other row. */
  template: { heading: string; text: string } | null;
  /** A report that came by WhatsApp says so (E10 S88); absent for email. */
  via?: "WhatsApp";
  /** The day's summary (S140): its counts in words, and the line under them. */
  summary?: { counts: string; line: string };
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
    // A template notice is about the workspace: only an Admin may still see it.
    if (line.event === "TEMPLATE_MODE") return can(actor, "template.apply");
    // The day's summary names no task: it is always the reader's own (S140).
    if (line.event === "DAILY_DIGEST") return true;
    // A skipped recurring day is about a rule: whoever may manage it may see it.
    if (!line.task) {
      return (
        !!line.rule &&
        can(actor, "recurrence.manage", {
          inAssignedClient: managed.has(line.rule.clientId),
        })
      );
    }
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
  templates: readonly TemplateDefinition[],
): NotificationItem {
  const base = {
    id: line.id,
    unread: line.readAt === null,
    inList: whenInList(line.createdAt, now),
    inPanel: whenInPanel(line.createdAt, now),
  };
  if (!mayStillSee) return { ...base, detail: null };
  const kind = noticeKind(line.event, line.decision, line.report?.decision ?? null);
  if (line.event === "TEMPLATE_MODE") {
    // About the workspace: it names the template and where to look, no task.
    const id = templateOfKey(line.dedupeKey);
    const name = (id && templates.find((one) => one.id === id)?.name) || "template";
    return {
      ...base,
      detail: {
        kind,
        who: null,
        tail: null,
        wasDue: null,
        key: "",
        title: NOTIFICATION_HEADING,
        client: null,
        quote: null,
        href: "/settings/mode",
        skipped: null,
        template: {
          heading: NOTIFICATION_HEADING,
          text: notificationText(name),
        },
      },
    };
  }
  if (line.event === "DAILY_DIGEST") {
    const said = summaryOfKey(line.dedupeKey);
    if (!said) return { ...base, detail: null };
    return {
      ...base,
      detail: {
        kind,
        who: null,
        tail: null,
        wasDue: null,
        key: "",
        title: "Your daily summary",
        client: null,
        quote: null,
        href: MY_WORK_PATH,
        skipped: null,
        template: null,
        summary: {
          counts: countWords(said.counts),
          line: summaryLine(said.day, line.createdAt),
        },
      },
    };
  }
  if (!line.task) {
    if (!line.rule) return { ...base, detail: null };
    const day = skippedDayOfKey(line.dedupeKey);
    return {
      ...base,
      detail: {
        kind,
        who: null,
        tail: null,
        wasDue: null,
        key: "",
        title: line.rule.title,
        client: null,
        quote: null,
        href: `/recurring/${line.rule.id}`,
        skipped: skippedWords(
          line.rule.title,
          line.rule.ownerName,
          line.rule.ownerDeactivated,
          day ? weekdayDay(day) : null,
        ),
        template: null,
      },
    };
  }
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
      quote:
        kind === "mentioned" && line.comment
          ? quoteOf(line.comment.body)
          : // What the person who decided a report wrote, if anything (E10 S86).
            line.report?.note
            ? quoteOf(line.report.note)
            : null,
      href: `/tasks/${taskKey(line.task.number)}`,
      skipped: null,
      template: null,
      ...(kind === "reportArrived" && reportKeyIsWhatsApp(line.dedupeKey)
        ? { via: "WhatsApp" as const }
        : {}),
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
  const templates = lines.some((line) => line.event === "TEMPLATE_MODE")
    ? await offeredTemplates()
    : [];
  return lines.map((line) =>
    toItem(actor, line, mayStillSee(line), now, templates),
  );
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
  /** Opened: a skipped-day notice, which goes to its rule's page (E08 S66). */
  | { status: "rule"; id: string }
  /** Opened: a template notice, which goes to Workspace mode (E09 S71). */
  | { status: "mode" }
  /** Opened: the day's summary, which goes to My Work (S140). */
  | { status: "my-work" }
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
  if (!mayStillSee(line)) return { status: "no-access" };
  if (line.event === "TEMPLATE_MODE") return { status: "mode" };
  if (line.event === "DAILY_DIGEST") return { status: "my-work" };
  return line.task
    ? { status: "task", key: taskKey(line.task.number) }
    : line.rule
      ? { status: "rule", id: line.rule.id }
      : { status: "no-access" };
}
