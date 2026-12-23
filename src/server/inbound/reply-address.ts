// The signed Reply-To address of a task notification (E10 S85), with the secret
// and domain read from the environment. The pure parts are in
// src/lib/reply-token.ts. No Next.js imports.
import { captureDomain } from "../../lib/capture";
import { addressOf } from "../../lib/inbound";
import {
  MAX_REPLY_NUMBER,
  replyAddress,
  signReplyToken,
  tokenFromReplyAddress,
  verifyReplyToken,
  type ReplyTarget,
} from "../../lib/reply-token";

/**
 * The key replies are signed with: REPLY_TOKEN_SECRET, else the app's own
 * AUTH_SECRET, else the inbound webhook secret. Empty when none is set, and then
 * no notification offers a reply and no reply address is accepted.
 */
export const replySecret = (): string =>
  process.env.REPLY_TOKEN_SECRET || process.env.AUTH_SECRET || process.env.INBOUND_SECRET || "";

const domain = () => captureDomain(process.env.INBOUND_EMAIL_DOMAIN);

const isReal = (provider: string | undefined) => (provider ?? "fake") !== "fake";

/**
 * Whether email really goes out while none can come in (E11 S96, S97): a reply
 * would be lost, so none is asked for. The same without a domain of our own, as a
 * reply would then go to the default one, which is not ours to receive at.
 */
const repliesWouldBeLost = () =>
  isReal(process.env.EMAIL_PROVIDER) &&
  !(isReal(process.env.INBOUND_PROVIDER) && process.env.INBOUND_EMAIL_DOMAIN);

/** The Reply-To address for a task, or null when replies are not set up. */
export function replyAddressFor(target: ReplyTarget): string | null {
  const secret = replySecret();
  if (!secret || target.number > MAX_REPLY_NUMBER || repliesWouldBeLost()) return null;
  return replyAddress(signReplyToken(secret, target), domain());
}

/** The domain a notification's Message-ID is made on. */
export const notificationDomain = domain;

/** The task a reply address names, if its signature holds; else null. */
export function replyTargetOf(to: string): ReplyTarget | null {
  const address = addressOf(to);
  if (!address) return null;
  const token = tokenFromReplyAddress(address);
  return token ? verifyReplyToken(replySecret(), token) : null;
}
