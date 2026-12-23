// Real email through Resend (E11 S96): its HTTP API to send, and its signed
// webhook to hear afterwards that an email did not arrive.
// https://resend.com/docs/api-reference/emails/send-email
import { createHmac, timingSafeEqual } from "node:crypto";
import { codedError } from "../log";
import type { EmailMessage, EmailProvider } from "./provider";

const SEND_URL = "https://api.resend.com/emails";
const TIMEOUT_MS = 10_000;
const PAUSE_MS = 1_000;
/** The tag that brings our own key back in a webhook event. */
const KEY_TAG = "outbox";

/** Error texts may quote an address, which must not outlive an erasure request. */
const withoutAddresses = (text: string) => text.replace(/[^\s<>()"'`,:;]+@[^\s<>()"'`,:;]+/g, "[address]");

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === "string" ? value : "");

export interface ResendOptions {
  apiKey: string;
  /** "Open Task <tasks@example.com>", at a domain verified with Resend. */
  from: string;
  pauseMs?: number;
}

export class ResendEmailProvider implements EmailProvider {
  constructor(private readonly options: ResendOptions) {}

  async send(message: EmailMessage, key?: string): Promise<void> {
    const request = this.request(message, key);
    let failure = await attempt(request);
    // One more try, for a sign-in link that nothing else would send again. Only
    // with a key: Resend then sends once, also if the first try did arrive.
    if (failure?.passing && key) {
      await new Promise((resolve) => setTimeout(resolve, this.options.pauseMs ?? PAUSE_MS));
      failure = await attempt(request);
    }
    if (failure) throw failure.error;
  }

  private request({ to, subject, body, headers = {} }: EmailMessage, key?: string): RequestInit {
    const extra = Object.entries(headers);
    const replyTo = extra.find(([name]) => name.toLowerCase() === "reply-to")?.[1];
    const others = extra.filter(([name]) => name.toLowerCase() !== "reply-to");
    return {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.options.apiKey}`,
        "Content-Type": "application/json",
        "User-Agent": "open-task",
        ...(key ? { "Idempotency-Key": key } : {}),
      },
      // The same for every try of one key: Resend refuses a key with another body.
      body: JSON.stringify({
        from: this.options.from,
        to: [to],
        subject,
        text: body,
        ...(replyTo ? { reply_to: replyTo } : {}),
        ...(others.length > 0 ? { headers: Object.fromEntries(others) } : {}),
        ...(key ? { tags: [{ name: KEY_TAG, value: key }] } : {}),
      }),
    };
  }
}

/** `passing`: may well work a moment later. Null when the email was accepted. */
async function attempt(request: RequestInit): Promise<{ error: Error; passing: boolean } | null> {
  let response: Response;
  try {
    response = await fetch(SEND_URL, { ...request, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    return { error: codedError("unreachable", "Resend could not be reached."), passing: true };
  }
  if (response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  const answer: unknown = await response.json().catch(() => null);
  const name = (isObject(answer) && text(answer.name)) || "unknown";
  const reason = isObject(answer) ? withoutAddresses(text(answer.message)) : "";
  return {
    error: codedError(name, `Resend answered ${response.status} ${name}: ${reason}`),
    passing:
      response.status >= 500 ||
      name === "rate_limit_exceeded" ||
      name === "concurrent_idempotent_requests",
  };
}

/** How far a webhook's time may be from ours, so that an old one cannot be replayed. */
const TOLERANCE_SECONDS = 5 * 60;

/**
 * Whether a webhook body was signed by Resend with our secret ("whsec_…"). An
 * unset or empty secret never matches.
 * https://docs.svix.com/receiving/verifying-payloads/how-manual
 */
export function isSignedByResend(
  headers: Pick<Headers, "get">,
  body: string,
  secret: string | undefined = process.env.RESEND_WEBHOOK_SECRET,
  now: Date = new Date(),
): boolean {
  const id = headers.get("svix-id");
  const timestamp = headers.get("svix-timestamp");
  const signatures = headers.get("svix-signature");
  const key = Buffer.from(/^whsec_(.+)$/.exec(secret ?? "")?.[1] ?? "", "base64");
  if (key.length === 0 || !id || !timestamp || !signatures || !/^\d{1,12}$/.test(timestamp)) {
    return false;
  }
  if (Math.abs(now.getTime() / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return false;
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest();
  // Several while a secret is being replaced.
  return signatures.split(" ").some((entry) => {
    const [version, value = ""] = entry.split(",");
    const given = Buffer.from(value, "base64");
    return version === "v1" && given.length === expected.length && timingSafeEqual(given, expected);
  });
}

export interface Undelivered {
  /** The key the email was sent with. */
  key: string;
  reason: string;
}

/** The events that mean an accepted email did not arrive; null for any other. */
export function undeliveredEvent(event: unknown): Undelivered | null {
  if (!isObject(event) || !isObject(event.data)) return null;
  const { tags, bounce, failed } = event.data;
  const key = isObject(tags) ? text(tags[KEY_TAG]) : "";
  if (key === "") return null;
  const said = (...parts: unknown[]) =>
    withoutAddresses(parts.map(text).filter((part) => part !== "").join(": "));
  switch (event.type) {
    case "email.bounced": {
      const detail = isObject(bounce) ? said(bounce.type, bounce.subType, bounce.message) : "";
      return { key, reason: `Bounced. ${detail}`.trim() };
    }
    case "email.failed":
      return { key, reason: `Not sent. ${isObject(failed) ? said(failed.reason) : ""}`.trim() };
    case "email.suppressed":
      return { key, reason: "Not sent: the address bounced or complained before." };
    default:
      return null;
  }
}
