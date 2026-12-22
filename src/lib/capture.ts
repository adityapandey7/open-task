// Forwarding addresses and allowed senders (E10 S80). Pure: no I/O, so the
// browser form and the server check the same rules.
import { emailError, normalizeEmail } from "./email-address";
import { whatsappReasonLabel } from "./whatsapp-reply";

/** The mail domain forwarding addresses use unless INBOUND_EMAIL_DOMAIN says otherwise. */
export const DEFAULT_CAPTURE_DOMAIN = "in.opentask.app";

// RFC 4648 base32, lowercased: mail addresses are not case-safe, so no capitals.
const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
/** 128 bits is 16 bytes, which is 26 base32 characters (the last holds 3 bits). */
export const TOKEN_BYTES = 16;
export const TOKEN_LENGTH = 26;
const TOKEN_PATTERN = /^[a-z2-7]{26}$/;

/** Base32 of the bytes, lowercased, without padding. */
export function base32(bytes: Uint8Array): string {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) out += ALPHABET[(buffer << (5 - bits)) & 31];
  return out;
}

/** A new random 128-bit token. */
export function newCaptureToken(
  random: (bytes: Uint8Array) => Uint8Array = (bytes) =>
    globalThis.crypto.getRandomValues(bytes),
): string {
  return base32(random(new Uint8Array(TOKEN_BYTES)));
}

export function isCaptureToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN_PATTERN.test(value);
}

/** The first characters only, for logs: a token is never logged in full. */
export function maskToken(token: string): string {
  return `${token.slice(0, 4)}...`;
}

const DOMAIN =
  /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/;

/** The domain to build addresses on: the setting if it is a domain, else the default. */
export function captureDomain(
  setting: string | undefined = undefined,
): string {
  const value = (setting ?? "").trim().toLowerCase();
  return DOMAIN.test(value) ? value : DEFAULT_CAPTURE_DOMAIN;
}

/** `capture+<token>@<domain>`. */
export function captureAddress(token: string, domain: string): string {
  return `capture+${token}@${domain}`;
}

export type SenderKind = "EMAIL" | "DOMAIN";

export type SenderCheck =
  | { ok: true; value: string }
  | { ok: false; message: string };

export const EMAIL_MESSAGE = "Enter a full email address, like name@example.com.";
export const DOMAIN_MESSAGE =
  "Enter only the domain, like northwind.example. No @ and no path.";

/** Lowercases and checks what the Admin typed. Used by the form and again by the server. */
export function checkSender(kind: unknown, raw: unknown): SenderCheck {
  if (kind !== "EMAIL" && kind !== "DOMAIN") {
    return { ok: false, message: "Choose email address or domain." };
  }
  const text = typeof raw === "string" ? raw : "";
  if (kind === "EMAIL") {
    // emailError allows more than we want to store; this is the same rule.
    if (emailError(text) !== null) return { ok: false, message: EMAIL_MESSAGE };
    return { ok: true, value: normalizeEmail(text) };
  }
  const value = text.normalize("NFKC").trim().toLowerCase();
  return DOMAIN.test(value)
    ? { ok: true, value }
    : { ok: false, message: DOMAIN_MESSAGE };
}

export const duplicateMessage = (value: string) => `${value} is already allowed.`;

/** The reason column as the unmatched list words it. */
export function reasonLabel(
  outcome: string,
  reason: string | null,
): { text: string; tone: "warn" | "grey" } {
  // The reasons that are WhatsApp's own (E10 S88).
  const whatsapp = whatsappReasonLabel(reason);
  if (whatsapp) return whatsapp;
  if (outcome === "REJECTED_ADDRESS") return { text: "Address is off", tone: "warn" };
  if (outcome === "REJECTED_SENDER") {
    if (reason === "unverified") {
      return { text: "Not verified (SPF or DKIM failed)", tone: "warn" };
    }
    if (reason === "rate_sender") {
      return { text: "Too many messages (limit 20 an hour)", tone: "warn" };
    }
    if (reason === "rate_workspace") {
      return { text: "Too many messages (limit 60 an hour)", tone: "warn" };
    }
    return { text: "Sender not allowed", tone: "warn" };
  }
  if (reason === "auto_mail") return { text: "Automatic message, ignored", tone: "grey" };
  if (reason === "own_mail") return { text: "Sent by OpenTask, ignored", tone: "grey" };
  if (reason === "empty") return { text: "Empty message, ignored", tone: "grey" };
  if (reason === "no_owner") {
    return { text: "No active Admin or Manager to own the task", tone: "warn" };
  }
  if (reason === "create_failed") {
    return { text: "The task could not be created", tone: "warn" };
  }
  if (reason === "reply_no_rights") {
    return { text: "Reply not applied: sender cannot edit this task", tone: "warn" };
  }
  if (reason === "reply_closed") {
    return { text: "Reply not applied: task already completed", tone: "warn" };
  }
  if (reason === "match_failed") {
    return { text: "Matched a task but could not be filed on it", tone: "warn" };
  }
  return { text: "No matching task or client", tone: "grey" };
}

/** Eight characters of the sender hash, enough to tell senders apart. */
export const shortHash = (hash: string) => hash.slice(0, 8);

/** How long unmatched and rejected messages are listed (and kept): 30 days. */
export const UNMATCHED_DAYS = 30;
