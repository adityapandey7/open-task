// WhatsApp goes through an outbox like email, with one addition: consent. The
// outbox row holds no phone number. The sender reads the person's current number
// and opt-in when it queues AND again when it delivers, so an opt-out or a
// removed number stops a queued or failed message. OutboundWhatsApp is a system
// table, so this uses the unscoped client and callers decide who may send.
// Phone numbers are never logged or returned.
import type { OutboundWhatsApp, PrismaClient } from "../../generated/prisma/client";
import { mayWhatsApp } from "../../lib/whatsapp-consent";
import { defaultDbClient } from "../db";
import { codedError, logFailure } from "../log";
import { UnclearDelivery } from "./meta";
import {
  createWhatsAppProvider,
  isWhatsAppTemplate,
  type WhatsAppProvider,
  type WhatsAppTemplate,
} from "./provider";

export * from "./provider";
export type { OutboundWhatsApp };

export interface WhatsAppDependencies {
  db?: PrismaClient;
  provider?: WhatsAppProvider;
}

export type WhatsAppRecipient = { userId: string } | { membershipId: string };

export const SKIPPED_NO_CONSENT = "skipped-no-consent";

const MAX_ERROR_LENGTH = 1000;

/**
 * Whatever a provider throws, as text the database will accept, without the
 * recipient's number. This must not throw: the row would be left SENDING.
 */
function describeFailure(error: unknown, phone: string): string {
  let text: string;
  try {
    text = String(error instanceof Error ? error.message : error);
  } catch {
    text = "Unknown provider error";
  }
  return (phone === "" ? text : text.replaceAll(phone, "[number]"))
    .replaceAll("\0", "")
    .slice(0, MAX_ERROR_LENGTH)
    .toWellFormed();
}

let configured: WhatsAppProvider | undefined;

function resolve({ db, provider }: WhatsAppDependencies) {
  return {
    db: db ?? defaultDbClient(),
    provider: provider ?? (configured ??= createWhatsAppProvider()),
  };
}

type Resolved = Required<WhatsAppDependencies>;

const consentFields = {
  phone: true,
  whatsappOptInAt: true,
  whatsappOptOutAt: true,
} as const;

/** The user id behind a recipient, or null if it names nobody. */
async function userIdOf(
  recipient: WhatsAppRecipient,
  db: PrismaClient,
): Promise<string | null> {
  if ("userId" in recipient) {
    const id = recipient.userId;
    return typeof id === "string" && id !== "" && !id.includes("\0") ? id : null;
  }
  const id = recipient.membershipId;
  if (typeof id !== "string" || id === "" || id.includes("\0")) return null;
  const membership = await db.membership.findUnique({
    where: { id },
    select: { userId: true },
  });
  return membership?.userId ?? null;
}

/**
 * Claims the message and delivers it if the person still consents. Returns null
 * when it is not claimable: no such id, already sent or skipped, or another
 * caller is sending it.
 */
async function deliver(
  id: string,
  { db, provider }: Resolved,
): Promise<OutboundWhatsApp | null> {
  // One conditional UPDATE, so only one concurrent caller can win the row.
  const [claimed] = await db.outboundWhatsApp.updateManyAndReturn({
    where: { id, status: { in: ["PENDING", "FAILED"] } },
    data: { status: "SENDING", attempts: { increment: 1 } },
  });
  if (!claimed) return null;

  let failure: string | null = null;
  let unclear = false;
  let skipped = false;
  let phone = "";
  let messageId: string | null = null;
  try {
    const user = await db.user.findUnique({
      where: { id: claimed.userId },
      select: consentFields,
    });
    if (!user || !mayWhatsApp(user) || !isWhatsAppTemplate(claimed.template)) {
      skipped = true;
    } else {
      phone = user.phone!;
      const receipt = await provider.send(
        {
          to: phone,
          template: claimed.template,
          params: claimed.params as Record<string, string>,
        },
        `${id}_${claimed.attempts}`,
      );
      messageId =
        receipt && typeof receipt.messageId === "string" && receipt.messageId !== ""
          ? receipt.messageId
          : null;
    }
  } catch (error) {
    failure = describeFailure(error, phone);
    unclear = error instanceof UnclearDelivery;
    logFailure("whatsapp-not-sent", error);
  }
  // Outside the try: if this write fails, the row stays SENDING rather than
  // being marked retryable after a message that may already have gone. A send
  // that ended unclear stays SENDING for the same reason (E11 S98).
  await db.outboundWhatsApp.updateMany({
    // Unless the provider's report was quicker than this.
    where: { id, status: "SENDING", attempts: claimed.attempts },
    data: {
      status: skipped ? "SKIPPED" : unclear ? "SENDING" : failure === null ? "SENT" : "FAILED",
      lastError: skipped ? "No consent at delivery" : failure,
      ...(messageId !== null ? { providerMessageId: messageId } : {}),
    },
  });
  return db.outboundWhatsApp.findUniqueOrThrow({ where: { id } });
}

/** What a provider says later of a message it had accepted (E11 S98). */
export interface WhatsAppReport {
  /** The key the message was sent with; empty if it did not come back. */
  key: string;
  /** The id from its receipt. */
  messageId: string;
  /** Why it did not arrive; null when it did go out. */
  failure: string | null;
}

/**
 * Records such a report. A message that did not arrive is FAILED like one that
 * was refused, so whoever may retry it still can. One that went out settles a row
 * whose send ended unclear. False when there is nothing to record: an unknown
 * message, an older try, or a report that came before.
 */
export async function recordReport(
  { key, messageId, failure }: WhatsAppReport,
  { db = defaultDbClient() }: Pick<WhatsAppDependencies, "db"> = {},
): Promise<boolean> {
  const [, id, attempts] = /^([0-9a-f-]{36})_(\d{1,9})$/.exec(key) ?? [];
  const sameTry = id ? [{ id, attempts: Number(attempts) }] : [];
  if (failure === null) {
    if (sameTry.length === 0) return false;
    const { count } = await db.outboundWhatsApp.updateMany({
      where: { ...sameTry[0], status: "SENDING" },
      data: { status: "SENT", lastError: null, providerMessageId: messageId },
    });
    return count > 0;
  }
  const { count } = await db.outboundWhatsApp.updateMany({
    where: {
      OR: [...sameTry, { providerMessageId: messageId }],
      status: { in: ["SENDING", "SENT"] },
    },
    data: {
      status: "FAILED",
      lastError: describeFailure(failure, ""),
      // Of this try only: a later one gets its own.
      providerMessageId: null,
    },
  });
  if (count > 0) logFailure("whatsapp-not-delivered", codedError("failed", "Not delivered."));
  return count > 0;
}

/**
 * Sends a template message to one person if they have opted in. Without consent
 * (no number, never opted in, opted out, unknown person) it returns
 * "skipped-no-consent": no row is written and the provider is not called.
 * Otherwise the row is recorded, then delivery is tried; a provider failure is
 * recorded on the returned row (status FAILED), not thrown.
 */
export async function sendWhatsApp(
  message: {
    recipient: WhatsAppRecipient;
    template: WhatsAppTemplate;
    params?: Record<string, string>;
    workspaceId?: string;
    /** The task a reminder is about (E10 S87). */
    taskId?: string;
  },
  dependencies: WhatsAppDependencies = {},
): Promise<OutboundWhatsApp | typeof SKIPPED_NO_CONSENT> {
  // Resolved first, so a misconfigured provider fails before anything is stored.
  const resolved = resolve(dependencies);
  const { recipient, template, params = {}, workspaceId, taskId } = message;
  if (!isWhatsAppTemplate(template)) {
    throw new Error("Unknown WhatsApp template.");
  }
  const userId = await userIdOf(recipient, resolved.db);
  const user = userId
    ? await resolved.db.user.findUnique({
        where: { id: userId },
        select: consentFields,
      })
    : null;
  if (!userId || !mayWhatsApp(user)) return SKIPPED_NO_CONSENT;

  const row = await resolved.db.outboundWhatsApp.create({
    data: { userId, template, params, workspaceId, taskId },
  });
  // Null only if a concurrent retry claimed the new row first.
  return (
    (await deliver(row.id, resolved)) ??
    resolved.db.outboundWhatsApp.findUniqueOrThrow({ where: { id: row.id } })
  );
}

/**
 * The reminder a quoted WhatsApp message id belongs to (E10 S88): the workspace,
 * the task and the person it was sent to. Only a reminder that was delivered has
 * one. Null for any other id. The caller must still check that the person who
 * replied is that person.
 */
export async function reminderByMessageId(
  providerMessageId: string,
  { db }: Pick<WhatsAppDependencies, "db"> = {},
): Promise<{ workspaceId: string; taskId: string; userId: string } | null> {
  if (
    typeof providerMessageId !== "string" ||
    providerMessageId === "" ||
    providerMessageId.includes("\0")
  ) {
    return null;
  }
  const row = await (db ?? defaultDbClient()).outboundWhatsApp.findFirst({
    where: {
      providerMessageId,
      template: "task_due_reminder",
      status: "SENT",
      taskId: { not: null },
      workspaceId: { not: null },
    },
    select: { workspaceId: true, taskId: true, userId: true },
  });
  return row?.workspaceId && row.taskId
    ? { workspaceId: row.workspaceId, taskId: row.taskId, userId: row.userId }
    : null;
}

/**
 * True when any of these people was sent the "send the task ID" reply since
 * `since` (E10 S88): the one reply to a number is limited to one an hour.
 */
export async function askedSince(
  userIds: string[],
  since: Date,
  { db }: Pick<WhatsAppDependencies, "db"> = {},
): Promise<boolean> {
  if (userIds.length === 0) return false;
  const count = await (db ?? defaultDbClient()).outboundWhatsApp.count({
    where: {
      userId: { in: userIds },
      // The photo reply (E10 S89) counts too: one reply an hour, whichever it is.
      template: { in: ["task_id_request", "photo_not_added"] },
      createdAt: { gte: since },
    },
  });
  return count > 0;
}

/**
 * Where these messages of one workspace stand. Never the number, the params or
 * the error text, and nothing of another workspace's.
 */
export async function whatsAppStatuses(
  ids: string[],
  workspaceId: string,
  { db }: Pick<WhatsAppDependencies, "db"> = {},
): Promise<Map<string, OutboundWhatsApp["status"]>> {
  const clean = ids.filter((id) => typeof id === "string" && id !== "" && !id.includes("\0"));
  if (clean.length === 0 || typeof workspaceId !== "string" || workspaceId === "") {
    return new Map();
  }
  const rows = await (db ?? defaultDbClient()).outboundWhatsApp.findMany({
    where: { id: { in: clean }, workspaceId },
    select: { id: true, status: true },
  });
  return new Map(rows.map((row) => [row.id, row.status]));
}

/**
 * Ends a PENDING or FAILED message without sending it (the person was
 * deactivated or can no longer see the task). False if it was not claimable.
 */
export async function skipWhatsApp(
  id: string,
  reason: string,
  dependencies: Pick<WhatsAppDependencies, "db"> = {},
): Promise<boolean> {
  if (typeof id !== "string" || id === "" || id.includes("\0")) return false;
  const { count } = await (dependencies.db ?? defaultDbClient()).outboundWhatsApp.updateMany({
    where: { id, status: { in: ["PENDING", "FAILED"] } },
    data: { status: "SKIPPED", lastError: reason.slice(0, MAX_ERROR_LENGTH) },
  });
  return count > 0;
}

/**
 * Tries a PENDING or FAILED message again, checking consent again. Returns null
 * if there is nothing to do.
 */
export async function retryWhatsApp(
  id: string,
  dependencies: WhatsAppDependencies = {},
): Promise<OutboundWhatsApp | null> {
  // Prisma drops `undefined`, which would claim every unsent message.
  if (typeof id !== "string" || id === "" || id.includes("\0")) return null;
  return deliver(id, resolve(dependencies));
}
