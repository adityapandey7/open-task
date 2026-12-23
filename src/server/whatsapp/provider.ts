import { randomUUID } from "node:crypto";
import { MetaWhatsAppProvider } from "./meta";

/**
 * The only templates that exist (S41, the three instant staff events of S60,
 * the daily digest of S61 and the two overdue alerts of S62); a real provider
 * needs each approved (E11). Their texts at Meta are in templates.ts.
 */
export const WHATSAPP_TEMPLATES = [
  "approval_request",
  "approval_reminder",
  "task_assigned",
  "task_mentioned",
  "approval_decided",
  "daily_digest",
  "overdue_owner",
  "overdue_manager",
  /** One reminder per task, with a reply hint; replies are read (E10 S87, S88). */
  "task_due_reminder",
  /**
   * The one reply the system ever sends to a registered number: "send the task
   * ID" (E10 S88). Free text inside the 24-hour window the person's own message
   * opened, so a real provider needs no approval for it; the words are fixed here.
   */
  "task_id_request",
  /**
   * The one short reply when a photo or file on a matched task breaks the upload
   * rules (E10 S89); free text in the same 24-hour window, no approval needed.
   */
  "photo_not_added",
] as const;
export type WhatsAppTemplate = (typeof WHATSAPP_TEMPLATES)[number];

export function isWhatsAppTemplate(value: unknown): value is WhatsAppTemplate {
  return (
    typeof value === "string" &&
    (WHATSAPP_TEMPLATES as readonly string[]).includes(value)
  );
}

export interface WhatsAppMessage {
  /** E.164 number. Never log it. */
  to: string;
  template: WhatsAppTemplate;
  params: Record<string, string>;
}

/** What a provider says of a message it accepted. */
export interface WhatsAppReceipt {
  /** The provider's id for the message; a reply that quotes it carries this id. */
  messageId?: string;
}

/** Delivers one message, or rejects (with `UnclearDelivery` when it cannot tell). */
export interface WhatsAppProvider {
  /** `key`: names this one try, for a provider that later reports how it ended. */
  send(message: WhatsAppMessage, key?: string): Promise<WhatsAppReceipt | void>;
}

/**
 * The fake refuses this reserved number, as a gateway that rejects it would. It
 * lets a production-build e2e force one failure without a hook.
 */
export const FAKE_FAILING_NUMBER = "+10000000000";

/** Keeps messages in memory. Opens no connections. */
export class FakeWhatsAppProvider implements WhatsAppProvider {
  readonly sent: WhatsAppMessage[] = [];
  private failure: string | null = null;

  /** Makes every send fail with this message until `recover()`. */
  failWith(message: string): void {
    this.failure = message;
  }

  recover(): void {
    this.failure = null;
  }

  async send({ to, template, params }: WhatsAppMessage): Promise<WhatsAppReceipt> {
    if (this.failure !== null) throw new Error(this.failure);
    if (to === FAKE_FAILING_NUMBER) throw new Error("Number rejected");
    this.sent.push({ to, template, params: { ...params } });
    // Unique and unguessable, like a real provider's id ("wamid.<...>").
    return { messageId: `wamid.fake-${randomUUID()}` };
  }
}

/** The provider named by WHATSAPP_PROVIDER; `fake` when it is not set. */
export function createWhatsAppProvider(
  name: string = process.env.WHATSAPP_PROVIDER ?? "fake",
): WhatsAppProvider {
  if (name === "fake") return new FakeWhatsAppProvider();
  if (name === "meta") {
    const { WHATSAPP_ACCESS_TOKEN: accessToken, WHATSAPP_PHONE_NUMBER_ID: phoneNumberId } =
      process.env;
    if (!accessToken || !phoneNumberId) {
      throw new Error(
        'WHATSAPP_PROVIDER "meta" needs WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID.',
      );
    }
    return new MetaWhatsAppProvider({ accessToken, phoneNumberId });
  }
  throw new Error(`Unknown WHATSAPP_PROVIDER "${name}".`);
}
