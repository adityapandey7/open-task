// The inbound mail adapter (E10 S81), like src/server/email/provider.ts for
// outgoing mail. A real provider (E11 S97) turns its own webhook body into the
// same `InboundMessage`; everything after that is shared.
import { senderName } from "../../lib/email-task";
import {
  addressOf,
  htmlToText,
  NOTIFICATION_HEADER,
  type InboundMessage,
} from "../../lib/inbound";

export interface InboundEmailProvider {
  /** The request body as JSON; null when it is not the shape this provider sends. */
  normalise(body: unknown, now: Date): InboundMessage | null;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown): string | null =>
  typeof value === "string" ? value : null;

/**
 * The fake provider's JSON: `{ to, from, subject?, text?, html?, messageId?,
 * authenticated?, inReplyTo?, headers?, attachments? }`. `authenticated` is
 * true unless the test says otherwise. An attachment is `{ name, size?,
 * contentBase64? }`: without content it is not attached (E10 S82).
 */
export class FakeInboundProvider implements InboundEmailProvider {
  normalise(body: unknown, now: Date): InboundMessage | null {
    if (!isObject(body)) return null;
    const to = text(body.to);
    const fromRaw = text(body.from);
    if (to === null || fromRaw === null) return null;
    const from = addressOf(fromRaw);
    if (from === null) return null;
    for (const key of ["subject", "text", "html", "messageId", "inReplyTo"]) {
      if (body[key] !== undefined && text(body[key]) === null) return null;
    }
    if (body.authenticated !== undefined && typeof body.authenticated !== "boolean") {
      return null;
    }
    const headers: Record<string, string> = {};
    if (body.headers !== undefined) {
      if (!isObject(body.headers)) return null;
      for (const [name, value] of Object.entries(body.headers)) {
        if (typeof value !== "string") return null;
        headers[name.toLowerCase()] = value;
      }
    }
    const attachments: InboundMessage["attachments"] = [];
    if (body.attachments !== undefined) {
      if (!Array.isArray(body.attachments)) return null;
      for (const item of body.attachments) {
        if (!isObject(item) || typeof item.name !== "string") return null;
        if (item.contentBase64 !== undefined && typeof item.contentBase64 !== "string") {
          return null;
        }
        const content =
          typeof item.contentBase64 === "string"
            ? new Uint8Array(Buffer.from(item.contentBase64, "base64"))
            : undefined;
        attachments.push({
          name: item.name,
          // What the file really is when it came with the mail, else what was announced.
          size: content ? content.byteLength : typeof item.size === "number" ? item.size : 0,
          ...(content ? { content } : {}),
        });
      }
    }
    const auto = headers["auto-submitted"]?.trim().toLowerCase();
    const precedence = headers["precedence"]?.trim().toLowerCase();
    const returnPath = headers["return-path"]?.replace(/\s/g, "");
    const plain =
      text(body.text) ?? (text(body.html) !== null ? htmlToText(text(body.html)!) : "");
    return {
      channel: "EMAIL",
      externalId: text(body.messageId) || null,
      to,
      from,
      fromName: senderName(fromRaw),
      subject: text(body.subject) ?? "",
      text: plain,
      threadRef: text(body.inReplyTo) || headers["references"] || null,
      attachments,
      authenticated: body.authenticated !== false,
      messageIdHeader: headers["message-id"] ?? null,
      autoSubmitted: auto !== undefined && auto !== "" && auto !== "no",
      bulk: precedence === "bulk" || precedence === "list" || precedence === "junk",
      emptyReturnPath: returnPath !== undefined && (returnPath === "" || returnPath === "<>"),
      ownNotification: headers[NOTIFICATION_HEADER] !== undefined,
      receivedAt: now,
    };
  }
}

/** The provider named by INBOUND_PROVIDER; `fake` when it is not set. */
export function createInboundProvider(
  name: string = process.env.INBOUND_PROVIDER ?? "fake",
): InboundEmailProvider {
  if (name === "fake") return new FakeInboundProvider();
  throw new Error(`Unknown INBOUND_PROVIDER "${name}".`);
}
