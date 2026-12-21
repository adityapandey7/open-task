// Takes one normalised inbound message through the checks (E10 S81). No Next.js
// imports. Nothing here logs a token or a sender address.
//
// Order: the address token (unknown: nothing is stored, not even metadata), the
// verdict (address off, sender not allowed or not verified, rate limits, mail we
// never read), then ONE insert under the unique dedupe key, which is the lock: a
// second delivery of the same message, also at the same moment, loses the insert
// and does nothing more. The message text is only ever held in memory here; it
// is stored for a matched task only, and nothing matches yet (S82, S83).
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
import { forWorkspace } from "../data";
import { defaultDbClient } from "../db";
import { findCaptureAddress } from "../identity/capture-address-store";

export type IngestResult =
  | { status: "ignored" } // unknown address: nothing stored
  | { status: "duplicate" }
  | {
      status: "recorded";
      outcome: "UNMATCHED" | "REJECTED_SENDER" | "REJECTED_ADDRESS";
      reason: string;
      id: string;
    };

type Verdict = {
  outcome: "UNMATCHED" | "REJECTED_SENDER" | "REJECTED_ADDRESS";
  reason: string;
  /** True when the message may be read (matched, later). */
  read: boolean;
};

export async function ingest(
  message: InboundMessage,
  { db = defaultDbClient(), now = new Date() }: { db?: PrismaClient; now?: Date } = {},
): Promise<IngestResult> {
  if (message.channel !== "EMAIL") return { status: "ignored" };
  const token = tokenFromAddress(message.to);
  const address = token ? await findCaptureAddress(token, db) : null;
  if (!address) return { status: "ignored" };

  const data = forWorkspace({ workspaceId: address.workspaceId }, db);
  const from = addressOf(message.from) ?? message.from.toLowerCase();
  const senderHash = hashSender(from);

  const verdict = await decide();
  const row = await data.inboundMessages.record({
    channel: message.channel,
    externalId: message.externalId ?? message.messageIdHeader,
    dedupeKey: dedupeKey(address.workspaceId, message),
    receivedAt: now,
    senderHash,
    outcome: verdict.outcome,
    reason: verdict.reason,
    addressId: address.id,
  });
  if (!row) return { status: "duplicate" };

  // The seam for S82 (create a task from the email) and S83 (match to a task):
  // when `verdict.read`, they get `message` (text and attachments still in
  // memory), may set the outcome to CREATED, UPDATED or REPORTED and only then
  // store subject and text. Until they exist nothing matches, so the row stays
  // UNMATCHED with metadata only.
  return {
    status: "recorded",
    outcome: verdict.outcome,
    reason: verdict.reason,
    id: row.id,
  };

  async function decide(): Promise<Verdict> {
    if (!address!.active) {
      return { outcome: "REJECTED_ADDRESS", reason: "address_off", read: false };
    }
    // A sender that is not verified is treated as not allowed, whatever the list says.
    if (!message.authenticated) {
      return { outcome: "REJECTED_SENDER", reason: "unverified", read: false };
    }
    const allowed = await data.allowedSenders.match(from, domainOf(from));
    if (!allowed) {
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
    return { outcome: "UNMATCHED", reason: "no_match", read: true };
  }
}
