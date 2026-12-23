// Takes one WhatsApp message through the checks (E10 S88). No Next.js imports.
// Nothing here logs a phone number, and none is stored: a message row keeps a
// hash of it.
//
// Who may speak: a number is registered when a staff member (not a Client, not
// deactivated) has it as their profile number with WhatsApp on AND has reviewed
// the consent text that says replies are read. Anyone else is an unknown number:
// the message is not read, nothing of it is kept but a hash, a time and a
// reason, and nobody is answered.
//
// Which task: the reminder the message quotes (we sent it, to that person), else
// a task ID in the text ("T-322 Done"). A task the person cannot see counts as
// not found. The words are read like an email reply (`applyReply`): "Done"
// raises Reported done (a person confirms it, S86), "Need N more days" from
// someone who may edit moves the date, anything else is an Internal comment.
//
// When no task is named, a registered number gets ONE "send the task ID" reply
// an hour, with the same words whatever the reason. It is the only message the
// system ever sends in answer. No success reply, no reply to no-rights or a
// finished task (those leave a History note for the owner and Admin).
//
// The row is written first under the unique dedupe key, so a second delivery of
// the same message does nothing at all.
import {
  dedupeKey,
  hashSender,
  ignoreReason,
  MS_HOUR,
  rateLimit,
  type InboundMessage,
} from "../../lib/inbound";
import type { PrismaClient } from "../../generated/prisma/client";
import { taskKey } from "../../lib/task";
import { mayReadReplies } from "../../lib/whatsapp-consent";
import {
  ASK_WINDOW_MS,
  extractTextTaskRef,
  PHOTO_REPLY_TEMPLATE,
  reminderSubject,
  WHATSAPP_REASONS,
} from "../../lib/whatsapp-reply";
import { forWorkspace } from "../data";
import { defaultDbClient } from "../db";
import { logFailure } from "../log";
import {
  askedSince,
  reminderByMessageId,
  sendWhatsApp,
  type WhatsAppDependencies,
} from "../whatsapp";
import type { WorkActor } from "../work/actor";
import { findVisibleTask } from "../work/tasks";
import type { IngestResult } from "./ingest";
import { applyReply } from "./reply";
import type { FileStorage } from "../storage";

/** One person who has this number on their profile. */
interface Candidate {
  userId: string;
  name: string | null;
  registered: boolean;
  actor: WorkActor | null;
}

/** Everyone who has this number, with whether their replies may be read. */
async function candidatesOf(phone: string, db: PrismaClient): Promise<Candidate[]> {
  const users = await db.user.findMany({
    where: { phone },
    select: {
      id: true,
      name: true,
      phone: true,
      whatsappOptInAt: true,
      whatsappOptOutAt: true,
      whatsappRepliesReviewedAt: true,
      membership: { select: { id: true, workspaceId: true, role: true, deactivatedAt: true } },
    },
    orderBy: { id: "asc" },
    take: 20,
  });
  return users.map((user) => {
    const membership = user.membership;
    const staff =
      !!membership && membership.role !== "CLIENT" && membership.deactivatedAt === null;
    return {
      userId: user.id,
      name: user.name,
      registered: staff && mayReadReplies(user),
      actor: membership
        ? { workspaceId: membership.workspaceId, membershipId: membership.id, role: membership.role }
        : null,
    };
  });
}

export async function ingestWhatsApp(
  message: InboundMessage,
  {
    db = defaultDbClient(),
    now = new Date(),
    storage,
    whatsapp,
    fetchFiles,
  }: {
    db?: PrismaClient;
    now?: Date;
    storage?: () => FileStorage;
    whatsapp?: WhatsAppDependencies;
    /**
     * For a provider that keeps the files until they are asked for (E11 S98). Called
     * only for a message that is read, so never for an unknown number or no task.
     */
    fetchFiles?: () => Promise<InboundMessage["attachments"]>;
  } = {},
): Promise<IngestResult> {
  if (message.channel !== "WHATSAPP") return { status: "ignored" };
  const senderHash = hashSender(message.from);
  const candidates = await candidatesOf(message.from, db);
  const registered = candidates.filter((one) => one.registered && one.actor);
  // A number nobody has: no workspace to say it to, so nothing at all is kept.
  const home = (registered[0] ?? candidates.find((one) => one.actor))?.actor;
  if (!home) return { status: "ignored" };

  // Which task, before anything is recorded: the row's reason depends on it.
  let resolved: {
    actor: WorkActor;
    userId: string;
    number: number;
    readText: string;
    label: string;
    /** It answers a reminder we sent, rather than naming the task itself. */
    reminder?: true;
  } | null = null;
  if (registered.length > 0) {
    const quoted = message.threadRef ? await reminderByMessageId(message.threadRef, { db }) : null;
    if (quoted) {
      const person = registered.find(
        (one) => one.userId === quoted.userId && one.actor!.workspaceId === quoted.workspaceId,
      );
      if (person) {
        const task = await forWorkspace(person.actor!, db).notifications.escalationTask(
          quoted.taskId,
        );
        if (task) {
          resolved = {
            actor: person.actor!,
            userId: person.userId,
            number: task.number,
            readText: message.text,
            label: person.name ?? "A colleague",
            reminder: true,
          };
        }
      }
    }
    if (!resolved) {
      const ref = extractTextTaskRef(message.text);
      if (ref) {
        for (const person of registered) {
          const data = forWorkspace(person.actor!, db);
          if (await findVisibleTask(person.actor!, taskKey(ref.number), data)) {
            resolved = {
              actor: person.actor!,
              userId: person.userId,
              number: ref.number,
              readText: ref.rest,
              label: person.name ?? "A colleague",
            };
            break;
          }
        }
      }
    }
  }

  const workspaceActor = resolved?.actor ?? home;
  const data = forWorkspace({ workspaceId: workspaceActor.workspaceId }, db);

  // The verdict: why this message is not read, or how it is answered.
  let outcome: "UNMATCHED" | "REJECTED_SENDER" = "UNMATCHED";
  let reason: string = "no_match";
  let read = false;
  let ask = false;
  if (registered.length === 0) {
    outcome = "REJECTED_SENDER";
    reason = WHATSAPP_REASONS.notRegistered;
  } else {
    const since = new Date(now.getTime() - MS_HOUR);
    const [workspace, sender] = await Promise.all([
      data.inboundMessages.countProcessed(since),
      data.inboundMessages.countProcessed(since, senderHash),
    ]);
    const limited = rateLimit({ workspace, sender });
    if (limited) {
      outcome = "REJECTED_SENDER";
      reason = limited;
    } else {
      const ignored = ignoreReason(message);
      if (ignored) {
        reason = ignored;
      } else if (resolved) {
        read = true;
      } else {
        // No task named: at most one "send the task ID" reply to the number an hour.
        const asked = await askedSince(
          registered.map((one) => one.userId),
          new Date(now.getTime() - ASK_WINDOW_MS),
          { db },
        );
        ask = !asked;
        // A photo with no task is dropped unread; the list says so (E10 S89).
        reason =
          message.attachments.length > 0
            ? WHATSAPP_REASONS.photoNoTask
            : ask
              ? WHATSAPP_REASONS.idRequested
              : WHATSAPP_REASONS.idNoReply;
      }
    }
  }

  const row = await data.inboundMessages.record({
    channel: "WHATSAPP",
    externalId: message.externalId,
    dedupeKey: dedupeKey(workspaceActor.workspaceId, message),
    receivedAt: now,
    senderHash,
    outcome,
    reason,
    addressId: null,
  });
  if (!row) return { status: "duplicate" };

  if (read && resolved) {
    const result = await applyReply({
      data,
      message: {
        ...message,
        // WhatsApp has no subject; what the message answers is kept in its place.
        ...(resolved.reminder ? { subject: reminderSubject(taskKey(resolved.number)) } : {}),
        ...(fetchFiles ? { attachments: await fetchFiles() } : {}),
      },
      messageId: row.id,
      taskNumber: resolved.number,
      sender: resolved.actor,
      storage,
      readText: resolved.readText,
      senderLabel: resolved.label,
    });
    if (result.status === "applied") {
      // A file that broke the upload rules: one short reply, under the same
      // one-an-hour limit as the ask. No success reply, and none for no rights.
      const refused = result.rejected.find(
        (file) => file.problem === "too_large" || file.problem === "type",
      );
      if (refused) {
        try {
          const asked = await askedSince(
            [resolved.userId],
            new Date(now.getTime() - ASK_WINDOW_MS),
            { db },
          );
          if (!asked) {
            await sendWhatsApp(
              {
                recipient: { userId: resolved.userId },
                template: PHOTO_REPLY_TEMPLATE,
                params: {
                  key: result.key,
                  problem: refused.problem,
                  ...(refused.size > 0 ? { size: String(refused.size) } : {}),
                },
                workspaceId: resolved.actor.workspaceId,
              },
              { db, ...whatsapp },
            );
          }
        } catch (error) {
          logFailure("whatsapp-photo-reply-failed", error);
        }
      }
      return {
        status: "recorded",
        outcome: result.outcome,
        reason: result.reason,
        id: row.id,
        taskKey: result.key,
      };
    }
    await data.inboundMessages.setReason(row.id, "match_failed").catch(() => {});
    return { status: "recorded", outcome: "UNMATCHED", reason: "match_failed", id: row.id };
  }

  if (ask) {
    try {
      // The reply goes to the person whose number it is; consent is checked again by the sender.
      await sendWhatsApp(
        {
          recipient: { userId: registered[0].userId },
          template: "task_id_request",
          workspaceId: workspaceActor.workspaceId,
        },
        { db, ...whatsapp },
      );
    } catch (error) {
      logFailure("whatsapp-ask-failed", error);
    }
  }
  return { status: "recorded", outcome, reason, id: row.id };
}
