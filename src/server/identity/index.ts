// The only unscoped lookup path: who someone is, before a workspace is known.
// Nothing here may return another workspace's data to a caller.
import type { PrismaClient, Role } from "../../generated/prisma/client";
import { defaultDbClient } from "../db";
import { isUsable } from "./usable";

export { createAuthAdapter, inTransaction } from "./auth-store";
export { findApprovalLink } from "./approval-link-store";
export { findCaptureAddress } from "./capture-address-store";
export { findOwnConsent, updateOwnConsent } from "./profile-store";
export {
  countQueuedWhatsApp,
  findNoticeAcceptance,
  listWhatsAppChoices,
  recordNoticeAcceptance,
  type NoticeAcceptance,
  type RecordOutcome,
} from "./consent-store";
export * from "./auth-prune-store";
export * from "./details-store";
export * from "./data-request-store";
export * from "./rate-limit-store";
export * from "./sign-up-store";
export * from "./team-store";
export * from "./workspace-deletion-store";

export type IdentityDb = PrismaClient;

export function identityDb(client?: PrismaClient): PrismaClient {
  return client ?? defaultDbClient();
}

export interface Actor {
  userId: string;
  email: string;
  name: string | null;
  membershipId: string;
  workspaceId: string;
  role: Role;
  /** The client company of a client user (role CLIENT); null for everyone else. */
  clientId: string | null;
}

/** The actor for a user with an active membership, otherwise null. */
export async function findActiveActor(
  by: { userId: string } | { email: string },
  db: PrismaClient = defaultDbClient(),
): Promise<Actor | null> {
  const value = "userId" in by ? by.userId : by.email;
  if (!isUsable(value)) return null;
  const user = await db.user.findUnique({
    where: "userId" in by ? { id: value } : { email: value },
    include: { membership: true },
  });
  const membership = user?.membership;
  if (!user || !membership || membership.deactivatedAt !== null) return null;
  return {
    userId: user.id,
    email: user.email,
    name: user.name,
    membershipId: membership.id,
    workspaceId: membership.workspaceId,
    role: membership.role,
    clientId: membership.clientId,
  };
}

/**
 * Whether this address may sign in. Always exactly one statement, whether the
 * address is active, deactivated, without a membership or unknown, so that
 * timing says little about which. (Loading the user and then the membership
 * would take an extra statement only for addresses that exist.)
 */
export async function hasActiveMembership(
  email: string,
  db: PrismaClient = defaultDbClient(),
): Promise<boolean> {
  if (!isUsable(email)) return false;
  const membership = await db.membership.findFirst({
    where: { deactivatedAt: null, user: { is: { email } } },
    select: { id: true },
  });
  return membership !== null;
}

/**
 * Ends a session. Throws if the database cannot, so that nobody is told they
 * signed out while their session still works. A missing session is not an error.
 */
export async function deleteSession(
  sessionToken: string,
  db: PrismaClient = defaultDbClient(),
): Promise<void> {
  // Prisma drops `undefined` from a filter, which would delete every session.
  if (!isUsable(sessionToken)) return;
  await db.session.deleteMany({ where: { sessionToken } });
}

/** The stored record of a sign-in link, looked up by the hash of its token. */
export async function findSignInLink(
  tokenHash: string,
  db: PrismaClient = defaultDbClient(),
) {
  if (!isUsable(tokenHash)) return null;
  return db.verificationToken.findUnique({ where: { token: tokenHash } });
}
