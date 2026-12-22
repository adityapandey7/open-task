// Email goes through an outbox: the row is written before delivery is tried.
// OutboundEmail is a system table, so this uses the unscoped client and callers
// must decide for themselves who may send or retry.
import type { OutboundEmail, PrismaClient } from "../../generated/prisma/client";
import { defaultDbClient } from "../db";
import {
  createEmailProvider,
  type EmailMessage,
  type EmailProvider,
} from "./provider";

export * from "./provider";
export type { OutboundEmail };

export interface EmailDependencies {
  db?: PrismaClient;
  provider?: EmailProvider;
}

const MAX_ERROR_LENGTH = 1000;

/**
 * Whatever a provider throws, as text the database will accept. This must not
 * throw: the row would be left SENDING and never retried.
 */
function describeFailure(error: unknown): string {
  let text: string;
  try {
    text = String(error instanceof Error ? error.message : error);
  } catch {
    text = "Unknown provider error";
  }
  // Postgres text cannot hold NUL; truncation may split a surrogate pair.
  return text.replaceAll("\0", "").slice(0, MAX_ERROR_LENGTH).toWellFormed();
}

/** The stored headers, if there are any and they are all text. */
function stringHeaders(value: unknown): Record<string, string> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const entries = Object.entries(value).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string",
  );
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/**
 * The task a quoted notification Message-ID belongs to (E10 S85), for matching a
 * reply by its thread. Only mail of this workspace is looked at, and only what
 * was sent: a message that never left cannot have been replied to. Ids come with
 * or without angle brackets. Null if none matches.
 */
export async function notificationThreadTask(
  workspaceId: string,
  ids: string[],
  { db }: Pick<EmailDependencies, "db"> = {},
): Promise<string | null> {
  const bare = [...new Set(ids.map((id) => id.replace(/^<|>$/g, "")))].filter(
    (id) => id !== "" && !id.includes("\0"),
  );
  if (bare.length === 0 || !workspaceId) return null;
  const row = await (db ?? defaultDbClient()).outboundEmail.findFirst({
    where: { workspaceId, messageId: { in: bare }, taskId: { not: null }, status: "SENT" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { taskId: true },
  });
  return row?.taskId ?? null;
}

let configured: EmailProvider | undefined;

function resolve({ db, provider }: EmailDependencies) {
  return {
    db: db ?? defaultDbClient(),
    provider: provider ?? (configured ??= createEmailProvider()),
  };
}

/**
 * Claims the email and delivers it. Returns null when it is not claimable: no
 * such id, already sent, or another caller is sending it.
 */
async function deliver(
  id: string,
  { db, provider }: Required<EmailDependencies>,
): Promise<OutboundEmail | null> {
  // One conditional UPDATE, so only one concurrent caller can win the row.
  const [claimed] = await db.outboundEmail.updateManyAndReturn({
    where: { id, status: { in: ["PENDING", "FAILED"] } },
    data: { status: "SENDING", attempts: { increment: 1 } },
  });
  if (!claimed) return null;

  let failure: string | null = null;
  try {
    const { to, subject, body, headers } = claimed;
    const extra = stringHeaders(headers);
    await provider.send(extra ? { to, subject, body, headers: extra } : { to, subject, body });
  } catch (error) {
    failure = describeFailure(error);
  }
  // Outside the try: if this write fails, the row stays SENDING rather than
  // being marked retryable after a message that may already have gone.
  return db.outboundEmail.update({
    where: { id },
    data: { status: failure === null ? "SENT" : "FAILED", lastError: failure },
  });
}

/**
 * Records the email, then tries to deliver it. A provider failure is recorded
 * on the returned row (status FAILED), not thrown.
 */
export async function sendEmail(
  email: EmailMessage & { workspaceId?: string },
  dependencies: EmailDependencies = {},
): Promise<OutboundEmail> {
  // Resolved first, so a misconfigured provider fails before anything is stored.
  const resolved = resolve(dependencies);
  const { to, subject, body, workspaceId } = email;
  if (typeof to !== "string" || to.trim() === "") {
    throw new Error("An email needs a recipient.");
  }
  const row = await resolved.db.outboundEmail.create({
    data: { to, subject, body, workspaceId },
  });
  // Null only if a concurrent retry claimed the new row first.
  return (
    (await deliver(row.id, resolved)) ??
    resolved.db.outboundEmail.findUniqueOrThrow({ where: { id: row.id } })
  );
}

/**
 * Where these emails of one workspace stand. Never the address, subject, body
 * or error text, and nothing of another workspace's.
 */
export async function emailStatuses(
  ids: string[],
  workspaceId: string,
  { db }: Pick<EmailDependencies, "db"> = {},
): Promise<Map<string, OutboundEmail["status"]>> {
  const clean = ids.filter((id) => typeof id === "string" && id !== "" && !id.includes("\0"));
  if (clean.length === 0 || typeof workspaceId !== "string" || workspaceId === "") {
    return new Map();
  }
  const rows = await (db ?? defaultDbClient()).outboundEmail.findMany({
    where: { id: { in: clean }, workspaceId },
    select: { id: true, status: true },
  });
  return new Map(rows.map((row) => [row.id, row.status]));
}

/**
 * Ends a PENDING or FAILED email without sending it (the person was deactivated
 * or can no longer see the task). False if it was not claimable: already sent,
 * skipped, or being sent by another caller.
 */
export async function skipEmail(
  id: string,
  reason: string,
  dependencies: Pick<EmailDependencies, "db"> = {},
): Promise<boolean> {
  if (typeof id !== "string" || id === "" || id.includes("\0")) return false;
  const { count } = await (dependencies.db ?? defaultDbClient()).outboundEmail.updateMany({
    where: { id, status: { in: ["PENDING", "FAILED"] } },
    data: { status: "SKIPPED", lastError: reason.slice(0, MAX_ERROR_LENGTH) },
  });
  return count > 0;
}

/** Tries a PENDING or FAILED email again. Returns null if there is nothing to do. */
export async function retryEmail(
  id: string,
  dependencies: EmailDependencies = {},
): Promise<OutboundEmail | null> {
  // Prisma drops `undefined`, which would claim every unsent email.
  if (typeof id !== "string" || id === "" || id.includes("\0")) return null;
  return deliver(id, resolve(dependencies));
}
