// What Meta's WhatsApp Cloud API sends to our webhook (E11 S98): its signature, the
// check it makes when the address is entered, people's messages and what became of
// ours. A message becomes the same `InboundMessage` as from the fake provider, so
// every rule of E10 S88 and S89 applies to it. Nothing here logs a number or a text.
// https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint
// https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages
import { createHmac, timingSafeEqual } from "node:crypto";
import { MAX_FILE_BYTES } from "../../lib/deliverable";
import type { InboundMessage } from "../../lib/inbound";
import { E164 } from "../../lib/phone";
import { madeUpFileName } from "../../lib/whatsapp-reply";
import { codedError, logFailure } from "../log";
import type { WhatsAppReport } from "../whatsapp";
import { GRAPH_URL, isObject, messageRef, textOf, withoutNumbers } from "../whatsapp/meta";
import { isInboundAuthorized } from "./auth";

/**
 * Whether Meta signed this body with our app's secret (`X-Hub-Signature-256`). An
 * unset or empty secret never matches.
 */
export function isSignedByMeta(
  signature: string | null,
  body: string,
  secret: string | undefined = process.env.WHATSAPP_APP_SECRET,
): boolean {
  const [, hex] = /^sha256=([0-9a-f]{64})$/i.exec(signature ?? "") ?? [];
  if (!secret || !hex) return false;
  const expected = createHmac("sha256", secret).update(body).digest();
  return timingSafeEqual(Buffer.from(hex, "hex"), expected);
}

/**
 * What to answer when Meta checks the address: its challenge, if it brought the
 * token we chose. Null for anything else; an unset token never matches.
 */
export function handshakeAnswer(
  query: URLSearchParams,
  token: string | undefined = process.env.WHATSAPP_VERIFY_TOKEN,
): string | null {
  // The same constant-time compare as for a bearer secret.
  const known = isInboundAuthorized(`Bearer ${query.get("hub.verify_token") ?? ""}`, token);
  return known && query.get("hub.mode") === "subscribe" ? query.get("hub.challenge") : null;
}

/** A photo or file of a message: only its name in Meta's store arrives with it. */
export interface MetaMedia {
  id: string;
  name: string;
}

export interface MetaPayload {
  messages: { message: InboundMessage; media: MetaMedia | null }[];
  reports: WhatsAppReport[];
}

const listOf = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter(isObject) : [];

/**
 * Everything in one webhook call that is about our number: Meta may put many
 * messages and statuses in one. What we do not know is left out, never an error,
 * or Meta would send the same call again for a week.
 */
export function readMetaPayload(
  body: unknown,
  now: Date,
  phoneNumberId: string | undefined = process.env.WHATSAPP_PHONE_NUMBER_ID,
): MetaPayload {
  const payload: MetaPayload = { messages: [], reports: [] };
  if (!phoneNumberId || !isObject(body)) return payload;
  for (const change of listOf(body.entry).flatMap((entry) => listOf(entry.changes))) {
    const { field, value } = change;
    if (field !== "messages" || !isObject(value) || !isObject(value.metadata)) continue;
    if (value.metadata.phone_number_id !== phoneNumberId) continue;
    for (const item of listOf(value.messages)) {
      const read = readMessage(item, now);
      if (read) payload.messages.push(read);
    }
    for (const item of listOf(value.statuses)) {
      const report = readStatus(item);
      if (report) payload.reports.push(report);
    }
  }
  return payload;
}

const MEDIA_TYPES = ["image", "document", "video", "audio"];

function readMessage(
  item: Record<string, unknown>,
  now: Date,
): MetaPayload["messages"][number] | null {
  const id = textOf(item.id);
  // The number without its plus sign. Missing for a person with a WhatsApp username
  // whom we have not written to lately: nobody we could recognise.
  const from = `+${textOf(item.from).replace(/^\+/, "")}`;
  if (id === "" || !E164.test(from) || item.group_id !== undefined) return null;
  const seconds = Number(textOf(item.timestamp));
  const sentAt = seconds > 0 && seconds < 1e11 ? new Date(seconds * 1000) : now;

  const type = textOf(item.type);
  const content = isObject(item[type]) ? item[type] : {};
  let text: string;
  let media: MetaMedia | null = null;
  if (type === "text") {
    text = textOf(content.body);
  } else if (type === "button") {
    text = textOf(content.text);
  } else if (type === "interactive") {
    const reply = content.button_reply ?? content.list_reply;
    if (!isObject(reply)) return null;
    text = textOf(reply.title);
  } else if (MEDIA_TYPES.includes(type)) {
    text = textOf(content.caption);
    media = {
      id: textOf(content.id),
      // Only a document has a name.
      name: textOf(content.filename).trim() || madeUpFileName(sentAt, textOf(content.mime_type)),
    };
  } else {
    // A sticker, a reaction, a place, a contact, or a kind that is new.
    return null;
  }
  // A forwarded message has a context too, but without an id.
  const quoted = isObject(item.context) ? textOf(item.context.id) : "";
  return {
    media,
    message: {
      channel: "WHATSAPP",
      externalId: messageRef(id),
      to: "",
      from,
      fromName: null,
      subject: "",
      text,
      threadRef: quoted === "" ? null : messageRef(quoted),
      attachments: media ? [{ name: media.name, size: 0 }] : [],
      // Meta has verified the sender's number, and signed that it did.
      authenticated: true,
      messageIdHeader: null,
      autoSubmitted: false,
      bulk: false,
      emptyReturnPath: false,
      ownNotification: false,
      receivedAt: sentAt,
    },
  };
}

function readStatus(item: Record<string, unknown>): WhatsAppReport | null {
  const id = textOf(item.id);
  if (id === "") return null;
  const report = { key: textOf(item.biz_opaque_callback_data), messageId: messageRef(id) };
  switch (item.status) {
    case "failed": {
      const [error = {}] = listOf(item.errors);
      const details = isObject(error.error_data) ? textOf(error.error_data.details) : "";
      const parts = [
        typeof error.code === "number" ? `${error.code}` : "",
        textOf(error.title),
        details,
      ].filter((part) => part !== "");
      return { ...report, failure: `Not delivered. ${withoutNumbers(parts.join(": "))}`.trim() };
    }
    case "sent":
    case "delivered":
    case "read":
      return { ...report, failure: null };
    default:
      return null;
  }
}

const INFO_TIMEOUT_MS = 10_000;
const FILE_TIMEOUT_MS = 30_000;
/** The one host of files in Meta's documentation. Our access token goes to no other. */
const MEDIA_HOST = "lookaside.fbsbx.com";

/**
 * Fetches a photo or file from Meta, but never more of it than an upload may have
 * (E02 S21); its type is checked when it is stored. Never throws: what could not be
 * fetched has no content, and S89 then says that it was not stored.
 */
export async function fetchMetaMedia(
  media: MetaMedia,
  accessToken: string | undefined = process.env.WHATSAPP_ACCESS_TOKEN,
): Promise<InboundMessage["attachments"][number]> {
  // Twice at most: the address works for five minutes, and Meta says to ask for a
  // new one when it does not.
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await download(media, accessToken ?? "");
    } catch (error) {
      if (attempt < 2) continue;
      logFailure("whatsapp-media-failed", error);
      return { name: media.name, size: 0 };
    }
  }
}

async function download(
  { id, name }: MetaMedia,
  accessToken: string,
): Promise<InboundMessage["attachments"][number]> {
  const get = async (url: string, timeout: number) => {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}`, "User-Agent": "open-task" },
      // Not even Meta may send the token on to somewhere else.
      redirect: "error",
      signal: AbortSignal.timeout(timeout),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw codedError(`http_${response.status}`, "Meta did not give the file.");
    }
    return response;
  };

  const info: unknown = await (
    await get(`${GRAPH_URL}/${encodeURIComponent(id)}`, INFO_TIMEOUT_MS)
  ).json();
  const url = URL.parse(isObject(info) ? textOf(info.url) : "");
  if (url?.protocol !== "https:" || url.host !== MEDIA_HOST) {
    throw codedError("media_host", "Meta named an address that is not in its documentation.");
  }
  const size = Number(isObject(info) ? info.file_size : 0) || 0;
  if (size > MAX_FILE_BYTES) return { name, size };

  const response = await get(url.href, FILE_TIMEOUT_MS);
  const chunks: Uint8Array[] = [];
  let read = 0;
  for await (const chunk of response.body ?? []) {
    read += chunk.byteLength;
    // More than was announced: stop, and it is refused for its size.
    if (read > MAX_FILE_BYTES) return { name, size: read };
    chunks.push(chunk);
  }
  return { name, size: read, content: new Uint8Array(Buffer.concat(chunks)) };
}
