// Inbound mail (E10 S81). Pure: no I/O. The shapes, the dedupe key, the rate
// limits and the rules for mail we never read.
import { createHash } from "node:crypto";
import { isCaptureToken } from "./capture";

export type InboundChannel = "EMAIL" | "WHATSAPP";

/** One message after an adapter has normalised it. Channel agnostic. */
export interface InboundMessage {
  channel: InboundChannel;
  /** The provider's id for the message, when it gives one. */
  externalId: string | null;
  /** The address it was sent to (email) or the number (WhatsApp). */
  to: string;
  /** Lowercased sender address. */
  from: string;
  /** The sender's display name, when the mail has one (E10 S82). */
  fromName?: string | null;
  subject: string;
  /** Plain text: HTML is stripped, nothing is fetched. */
  text: string;
  /** In-Reply-To or References: the thread, for matching (S83). */
  threadRef: string | null;
  /**
   * Files with the mail. `size` is what the provider announced; `content` is
   * the file itself when the provider sent it (E10 S82), else it is not attached.
   */
  attachments: { name: string; size: number; content?: Uint8Array }[];
  /**
   * Fetches the files, from a provider that sends only their names (E11 S97).
   * Called once the message may be read and before it is recorded: when this
   * fails nothing is stored, and the same message can come again.
   */
  fetchFiles?: () => Promise<InboundMessage["attachments"]>;
  /** The sender is who it says, as the provider found. False means not trusted. */
  authenticated: boolean;
  /** The Message-ID header. */
  messageIdHeader: string | null;
  /** `Auto-Submitted` is set (and is not "no"). */
  autoSubmitted: boolean;
  /** `Precedence: bulk`, `list` or `junk`. */
  bulk: boolean;
  /** The return path is empty (`<>`): a bounce or an automatic message. */
  emptyReturnPath: boolean;
  /** Our own notification mail, forwarded back to us. */
  ownNotification: boolean;
  receivedAt: Date;
}

/** Header our notification mail carries so that it is never read as a reply to itself. */
export const NOTIFICATION_HEADER = "x-opentask-notification";

/** Body of a webhook request: at most 1 MB for email. */
export const MAX_EMAIL_BYTES = 1024 * 1024;

export const RATE_WORKSPACE_PER_HOUR = 60;
export const RATE_SENDER_PER_HOUR = 20;
export const MS_HOUR = 60 * 60 * 1000;
/** Unmatched and rejected messages keep their metadata this long. */
export const INBOUND_PRUNE_DAYS = 30;
export const INBOUND_PRUNE_JOB = "inbound.prune";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/** sha256 hex of the lowercased sender; the address itself is never stored. */
export const hashSender = (from: string) => sha256(from.trim().toLowerCase());

/**
 * The unique key of a message: the provider id, else the Message-ID header,
 * else a hash of sender, subject, date and body. The workspace is part of it so
 * that one tenant's message can never block another's. NUL separates the parts.
 */
export function dedupeKey(workspaceId: string, message: InboundMessage): string {
  const id = message.externalId ?? message.messageIdHeader;
  const parts =
    id !== null && id !== ""
      ? [workspaceId, message.channel, id]
      : [
          workspaceId,
          message.channel,
          message.from,
          message.subject,
          message.receivedAt.toISOString(),
          message.text,
        ];
  return sha256(parts.join("\0"));
}

/** The address part of `Name <a@b.example>` or `a@b.example`, lowercased; null if none. */
export function addressOf(raw: string): string | null {
  const angle = /<([^<>]+)>/.exec(raw);
  const candidate = (angle ? angle[1] : raw).trim().toLowerCase();
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(candidate) ? candidate : null;
}

export const domainOf = (address: string) => address.slice(address.lastIndexOf("@") + 1);

/** The forwarding token in `capture+<token>@domain`, or null. Not a lookup. */
export function tokenFromAddress(to: string): string | null {
  const address = addressOf(to);
  if (!address) return null;
  const match = /^capture\+([^@]+)@/.exec(address);
  return match && isCaptureToken(match[1]) ? match[1] : null;
}

/** What the headers say about how a mail was sent. Their names are in lower case. */
export function sentHow(
  headers: Record<string, string>,
): Pick<InboundMessage, "autoSubmitted" | "bulk" | "emptyReturnPath" | "ownNotification"> {
  const auto = headers["auto-submitted"]?.trim().toLowerCase();
  const precedence = headers["precedence"]?.trim().toLowerCase();
  const returnPath = headers["return-path"]?.replace(/\s/g, "");
  return {
    autoSubmitted: auto !== undefined && auto !== "" && auto !== "no",
    bulk: precedence === "bulk" || precedence === "list" || precedence === "junk",
    emptyReturnPath: returnPath !== undefined && (returnPath === "" || returnPath === "<>"),
    ownNotification: headers[NOTIFICATION_HEADER] !== undefined,
  };
}

// Anyone can send us HTML (E11 S97), so the next three take time in proportion to
// its length, also when it is made of tags that never close or of endless spaces.

function withoutScripts(html: string): string {
  const open = /<(script|style)\b/gi;
  const neverClosed = new Set<string>();
  let kept = "";
  let from = 0;
  for (let found = open.exec(html); found; found = open.exec(html)) {
    const name = found[1].toLowerCase();
    if (neverClosed.has(name)) continue;
    const close = new RegExp(`</${name}\\s*>`, "gi");
    close.lastIndex = open.lastIndex;
    if (!close.test(html)) {
      neverClosed.add(name);
      continue;
    }
    kept += `${html.slice(from, found.index)} `;
    from = open.lastIndex = close.lastIndex;
  }
  return kept + html.slice(from);
}

function withoutTags(html: string): string {
  const end = html.lastIndexOf(">") + 1;
  return html.slice(0, end).replace(/<[^>]*>/g, "") + html.slice(end);
}

function trimBlanks(line: string): string {
  const blank = (at: number) => line[at] === " " || line[at] === "\t";
  let start = 0;
  let end = line.length;
  while (start < end && blank(start)) start++;
  while (end > start && blank(end - 1)) end--;
  return line.slice(start, end);
}

/** Some text from HTML, with no markup: tags, scripts and styles gone, entities decoded. */
export function htmlToText(html: string): string {
  return withoutTags(
    withoutScripts(html).replace(/<br\s*\/?>|<\/(p|div|li|tr|h[1-6])\s*>/gi, "\n"),
  )
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, "&")
    .split("\n")
    .map(trimBlanks)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type RateLimited = "rate_workspace" | "rate_sender" | null;

/** Which limit the counts of the last hour have reached; the sender's first. */
export function rateLimit(counts: {
  workspace: number;
  sender: number;
}): RateLimited {
  if (counts.sender >= RATE_SENDER_PER_HOUR) return "rate_sender";
  if (counts.workspace >= RATE_WORKSPACE_PER_HOUR) return "rate_workspace";
  return null;
}

/** Why a message is never read or answered, or null when it may be. */
export function ignoreReason(message: InboundMessage): string | null {
  if (message.ownNotification) return "own_mail";
  if (message.autoSubmitted || message.bulk || message.emptyReturnPath) {
    return "auto_mail";
  }
  // A WhatsApp photo with no caption is a message (E10 S89).
  if (message.channel === "WHATSAPP" && message.attachments.length > 0) return null;
  if (message.subject.trim() === "" && message.text.trim() === "") return "empty";
  return null;
}

/** A token as logs may show it: four characters. */
export const tokenForLog = (token: string) => `${token.slice(0, 4)}...`;
