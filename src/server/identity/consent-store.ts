// What a person agreed to, and when (E11 S92). ConsentRecord is global and
// append-only (the database refuses UPDATE, DELETE and TRUNCATE), so the only
// writes here are inserts. Every function names one user and the caller passes
// the signed-in user's own id, never one from a request, so nobody can record or
// read someone else's consent.
import type { ConsentAction, PrismaClient } from "../../generated/prisma/client";
import { defaultDbClient } from "../db";
import { inTransaction } from "./auth-store";
import { isUsable } from "./usable";

export interface NoticeAcceptance {
  version: number;
  at: Date;
}

/** The newest privacy notice this person accepted, or null if they never did. */
export async function findNoticeAcceptance(
  userId: string,
  db: PrismaClient = defaultDbClient(),
): Promise<NoticeAcceptance | null> {
  if (!isUsable(userId)) return null;
  const record = await db.consentRecord.findFirst({
    where: { userId, kind: "PRIVACY_NOTICE", action: "ACCEPTED" },
    orderBy: [{ version: "desc" }, { recordedAt: "desc" }],
    select: { version: true, recordedAt: true },
  });
  return record && { version: record.version, at: record.recordedAt };
}

export type RecordOutcome = "recorded" | "already" | "gone";

/**
 * Appends "accepted version N". Two saves at once, or a second tab, write one
 * record: the user row is locked, and a version that is already accepted (or an
 * older one) is not recorded again. "gone" when there is no such user.
 */
export function recordNoticeAcceptance(
  userId: string,
  version: number,
  db: PrismaClient = defaultDbClient(),
): Promise<RecordOutcome> {
  if (!isUsable(userId)) return Promise.resolve("gone");
  return inTransaction(db, async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    if (locked.length === 0) return "gone";
    const newest = await findNoticeAcceptance(userId, tx);
    if (newest && newest.version >= version) return "already";
    await tx.consentRecord.create({
      data: { userId, kind: "PRIVACY_NOTICE", action: "ACCEPTED", version },
    });
    return "recorded";
  });
}

/**
 * Appends "agreed to version N of the Terms", at the time the form was sent.
 * Inside the transaction that creates the account and its workspace (E01 S102).
 */
export async function recordTermsAcceptance(
  tx: PrismaClient,
  userId: string,
  version: number,
  recordedAt: Date,
): Promise<void> {
  await tx.consentRecord.create({
    data: { userId, kind: "TERMS", action: "ACCEPTED", version, recordedAt },
  });
}

/**
 * Appends a WhatsApp choice. Called inside the transaction that changes the
 * person's consent columns, so the record and the change stand or fall together.
 */
export async function recordWhatsAppChoice(
  tx: PrismaClient,
  userId: string,
  action: Extract<ConsentAction, "GRANTED" | "WITHDRAWN">,
  version: number,
): Promise<void> {
  await tx.consentRecord.create({
    data: { userId, kind: "WHATSAPP", action, version },
  });
}

/**
 * Ends every queued (PENDING) or failed-and-waiting-to-retry message to this
 * person, without sending it. Inside the withdrawal's transaction.
 */
export async function skipQueuedWhatsApp(
  tx: PrismaClient,
  userId: string,
): Promise<number> {
  const { count } = await tx.outboundWhatsApp.updateMany({
    where: { userId, status: { in: ["PENDING", "FAILED"] } },
    data: { status: "SKIPPED", lastError: "Consent withdrawn" },
  });
  return count;
}

/** How many messages to this person are queued and would be cancelled. */
export async function countQueuedWhatsApp(
  userId: string,
  db: PrismaClient = defaultDbClient(),
): Promise<number> {
  if (!isUsable(userId)) return 0;
  return db.outboundWhatsApp.count({
    where: { userId, status: { in: ["PENDING", "FAILED"] } },
  });
}

/** This person's WhatsApp choices, newest first (the history is kept). */
export async function listWhatsAppChoices(
  userId: string,
  db: PrismaClient = defaultDbClient(),
) {
  if (!isUsable(userId)) return [];
  return db.consentRecord.findMany({
    where: { userId, kind: "WHATSAPP" },
    orderBy: { recordedAt: "desc" },
    select: { action: true, version: true, recordedAt: true },
  });
}
