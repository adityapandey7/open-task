/**
 * The only templates that exist (S41, the three instant staff events of S60,
 * the daily digest of S61 and the two overdue alerts of S62); a real provider
 * needs each approved (E11).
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

/** Delivers one message, or rejects. */
export interface WhatsAppProvider {
  send(message: WhatsAppMessage): Promise<void>;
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

  async send({ to, template, params }: WhatsAppMessage): Promise<void> {
    if (this.failure !== null) throw new Error(this.failure);
    if (to === FAKE_FAILING_NUMBER) throw new Error("Number rejected");
    this.sent.push({ to, template, params: { ...params } });
  }
}

/** The provider named by WHATSAPP_PROVIDER; `fake` when it is not set. */
export function createWhatsAppProvider(
  name: string = process.env.WHATSAPP_PROVIDER ?? "fake",
): WhatsAppProvider {
  if (name === "fake") return new FakeWhatsAppProvider();
  throw new Error(`Unknown WHATSAPP_PROVIDER "${name}".`);
}
