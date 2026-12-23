// Real mail through Resend (E11 S97). Its signed webhook says only that a mail
// came; the text, the headers and the files are then fetched with a key.
// https://resend.com/docs/webhooks/emails/received
// Nothing here logs an address, a subject or any text.
import { MAX_FILE_BYTES } from "../../lib/deliverable";
import { senderName } from "../../lib/email-task";
import {
  addressOf,
  htmlToText,
  MAX_EMAIL_BYTES,
  sentHow,
  tokenFromAddress,
  type InboundMessage,
} from "../../lib/inbound";
import { codedError, logFailure } from "../log";
import { readLimited, readLimitedBytes } from "./auth";
import type { InboundEmailProvider } from "./provider";
import { replyTargetOf } from "./reply-address";

const API = "https://api.resend.com/emails/receiving";
/** The only host Resend's documentation names for a received file. */
const FILE_HOST = "cdn.resend.app";
const API_TIMEOUT_MS = 10_000;
const FILE_TIMEOUT_MS = 30_000;
/** The files of one mail together, which are all in memory at once. */
const MAX_FILES_BYTES = 40 * 1024 * 1024;
/** The most the list of files can hold. */
const MAX_FILES = 100;
/** Addresses of ours that one mail is taken for. */
const MAX_ADDRESSES = 10;
/** The longest address there can be (RFC 5321). */
const ADDRESS_MAX = 320;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** What a Message-ID may be: storable, and nothing a sender could break the insert with. */
const MESSAGE_ID = /^[\x21-\x7e]{1,998}$/;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === "string" ? value : "");
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** A file as the mail lists it. */
interface Listed {
  id: string;
  name: string;
  size: number;
}

export class ResendInboundProvider implements InboundEmailProvider {
  constructor(private readonly apiKey: string | undefined) {}

  async receive(event: unknown, now: Date): Promise<InboundMessage[] | null> {
    if (!isObject(event)) return null;
    if (event.type !== "email.received") return [];
    const id = isObject(event.data) ? text(event.data.email_id) : "";
    if (!isObject(event.data) || !UUID.test(id)) return null;
    // Resend takes mail for any name at the domain. What is for no address of
    // ours is not even fetched.
    const addresses = ourAddresses(event.data);
    if (addresses.length === 0) return ignored("no_address");
    const email = await this.email(id);
    if (!email) return ignored("too_large");
    const from = addressOf(text(email.from).slice(0, ADDRESS_MAX));
    if (from === null) return ignored("no_sender");

    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(isObject(email.headers) ? email.headers : {})) {
      if (typeof value === "string") headers[name.toLowerCase()] = value;
    }
    const files = list(email.attachments).filter(isObject).map((file): Listed => ({
      id: text(file.id),
      name: text(file.filename),
      size: typeof file.size === "number" && file.size > 0 ? file.size : 0,
    }));
    // Once, however many addresses the mail came for.
    let fetched: ReturnType<ResendInboundProvider["files"]> | undefined;

    const authenticated = isFromItsDomain(email.authentication);
    const messageId = MESSAGE_ID.test(text(email.message_id)) ? text(email.message_id) : null;
    const message: Omit<InboundMessage, "to"> = {
      channel: "EMAIL",
      // The Message-ID, so that one mail that came along two ways is taken once and
      // a later reply to it finds its task. Not of an unverified sender: that could
      // be a copied one, which would make the real mail look like a duplicate.
      externalId: authenticated && messageId ? messageId : id,
      from,
      fromName: senderName(text(headers.from).slice(0, 1000)),
      subject: text(email.subject),
      text: text(email.text) || htmlToText(text(email.html)),
      threadRef: headers["in-reply-to"] || headers["references"] || null,
      attachments: files.map(({ name, size }) => ({ name, size })),
      ...(files.length > 0 ? { fetchFiles: () => (fetched ??= this.files(id, files)) } : {}),
      authenticated,
      messageIdHeader: messageId,
      ...sentHow(headers),
      receivedAt: now,
    };
    return addresses.map((to) => ({ ...message, to }));
  }

  /**
   * The mail itself; null when it is over the size limit, which trying again would
   * not change. Pictures inside the HTML stay references, or they would count too.
   * https://resend.com/docs/api-reference/emails/retrieve-received-email
   */
  private email(id: string) {
    return this.get(`${API}/${id}?html_format=cid`);
  }

  /**
   * The files of a mail. One without content was not fetched: too large, or not at
   * a place we may fetch from. The task then says that it was not added.
   * https://resend.com/docs/api-reference/emails/list-received-email-attachments
   */
  private async files(id: string, listed: Listed[]): Promise<InboundMessage["attachments"]> {
    const answer = await this.get(`${API}/${id}/attachments?limit=${MAX_FILES}`);
    const places = new Map(
      list(answer?.data)
        .filter(isObject)
        .map((file) => [text(file.id), text(file.download_url)]),
    );
    const files: InboundMessage["attachments"] = [];
    let room = MAX_FILES_BYTES;
    // One after the other, so that no more than `room` is ever held.
    for (const { id: fileId, name, size } of listed) {
      const place = places.get(fileId);
      const max = Math.min(MAX_FILE_BYTES, room);
      if (size > max || !place || !mayFetch(place)) {
        files.push({ name, size });
        continue;
      }
      const content = await download(place, max);
      if (content === null) {
        // Larger than was announced.
        files.push({ name, size: MAX_FILE_BYTES + 1 });
        continue;
      }
      room -= content.byteLength;
      files.push({ name, size: content.byteLength, content });
    }
    return files;
  }

  /** An answer of the API; null when it is over the size limit. */
  private async get(url: string): Promise<Record<string, unknown> | null> {
    if (!this.apiKey) throw codedError("no_api_key", "RESEND_INBOUND_API_KEY is not set.");
    const response = await attempt(url, API_TIMEOUT_MS, { Authorization: `Bearer ${this.apiKey}` });
    let answer: unknown;
    try {
      const raw = await readLimited(response, MAX_EMAIL_BYTES);
      if (raw === null && response.ok) return null;
      answer = JSON.parse(raw ?? "");
    } catch {
      answer = null;
    }
    if (response.ok && isObject(answer)) return answer;
    // Such as "restricted_api_key", for a key that may only send.
    const name =
      (isObject(answer) && text(answer.name)) ||
      (response.ok ? "bad_answer" : `status_${response.status}`);
    throw codedError(name, `Resend answered ${response.status}.`);
  }
}

function ignored(why: string): [] {
  logFailure("inbound-email-ignored", codedError(why, "Not taken."));
  return [];
}

/**
 * The addresses of ours that a mail was sent to. Mail that a mailbox forwards by
 * itself still has the old address in `to`; ours is then in `received_for`.
 */
function ourAddresses(data: Record<string, unknown>): string[] {
  const all = [data.to, data.received_for, data.cc, data.bcc]
    .flatMap(list)
    .filter((one): one is string => typeof one === "string" && one.length <= ADDRESS_MAX)
    .filter((one) => tokenFromAddress(one) !== null || replyTargetOf(one) !== null)
    .map((one) => addressOf(one)!);
  return [...new Set(all)].slice(0, MAX_ADDRESSES);
}

/**
 * Whether the domain in From stands behind the mail: DMARC passed, which means
 * that SPF or DKIM passed for that same domain.
 *
 * Read only from `authentication`, which Resend's receiving server computes. An
 * Authentication-Results header is never looked at: the sender may have written it.
 * SPF or DKIM alone is not enough. SPF is about the envelope sender, which can be
 * another domain. DKIM is said to be about the From domain, but where DMARC did
 * not pass, the mail may have two From lines, and we could not tell which of them
 * was signed. No result, or any other word than "pass", is a no.
 */
const isFromItsDomain = (authentication: unknown): boolean =>
  isObject(authentication) && authentication.dmarc === "pass";

function mayFetch(place: string): boolean {
  const url = URL.canParse(place) ? new URL(place) : null;
  if (url?.origin === `https://${FILE_HOST}` && !url.username && !url.password) return true;
  // The name of the host, so that a change at Resend can be seen in the log.
  const host = (url?.hostname ?? "none").replace(/[^A-Za-z0-9]/g, "_").slice(0, 35);
  logFailure("inbound-file-not-fetched", codedError(`host_${host}`, "Not a host we fetch from."));
  return false;
}

/** A file, from an address that is signed itself, so without the key; null when over `max`. */
async function download(place: string, max: number): Promise<Uint8Array | null> {
  const response = await attempt(place, FILE_TIMEOUT_MS);
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw codedError(`file_status_${response.status}`, "A file could not be fetched.");
  }
  try {
    return await readLimitedBytes(response, max);
  } catch {
    throw codedError("file_broken_off", "A file could not be fetched.");
  }
}

async function attempt(url: string, timeout: number, headers: Record<string, string> = {}) {
  try {
    return await fetch(url, {
      headers: { "User-Agent": "open-task", ...headers },
      // Neither the key nor the request may be sent on to somewhere else.
      redirect: "error",
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw codedError("unreachable", "Resend could not be reached.");
  }
}
