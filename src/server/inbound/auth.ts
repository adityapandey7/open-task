import { createHash, timingSafeEqual } from "node:crypto";

const digest = (value: string) => createHash("sha256").update(value).digest();

/**
 * True when the Authorization header is `Bearer <INBOUND_SECRET>`. An unset or
 * empty secret never matches. Both sides are hashed so the compare is constant
 * time whatever the lengths (the same rule as the cron secret).
 */
export function isInboundAuthorized(
  authorization: string | null,
  secret: string | undefined = process.env.INBOUND_SECRET,
): boolean {
  if (!secret || !authorization) return false;
  const match = /^Bearer (.+)$/.exec(authorization);
  if (!match) return false;
  return timingSafeEqual(digest(match[1]), digest(secret));
}

/** The body of a request, or of an answer to one, as text; null when it is longer than `max` bytes. */
export async function readLimited(from: Request | Response, max: number): Promise<string | null> {
  return (await readLimitedBytes(from, max))?.toString("utf8") ?? null;
}

/** The same, as bytes. */
export async function readLimitedBytes(from: Request | Response, max: number): Promise<Buffer | null> {
  const declared = Number(from.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) return null;
  if (!from.body) return Buffer.alloc(0);
  const reader = from.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
