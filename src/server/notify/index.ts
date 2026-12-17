// The one notification pipeline (E07 S124). Later stories call `notify` from
// inside the transaction of the action that caused the event (assign, mention,
// approval decision), so a rolled-back action notifies nobody, and send from the
// rows it stores. No Next.js imports.
//
// It stores one `Notification` per recipient and event. It leaves out the
// person who acted, Clients (they get no staff notifications), deactivated
// people and people who cannot see the task, and a repeat of the same event
// stores nothing new (unique per recipient and key, ON CONFLICT DO NOTHING), so
// two runners or a retried job cannot double up.
//
// Someone who turned the event's in-app choice off (S59) still gets a row, so
// that the other channels have the same once-only record, but it is stored with
// `inApp` false and never shows in their inbox.
//
// For the three instant events (S60) the caller also says what the message
// should tell (`instant`). The email and WhatsApp messages are then queued in
// the outbox here, in the same transaction, for the rows this call stored and
// per each person's own choice; a delivery job sends them after the commit.
import {
  chooseRecipients,
  type NotificationEventKind,
  type Suppression,
} from "../../lib/notification";
import type { ScopedData, Visibility } from "../data";
import { queueInstant, type InstantDetail } from "./instant";
import { resolveChannels } from "./preferences";
import { taskViewers } from "./visibility";

export { resolveEscalationTargets } from "./escalation-target";
export type { InstantDetail } from "./instant";
export { resolveChannels } from "./preferences";

export interface NotifyEvent {
  event: NotificationEventKind;
  taskId: string;
  /** Who caused it; null for a scheduled event. Never told about their own action. */
  actorId: string | null;
  /** Everyone the event is about; the pipeline decides who is really told. */
  recipientIds: string[];
  /** The once-only key of one recipient's notification (see src/lib/notification.ts). */
  keyFor: (recipientId: string) => string;
  /** The caller's clock. */
  now: Date;
  /**
   * For a mention: the comment's visibility. Someone who may see the task but
   * not an Internal comment on it is not told about that comment (S58).
   */
  commentVisibility?: Visibility;
  /**
   * What the instant email and WhatsApp message say (also the two overdue
   * alerts of S62). Without it only the notification row is stored.
   */
  instant?: InstantDetail;
}

export interface NotifyResult {
  /** Rows stored by this call; a repeat stores none. */
  stored: number;
  /** The people who were told (or already had been), in the order given. */
  recipients: string[];
  skipped: { id: string; reason: Suppression }[];
}

/** The data the pipeline reads and writes: pass the caller's transaction. */
export type NotifyData = Pick<
  ScopedData,
  | "notifications"
  | "notificationPreferences"
  | "members"
  | "watchers"
  | "clients"
  | "outbox"
  | "workspace"
>;

/**
 * Stores the notifications for one event. Call it inside the caller's
 * transaction, after the action's own writes, so that the visibility check
 * sees the task as it now is.
 */
export async function notify(
  data: NotifyData,
  event: NotifyEvent,
): Promise<NotifyResult> {
  const nobody: NotifyResult = { stored: 0, recipients: [], skipped: [] };
  const wanted = [...new Set(event.recipientIds)];
  if (wanted.length === 0) return nobody;
  const viewers = await taskViewers(data, event.taskId);
  if (!viewers) return nobody;

  const chosen = chooseRecipients(
    event.actorId,
    wanted.flatMap((id) => {
      const person = viewers.person(id);
      // Not in this workspace: nobody to tell, and nothing to say about them.
      if (!person) return [];
      return [
        {
          id,
          role: person.role,
          deactivatedAt: person.deactivatedAt,
          canSeeTask: viewers.canSee(id, event.commentVisibility),
        },
      ];
    }),
  );

  const channels = await resolveChannels(data, chosen.recipients, event.event);
  const stored = await data.notifications.insertMany(
    chosen.recipients.map((recipientId) => ({
      recipientId,
      inApp: channels.get(recipientId)!.IN_APP,
      event: event.event,
      taskId: event.taskId,
      actorId: event.actorId,
      dedupeKey: event.keyFor(recipientId),
    })),
    event.now,
  );
  if (event.instant && stored.length > 0) {
    await queueInstant(data, {
      detail: event.instant,
      taskId: event.taskId,
      actorId: event.actorId,
      stored,
      channels,
      people: new Map(viewers.people.map((person) => [person.id, person])),
      internal: event.commentVisibility === "INTERNAL",
      now: event.now,
    });
  }
  return {
    stored: stored.length,
    recipients: chosen.recipients,
    skipped: chosen.skipped,
  };
}
