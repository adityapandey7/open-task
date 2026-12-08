export interface EmailMessage {
  to: string;
  subject: string;
  body: string;
}

/** Delivers one message, or rejects. */
export interface EmailProvider {
  send(message: EmailMessage): Promise<void>;
}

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
