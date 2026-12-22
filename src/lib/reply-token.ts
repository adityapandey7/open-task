// The signed reply address of a notification email (E10 S85). Pure: the secret is
// passed in. `reply+<number>.<workspace>.<signature>@<domain>` names the task and
// its workspace and carries an HMAC of both, so a reply finds its task even when
// the subject was edited, and nobody can make an address for a task of their
// own choosing. There is no table: the signature is the whole check.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Hex characters of the signature kept (64 bits); the local part stays under 64 characters. */
const SIGNATURE_LENGTH = 16;

export interface ReplyTarget {
  workspaceId: string;
  /** The n of the short ID T-n. */
  number: number;
}

const compact = (workspaceId: string) => workspaceId.replace(/-/g, "").toLowerCase();

const sign = (secret: string, workspace: string, number: number) =>
  createHmac("sha256", secret)
    .update(`reply\0${workspace}\0${number}`)
    .digest("hex")
    .slice(0, SIGNATURE_LENGTH);

const expand = (hex: string) =>
  `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;

/** The largest task number a reply address can name (8 digits keep the local part within 64). */
export const MAX_REPLY_NUMBER = 99_999_999;

/** The token part of a reply address. */
export function signReplyToken(secret: string, target: ReplyTarget): string {
  if (!Number.isInteger(target.number) || target.number < 1 || target.number > MAX_REPLY_NUMBER) {
    throw new RangeError("Not a task number a reply address can hold.");
  }
  const workspace = compact(target.workspaceId);
  return `${target.number}.${workspace}.${sign(secret, workspace, target.number)}`;
}

/** The task a token names, or null when it is malformed or its signature is wrong. */
export function verifyReplyToken(secret: string, token: string): ReplyTarget | null {
  if (!secret) return null;
  const match = /^([1-9][0-9]{0,7})\.([0-9a-f]{32})\.([0-9a-f]{16})$/.exec(token);
  if (!match) return null;
  const [, number, workspace, given] = match;
  const wanted = Buffer.from(sign(secret, workspace!, Number(number)));
  const actual = Buffer.from(given!);
  if (wanted.length !== actual.length || !timingSafeEqual(wanted, actual)) return null;
  return { workspaceId: expand(workspace!), number: Number(number) };
}

/** `reply+<token>@<domain>`. */
export const replyAddress = (token: string, domain: string) => `reply+${token}@${domain}`;

/** The token in `reply+<token>@domain`, or null. Not a check: use `verifyReplyToken`. */
export function tokenFromReplyAddress(address: string): string | null {
  const match = /^reply\+([^@\s]+)@/i.exec(address.trim().toLowerCase());
  return match ? match[1]! : null;
}

/** A fresh Message-ID for a notification about a task. */
export function notificationMessageId(number: number, domain: string): string {
  return `n-${number}-${randomBytes(9).toString("hex")}@${domain}`;
}

/** The header our notification mail carries. */
export const NOTIFICATION_HEADER_NAME = "X-OpenTask-Notification";

/**
 * A notification's body with the reply hint in front of its footer paragraph
 * ("You get this because ..."), and without "Replies to this email are not read."
 * Only for staff who may reply (E10 S85).
 */
export function addReplyHint(body: string): string {
  const parts = body.split("\n\n");
  const footer = (parts.pop() ?? "").replace(/\s*Replies to this email are not read\./, "");
  return [...parts, REPLY_HINT, footer].join("\n\n");
}

/**
 * The lines that tell a staff recipient how to answer by email. Plain text, last
 * before the footer. Clients never get them.
 */
export const REPLY_HINT = [
  "Reply to this email to update it without opening the app:",
  "  - Reply \"Need 2 more days\" to move the due date.",
  "  - Reply \"Done\" to tell us it is finished. Someone will confirm it in the app; it does not close by itself.",
  "Anything else you write is saved as an internal comment.",
].join("\n");
