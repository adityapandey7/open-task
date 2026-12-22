// Queues the instant email and WhatsApp message of a stored notification (E07
// S60). It runs inside the same transaction as the Notification row, so a
// rolled-back action queues nothing, and it only ever sees the rows that this
// call stored, so a repeat or a second runner queues nothing either. Nothing is
// delivered here: the `notify.deliver` job does that after the commit (see
// deliver.ts), where the person's access and consent are checked once more.
// No Next.js imports.
import {
  assignedMessage,
  decidedMessage,
  mentionedMessage,
  type DecisionOutcome,
  type InstantFacts,
  type InstantMessage,
} from "../../lib/instant-message";
import { deliverJobKey, NOTIFY_DELIVER_JOB } from "../../lib/notification";
import {
  managerOverdueMessage,
  ownerOverdueMessage,
  type NextAudience,
  type OverdueMessage,
} from "../../lib/overdue-message";
import type { ChannelChoices } from "../../lib/notification-prefs";
import {
  addReplyHint,
  NOTIFICATION_HEADER_NAME,
  notificationMessageId,
} from "../../lib/reply-token";
import { taskKey } from "../../lib/task";
import { appOrigin } from "../auth/config";
import type { Person, ScopedData } from "../data";
import { notificationDomain, replyAddressFor } from "../inbound/reply-address";

/** What each kind of instant message says beyond the task itself. */
export type InstantDetail =
  | { kind: "assigned" }
  | { kind: "mentioned"; comment: string }
  | {
      kind: "decided";
      outcome: DecisionOutcome;
      file: string;
      version: number;
      /** What the client wrote when asking for changes. */
      note: string | null;
    }
  /** The overdue alerts (S62): scheduled, so no actor; the facts are read by the escalation. */
  | {
      kind: "overdueOwner";
      statusName: string;
      today: Date;
      next: NextAudience | null;
    }
  | {
      kind: "overdueManager";
      statusName: string;
      today: Date;
      /** Null when nobody (active) is assigned. */
      ownerName: string | null;
      ownerAlertedOn: Date | null;
      toAdmin: boolean;
    };

/** The notifications that go to the task's owner, who may answer them by email. */
const REPLYABLE = new Set<InstantDetail["kind"]>(["assigned", "decided", "overdueOwner"]);

export type InstantData = Pick<
  ScopedData,
  "notifications" | "members" | "outbox" | "workspace"
>;

const named = (person: Person) => person.name?.trim() || person.email;

export interface QueueInstant {
  detail: InstantDetail;
  taskId: string;
  actorId: string | null;
  /** The rows this call stored, with the people's chosen channels. */
  stored: { id: string; recipientId: string }[];
  channels: Map<string, ChannelChoices>;
  people: Map<string, Person>;
  /** For a mention: the comment's visibility, so delivery checks it again. */
  internal: boolean;
  now: Date;
}

/**
 * Queues the outbox rows and the delivery job for each stored notification, per
 * the person's own choice. WhatsApp is queued only for someone who has a number
 * and an opt-in now; delivery asks again. Returns how many messages were queued.
 */
export async function queueInstant(
  data: InstantData,
  event: QueueInstant,
): Promise<{ emails: number; whatsapp: number }> {
  const counts = { emails: 0, whatsapp: 0 };
  if (event.stored.length === 0) return counts;
  const facts = await data.notifications.taskFacts(event.taskId);
  if (!facts) return counts;
  const contacts = new Map(
    (await data.members.contacts(event.stored.map((row) => row.recipientId))).map(
      (contact) => [contact.id, contact],
    ),
  );
  const workspaceId = (await data.workspace.get()).id;
  const actor = event.actorId ? event.people.get(event.actorId) : undefined;
  const key = taskKey(facts.number);
  const origin = appOrigin();
  const base = {
    key,
    title: facts.title,
    client: facts.clientName,
    taskUrl: new URL(`/tasks/${key}`, origin).toString(),
    settingsUrl: new URL("/profile#notifications", origin).toString(),
  };

  for (const row of event.stored) {
    const contact = contacts.get(row.recipientId);
    const choices = event.channels.get(row.recipientId);
    if (!contact || !choices) continue;
    const common: InstantFacts = { ...base, recipientName: contact.name };
    let message: InstantMessage | OverdueMessage;
    switch (event.detail.kind) {
      case "overdueOwner":
      case "overdueManager": {
        // An overdue alert is about a due date; a task that lost it has nothing to say.
        if (!facts.dueDate) continue;
        const overdue = {
          ...common,
          statusName: event.detail.statusName,
          due: facts.dueDate,
          today: event.detail.today,
        };
        message =
          event.detail.kind === "overdueOwner"
            ? ownerOverdueMessage(overdue, event.detail.next)
            : managerOverdueMessage({
                ...overdue,
                ownerName: event.detail.ownerName,
                ownerAlertedOn: event.detail.ownerAlertedOn,
                toAdmin: event.detail.toAdmin,
              });
        break;
      }
      case "assigned":
        message = assignedMessage({
          ...common,
          actorName: actor ? named(actor) : "A team member",
          due: facts.dueDate,
        });
        break;
      case "mentioned":
        message = mentionedMessage({
          ...common,
          actorName: actor ? named(actor) : "A team member",
          comment: event.detail.comment,
          commentedAt: event.now,
          due: facts.dueDate,
        });
        break;
      case "decided":
        message = decidedMessage({
          ...common,
          deciderName: actor ? named(actor) : "A team member",
          deciderIsClient: actor?.role === "CLIENT",
          outcome: event.detail.outcome,
          file: event.detail.file,
          version: event.detail.version,
          decidedAt: event.now,
          note: event.detail.note,
        });
        break;
    }

    const payload: Record<string, string> = {
      recipientId: row.recipientId,
      taskId: event.taskId,
    };
    if (event.internal) payload.internal = "1";
    if (choices.EMAIL) {
      // Every task notification is marked as ours and carries its own Message-ID,
      // recorded against the task so that a reply that quotes it finds the task. A
      // staff owner is also invited to reply: a signed Reply-To and a hint (E10 S85).
      const replyTo =
        REPLYABLE.has(event.detail.kind) && event.people.get(row.recipientId)?.role !== "CLIENT"
          ? replyAddressFor({ workspaceId, number: facts.number })
          : null;
      const messageId = notificationMessageId(facts.number, notificationDomain());
      payload.emailId = await data.outbox.email({
        to: contact.email,
        subject: message.email.subject,
        body: replyTo ? addReplyHint(message.email.body) : message.email.body,
        notification: {
          headers: {
            [NOTIFICATION_HEADER_NAME]: event.detail.kind,
            "Message-ID": `<${messageId}>`,
            ...(replyTo ? { "Reply-To": replyTo } : {}),
          },
          messageId,
          taskId: event.taskId,
        },
      });
      counts.emails += 1;
    }
    if (choices.WHATSAPP && contact.whatsapp) {
      payload.whatsappId = await data.outbox.whatsapp({
        userId: contact.userId,
        template: message.whatsapp.template,
        params: message.whatsapp.params,
      });
      counts.whatsapp += 1;
    }
    if (payload.emailId || payload.whatsappId) {
      await data.outbox.job({
        kind: NOTIFY_DELIVER_JOB,
        dedupeKey: deliverJobKey(workspaceId, row.id),
        runAt: event.now,
        payload,
      });
    }
  }
  return counts;
}
