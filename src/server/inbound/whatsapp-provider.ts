// The inbound WhatsApp adapter (E10 S88), like `provider.ts` for mail. A real
// provider (E11 S98) turns its own webhook body into the same channel-agnostic
// `InboundMessage`; everything after that is shared. The adapter is chosen by
// WHATSAPP_PROVIDER, as for sending; `fake` when it is not set.
import type { InboundMessage } from "../../lib/inbound";
import { parsePhone } from "../../lib/phone";
import { madeUpFileName } from "../../lib/whatsapp-reply";

export interface InboundWhatsAppProvider {
  /** The request body as JSON; null when it is not the shape this provider sends. */
  normalise(body: unknown, now: Date): InboundMessage | null;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The fake provider's JSON: `{ from, text?, messageId?, quotedMessageId?, to?,
 * media? }`. `from` is the sender's number (E.164, or what a person types);
 * `quotedMessageId` is the provider id of the message that was replied to, as
 * WhatsApp tells us. A `media` item is `{ mimeType?, name?, size?,
 * contentBase64? }` (E10 S89): the text is the caption; without content the file
 * is not attached, and one without a name gets a made-up one.
 */
export class FakeInboundWhatsAppProvider implements InboundWhatsAppProvider {
  normalise(body: unknown, now: Date): InboundMessage | null {
    if (!isObject(body)) return null;
    const parsed = parsePhone(body.from);
    if (parsed.status !== "ok") return null;
    for (const key of ["text", "messageId", "quotedMessageId", "to"]) {
      if (body[key] !== undefined && typeof body[key] !== "string") return null;
    }
    const messageId = typeof body.messageId === "string" ? body.messageId : "";
    // Photos and files (E10 S89). WhatsApp gives a photo no name, so one is made up.
    const attachments: InboundMessage["attachments"] = [];
    if (body.media !== undefined) {
      if (!Array.isArray(body.media)) return null;
      for (const [index, item] of body.media.entries()) {
        if (!isObject(item)) return null;
        if (item.name !== undefined && typeof item.name !== "string") return null;
        if (item.mimeType !== undefined && typeof item.mimeType !== "string") return null;
        if (item.size !== undefined && typeof item.size !== "number") return null;
        if (item.contentBase64 !== undefined && typeof item.contentBase64 !== "string") {
          return null;
        }
        const content =
          typeof item.contentBase64 === "string"
            ? new Uint8Array(Buffer.from(item.contentBase64, "base64"))
            : undefined;
        const name =
          typeof item.name === "string" && item.name.trim() !== ""
            ? item.name
            : madeUpFileName(now, typeof item.mimeType === "string" ? item.mimeType : "", index);
        attachments.push({
          name,
          size: content ? content.byteLength : typeof item.size === "number" ? item.size : 0,
          ...(content ? { content } : {}),
        });
      }
    }
    return {
      channel: "WHATSAPP",
      externalId: messageId === "" ? null : messageId,
      to: typeof body.to === "string" ? body.to : "",
      from: parsed.phone,
      fromName: null,
      subject: "",
      text: typeof body.text === "string" ? body.text : "",
      threadRef:
        typeof body.quotedMessageId === "string" && body.quotedMessageId !== ""
          ? body.quotedMessageId
          : null,
      attachments,
      // The provider has verified the sender's number.
      authenticated: true,
      messageIdHeader: null,
      autoSubmitted: false,
      bulk: false,
      emptyReturnPath: false,
      ownNotification: false,
      receivedAt: now,
    };
  }
}

/** The provider named by WHATSAPP_PROVIDER; `fake` when it is not set. */
export function createInboundWhatsAppProvider(
  name: string = process.env.WHATSAPP_PROVIDER ?? "fake",
): InboundWhatsAppProvider {
  if (name === "fake") return new FakeInboundWhatsAppProvider();
  throw new Error(`Unknown WHATSAPP_PROVIDER "${name}".`);
}
