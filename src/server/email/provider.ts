export interface EmailMessage {
  to: string;
  subject: string;
  body: string;
}

/** Delivers one message, or rejects. */
export interface EmailProvider {
  send(message: EmailMessage): Promise<void>;
}

/**
 * The fake refuses mail to this reserved domain, as a mailbox that bounces
 * would. It lets a production-build e2e force one failure without a hook.
 */
export const FAKE_FAILING_DOMAIN = "@fail.invalid";

/** Keeps messages in memory. Opens no connections. */
export class FakeEmailProvider implements EmailProvider {
  readonly sent: EmailMessage[] = [];
  private failure: string | null = null;

  /** Makes every send fail with this message until `recover()`. */
  failWith(message: string): void {
    this.failure = message;
  }

  recover(): void {
    this.failure = null;
  }

  async send({ to, subject, body }: EmailMessage): Promise<void> {
    if (this.failure !== null) throw new Error(this.failure);
    if (to.toLowerCase().endsWith(FAKE_FAILING_DOMAIN)) {
      throw new Error("Mailbox not accepting mail");
    }
    this.sent.push({ to, subject, body });
  }
}

/** The provider named by EMAIL_PROVIDER; `fake` when it is not set. */
export function createEmailProvider(
  name: string = process.env.EMAIL_PROVIDER ?? "fake",
): EmailProvider {
  if (name === "fake") return new FakeEmailProvider();
  throw new Error(`Unknown EMAIL_PROVIDER "${name}".`);
}
