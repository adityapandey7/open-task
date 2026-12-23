// Clearing out what signing in and up leaves behind (E01 S103). Here, with the
// unscoped client: none of these rows belongs to a workspace.
import type { PrismaClient } from "../../generated/prisma/client";
import { LINK_KEEP_DAYS } from "../../lib/auth-prune";
import { defaultDbClient } from "../db";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Deletes sign-up requests (they hold a name and an address, often of someone
 * who never joined), sign-in links and links to a new address that ended a week ago or more, sessions
 * that have ended, and counts of requests a day after their window. A link that
 * was used ends at its expiry too, minutes later. Safe to repeat.
 */
export async function pruneAuthRecords(
  now: Date,
  db: PrismaClient = defaultDbClient(),
): Promise<void> {
  const ended = { expires: { lt: new Date(now.getTime() - LINK_KEEP_DAYS * DAY_MS) } };
  await db.signUpRequest.deleteMany({ where: ended });
  await db.verificationToken.deleteMany({ where: ended });
  await db.emailChange.deleteMany({ where: ended });
  await db.session.deleteMany({ where: { expires: { lt: now } } });
  await db.rateLimit.deleteMany({ where: { resetsAt: { lt: new Date(now.getTime() - DAY_MS) } } });
}
