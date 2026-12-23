// Real WhatsApp through Meta's own Cloud API (E11 S98): sending. What Meta tells
// us afterwards arrives at the webhook, see ../inbound/whatsapp-meta.ts.
// https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages
import { createHash } from "node:crypto";
import { codedError } from "../log";
import type { WhatsAppMessage, WhatsAppProvider, WhatsAppReceipt } from "./provider";
import { metaContent } from "./templates";

/**
 * Thrown when nobody can say whether the message was sent. It must not be tried
 * again by itself: the person could get it twice. The webhook may still tell.
 */
export class UnclearDelivery extends Error {
  readonly code = "unclear";
}

/** A version works for at least two years; v27.0 is of November 2026. */
export const GRAPH_URL = "https://graph.facebook.com/v27.0";
const TIMEOUT_MS = 10_000;
const PAUSE_MS = 1_000;

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export const textOf = (value: unknown) => (typeof value === "string" ? value : "");

/** Error texts may quote a number, which must not outlive an erasure request. */
export const withoutNumbers = (text: string) => text.replace(/\+?\d{7,}/g, "[number]");

/**
 * Meta's id of a message, as we keep it. The id itself holds the person's phone
 * number, only base64-encoded, so a hash is stored. The id that a reply quotes
 * gives the same hash.
 */
export const messageRef = (id: string) =>
  `meta:${createHash("sha256").update(id).digest("hex")}`;

export interface MetaOptions {
  accessToken: string;
  /** Meta's id of our number, not the number itself. */
  phoneNumberId: string;
  pauseMs?: number;
}

export class MetaWhatsAppProvider implements WhatsAppProvider {
  constructor(private readonly options: MetaOptions) {}

  async send({ to, template, params }: WhatsAppMessage, key?: string): Promise<WhatsAppReceipt> {
    const { accessToken, phoneNumberId, pauseMs = PAUSE_MS } = this.options;
    const attempt = () =>
      post(`${GRAPH_URL}/${phoneNumberId}/messages`, accessToken, {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        // With the plus sign: without it Meta puts our own country code in front.
        to,
        ...metaContent(template, params),
        // Comes back with every status of this message.
        ...(key ? { biz_opaque_callback_data: key } : {}),
      });
    let result = await attempt();
    // One more try, but only when it is certain that nothing was sent: Meta has no
    // key that would stop a second message.
    if ("error" in result && result.again) {
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
      result = await attempt();
    }
    if ("error" in result) throw result.error;
    return result.id === "" ? {} : { messageId: messageRef(result.id) };
  }
}

/** The connection was never made, so nothing can have been sent. */
const NOT_CONNECTED = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);
/** Too many messages at once: for the app, the account, the number or this person. */
const THROTTLED = new Set([4, 80007, 130429, 131056]);

/** `again`: nothing was sent, and it may well work a moment later. */
type Attempt = { id: string } | { error: Error; again: boolean };

async function post(url: string, accessToken: string, body: unknown): Promise<Attempt> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        "User-Agent": "open-task",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    if (isObject(cause) && NOT_CONNECTED.has(textOf(cause.code))) {
      return { error: codedError("unreachable", "WhatsApp could not be reached."), again: true };
    }
    return { error: new UnclearDelivery("WhatsApp did not answer."), again: false };
  }
  const answer: unknown = await response.json().catch(() => null);
  if (response.ok) {
    const [first] = isObject(answer) && Array.isArray(answer.messages) ? answer.messages : [];
    return { id: isObject(first) ? textOf(first.id) : "" };
  }
  const refusal = isObject(answer) && isObject(answer.error) ? answer.error : {};
  const code = typeof refusal.code === "number" ? refusal.code : null;
  // A server error without a reason, or with "1" (possibly a server error), does
  // not say that the message was not sent.
  if (response.status >= 500 && (code === null || code === 1)) {
    return { error: new UnclearDelivery(`WhatsApp answered ${response.status}.`), again: false };
  }
  const details = isObject(refusal.error_data) ? textOf(refusal.error_data.details) : "";
  const reason = [textOf(refusal.message), details].filter((part) => part !== "").join(" ");
  return {
    error: codedError(
      `meta_${code ?? response.status}`,
      // Meta may quote the token when it is malformed.
      `WhatsApp answered ${response.status}: ${withoutNumbers(reason.replaceAll(accessToken, "[token]"))}`,
    ),
    again: code !== null && THROTTLED.has(code),
  };
}
