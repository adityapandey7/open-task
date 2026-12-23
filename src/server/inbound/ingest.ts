// Takes one normalised inbound message through the checks (E10 S81). No Next.js
// imports. Nothing here logs a token or a sender address.
//
// Order: the address token (unknown: nothing is stored, not even metadata), the
// verdict (address off, sender not allowed or not verified, rate limits, mail we
// never read), then ONE insert under the unique dedupe key, which is the lock: a
// second delivery of the same message, also at the same moment, loses the insert
// and does nothing more. The message text is only ever held in memory here; it
// is stored for a task the message created (S82) or, later, matched (S83).
import {
  addressOf,
  dedupeKey,
  domainOf,
  hashSender,
  ignoreReason,
  MS_HOUR,
  rateLimit,
  tokenFromAddress,
  type InboundMessage,
} from "../../lib/inbound";
import type { PrismaClient } from "../../generated/prisma/client";
import { taskNumber } from "../../lib/task";
import { forWorkspace, type AllowedSenderRecord } from "../data";
import { defaultDbClient } from "../db";
import { notificationThreadTask } from "../email";
import { findCaptureAddress } from "../identity/capture-address-store";
import type { FileStorage } from "../storage";
import type { WorkActor } from "../work/actor";
import { createTaskFromEmail } from "./create-task";
import { matchEmail } from "./match";
import { replyTargetOf } from "./reply-address";
import { applyReply, type ReplyOutcome } from "./reply";
import { ingestWhatsApp } from "./whatsapp";

export type IngestResult =
  | { status: "ignored" } // unknown address: nothing stored
  | { status: "duplicate" }
  | {
      status: "recorded";
      outcome:
        | "CREATED"
        | "UPDATED"
        | "REPORTED"
        | "UNMATCHED"
        | "REJECTED_SENDER"
        | "REJECTED_ADDRESS";
      reason: string;
      id: string;
      /** The short ID of the task a CREATED message made, or a reply was applied to. */
      taskKey?: string;
    };

type Verdict = {
  outcome: "UNMATCHED" | "REJECTED_SENDER" | "REJECTED_ADDRESS";
  reason: string;
  /** True when the message may be read. */
  read: boolean;
  /** The allowed sender that let it in. */
  allowed?: AllowedSenderRecord;
  /** A reply to a notification: the person the sender is. */
  replier?: WorkActor;
};

export async function ingest(
  message: InboundMessage,
  {
    db = defaultDbClient(),
    now = new Date(),
    storage,
  }: { db?: PrismaClient; now?: Date; storage?: () => FileStorage } = {},
): Promise<IngestResult> {
  // WhatsApp names no address: who sent it is the number (E10 S88).
  if (message.channel === "WHATSAPP") return ingestWhatsApp(message, { db, now, storage });
  if (message.channel !== "EMAIL") return { status: "ignored" };
  const token = tokenFromAddress(message.to);
  const address = token ? await findCaptureAddress(token, db) : null;
  // Else a reply to one of our notifications: its signed address names the
  // workspace and the task (no table). Anything else is not ours.
  const replyTo = address ? null : replyTargetOf(message.to);
  const workspaceId = address?.workspaceId ?? replyTo?.workspaceId;
  if (!workspaceId) return { status: "ignored" };

  const data = forWorkspace({ workspaceId }, db);
  const from = addressOf(message.from) ?? message.from.toLowerCase();
  const senderHash = hashSender(from);

  const verdict = await decide();
  // Before the insert: a message whose files could not be fetched is not taken as
  // received, so that it is whole when it comes again (E11 S97).
  if (verdict.read && message.fetchFiles) {
    message = { ...message, attachments: await message.fetchFiles() };
  }
  const row = await data.inboundMessages.record({
    channel: message.channel,
    externalId: message.externalId ?? message.messageIdHeader,
    dedupeKey: dedupeKey(workspaceId, message),
    receivedAt: now,
    senderHash,
    outcome: verdict.outcome,
    reason: verdict.reason,
    addressId: address?.id ?? null,
  });
  if (!row) return { status: "duplicate" };

  // A reply to a notification already names its task: it is applied to that task
  // as the person whose address sent it (E10 S85).
  if (verdict.read && replyTo && verdict.replier) {
    return applied(
      await applyReply({
        data,
        message,
        messageId: row.id,
        taskNumber: replyTo.number,
        sender: verdict.replier,
        storage,
      }),
    );
  }

  // A read message first looks for an existing task (S83): the task ID in the
  // subject, then the thread (mail we sent, then mail we received). A match is
  // applied (S85): the reply is read and does what a reply may do. What nothing
  // matched becomes a new Internal task (S82), and only then are subject and
  // text stored. A row that was not read stays metadata only.
  if (verdict.read && address) {
    const match = await matchEmail(data, workspaceId, message, verdict.allowed, (ids) =>
      notificationThreadTask(workspaceId, ids, { db }),
    );
    if (match.kind === "task") {
      const number = match.key ? taskNumber(match.key) : null;
      if (match.actor && number !== null) {
        return applied(
          await applyReply({
            data,
            message,
            messageId: row.id,
            taskNumber: number,
            sender: match.actor,
            storage,
          }),
        );
      }
      await data.inboundMessages.setReason(row.id, "match_failed").catch(() => {});
      return { status: "recorded", outcome: "UNMATCHED", reason: "match_failed", id: row.id };
    }
    const made = await createTaskFromEmail({
      data,
      message,
      address,
      senderClientId: match.suggestedClientId,
      messageId: row.id,
      storage,
    });
    if (made.status === "created") {
      return {
        status: "recorded",
        outcome: "CREATED",
        reason: "created",
        id: row.id,
        taskKey: made.key,
      };
    }
    return { status: "recorded", outcome: "UNMATCHED", reason: made.reason, id: row.id };
  }
  return {
    status: "recorded",
    outcome: verdict.outcome,
    reason: verdict.reason,
    id: row.id,
  };

  /** What became of a reply, as the caller of `ingest` is told. */
  async function applied(result: ReplyOutcome): Promise<IngestResult> {
    const id = row!.id;
    if (result.status === "applied") {
      return {
        status: "recorded",
        outcome: result.outcome,
        reason: result.reason,
        id,
        taskKey: result.key,
      };
    }
    await data.inboundMessages.setReason(id, "match_failed").catch(() => {});
    return { status: "recorded", outcome: "UNMATCHED", reason: "match_failed", id };
  }

  /** The active person whose login address sent the reply to a notification. */
  async function replierOf(): Promise<WorkActor | null> {
    const people = await data.members.people();
    const person = people.find(
      (one) => one.email.toLowerCase() === from && one.deactivatedAt === null,
    );
    return person
      ? { workspaceId: address?.workspaceId ?? replyTo!.workspaceId, membershipId: person.id, role: person.role }
      : null;
  }

  async function decide(): Promise<Verdict> {
    if (address && !address.active) {
      return { outcome: "REJECTED_ADDRESS", reason: "address_off", read: false };
    }
    // A sender that is not verified is treated as not allowed, whatever the list says.
    if (!message.authenticated) {
      return { outcome: "REJECTED_SENDER", reason: "unverified", read: false };
    }
    // A forwarding address reads only allowed senders. A notification's reply
    // address reads only the people who can sign in with the sending address.
    const allowed = address
      ? ((await data.allowedSenders.match(from, domainOf(from))) ?? undefined)
      : undefined;
    const replier = address ? undefined : ((await replierOf()) ?? undefined);
    if (!allowed && !replier) {
      return { outcome: "REJECTED_SENDER", reason: "not_allowed", read: false };
    }
    const since = new Date(now.getTime() - MS_HOUR);
    const [workspace, sender] = await Promise.all([
      data.inboundMessages.countProcessed(since),
      data.inboundMessages.countProcessed(since, senderHash),
    ]);
    const limited = rateLimit({ workspace, sender });
    if (limited) return { outcome: "REJECTED_SENDER", reason: limited, read: false };
    const ignored = ignoreReason(message);
    if (ignored) return { outcome: "UNMATCHED", reason: ignored, read: false };
    return { outcome: "UNMATCHED", reason: "no_match", read: true, allowed, replier };
  }
}
