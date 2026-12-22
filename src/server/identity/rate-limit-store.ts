// Counting requests (E01 S101). Here, with the unscoped client, because whoever
// asks for a sign-in link has no workspace yet.
import type { PrismaClient } from "../../generated/prisma/client";
import { defaultDbClient } from "../db";

/**
 * Counts one more request under `key` and returns how many that makes in its
 * window. One statement, so requests at the same moment are all counted. The
 * window starts at the first request and is not extended by later ones.
 */
export async function countHit(
  key: string,
  windowMs: number,
  now: Date,
  db: PrismaClient = defaultDbClient(),
): Promise<number> {
  const resetsAt = new Date(now.getTime() + windowMs);
  const [row] = await db.$queryRaw<{ hits: number }[]>`
    INSERT INTO rate_limits (key, hits, resets_at) VALUES (${key}, 1, ${resetsAt})
    ON CONFLICT (key) DO UPDATE SET
      hits = CASE WHEN rate_limits.resets_at <= ${now} THEN 1 ELSE rate_limits.hits + 1 END,
      resets_at = CASE WHEN rate_limits.resets_at <= ${now} THEN ${resetsAt} ELSE rate_limits.resets_at END
    RETURNING hits`;
  return row.hits;
}
