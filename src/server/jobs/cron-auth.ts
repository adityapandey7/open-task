import { createHash, timingSafeEqual } from "node:crypto";

const digest = (value: string) => createHash("sha256").update(value).digest();

/**
 * True when the Authorization header is `Bearer <CRON_SECRET>`. An unset or
 * empty secret never matches. Both sides are hashed so the compare is constant
 * time whatever the lengths.
 */
export function isCronAuthorized(
  authorization: string | null,
  secret: string | undefined = process.env.CRON_SECRET,
): boolean {
  if (!secret || !authorization) return false;
  const match = /^Bearer (.+)$/.exec(authorization);
  if (!match) return false;
  return timingSafeEqual(digest(match[1]), digest(secret));
}
