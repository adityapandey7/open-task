// Storage for self-serve sign-up. It is here, with the unscoped client, because
// there is no workspace to scope by until this has created one.
import type { PrismaClient } from "../../generated/prisma/client";
import type { SignUpDetails } from "../../lib/sign-up";
import { defaultDbClient } from "../db";
import { codedError } from "../log";
import { inTransaction } from "./auth-store";
import { recordTermsAcceptance } from "./consent-store";
import { isUsable } from "./usable";

export type AccountState = "none" | "active" | "deactivated";

/**
 * Whether this address already belongs to a workspace. Always exactly one
 * statement, so that timing says little about the answer.
 */
export async function findAccountState(
  email: string,
  db: PrismaClient = defaultDbClient(),
): Promise<AccountState> {
  if (!isUsable(email)) return "none";
  const membership = await db.membership.findFirst({
    where: { user: { is: { email } } },
    select: { deactivatedAt: true },
  });
  if (!membership) return "none";
  return membership.deactivatedAt === null ? "active" : "deactivated";
}

export async function createSignUpRequest(
  { businessName, name, email }: SignUpDetails,
  {
    tokenHash,
    expires,
    termsVersion,
  }: { tokenHash: string; expires: Date; termsVersion: number },
  db: PrismaClient = defaultDbClient(),
): Promise<void> {
  await db.signUpRequest.create({
    data: { tokenHash, expires, termsVersion, businessName, name, email },
  });
}

export async function findSignUpRequest(
  tokenHash: string,
  db: PrismaClient = defaultDbClient(),
) {
  if (!isUsable(tokenHash)) return null;
  return db.signUpRequest.findUnique({ where: { tokenHash } });
}

/**
 * The user record for someone about to get their first membership. One without a
 * membership is reused. Must run inside a transaction.
 */
export async function claimUser(
  tx: PrismaClient,
  { name, email }: { name: string; email: string },
): Promise<string> {
  if (!isUsable(email)) throw codedError("NO_ADDRESS", "No address.");
  const existing = await tx.user.findUnique({
    where: { email },
    select: { id: true, membership: { select: { id: true } } },
  });
  // The unique index on memberships.user_id enforces this against races.
  if (existing?.membership) {
    throw codedError("ACCOUNT_EXISTS", "The address already has a workspace.");
  }

  const person = { name, emailVerified: new Date() };
  if (existing) {
    await tx.user.update({ where: { id: existing.id }, data: person });
    // Sessions left from an earlier membership would come back to life.
    await tx.session.deleteMany({ where: { userId: existing.id } });
    return existing.id;
  }
  const { id } = await tx.user.create({
    data: { email, ...person },
    select: { id: true },
  });
  return id;
}

/** Creates the workspace with this person as its Admin. Needs a transaction. */
export async function createWorkspaceWithAdmin(
  tx: PrismaClient,
  { businessName, name, email }: SignUpDetails,
): Promise<{ userId: string; workspaceId: string }> {
  const userId = await claimUser(tx, { name, email });
  const { id: workspaceId } = await tx.workspace.create({
    data: { name: businessName },
    select: { id: true },
  });
  await tx.membership.create({
    data: { workspaceId, userId, role: "ADMIN" },
  });
  return { userId, workspaceId };
}

/**
 * Uses a sign-up request: marks it used, creates the account and signs it in,
 * all or nothing. Throws if the request is no longer usable or anything fails.
 */
export async function completeSignUp(
  tokenHash: string,
  session: NewSession,
  db: PrismaClient = defaultDbClient(),
): Promise<void> {
  if (!isUsable(tokenHash)) throw codedError("LINK_UNAVAILABLE", "No link.");
  await inTransaction(db, async (tx) => {
    // First, and conditional: of several attempts, only one gets past here.
    const [request] = await tx.signUpRequest.updateManyAndReturn({
      where: { tokenHash, consumedAt: null, expires: { gt: new Date() } },
      data: { consumedAt: new Date() },
    });
    if (!request) {
      throw codedError("LINK_UNAVAILABLE", "The link cannot be used.");
    }
    const { userId } = await createWorkspaceWithAdmin(tx, request);
    // Agreed to on the form (S102), and theirs now that the address is proven.
    if (request.termsVersion !== null) {
      await recordTermsAcceptance(
        tx,
        userId,
        request.termsVersion,
        request.createdAt,
      );
    }
    await startSession(tx, userId, session);
  });
}

export interface NewSession {
  sessionToken: string;
  expires: Date;
  /** The browser's previous session, ended when another account takes over. */
  replaces?: string;
}

export async function startSession(
  tx: PrismaClient,
  userId: string,
  { sessionToken, expires, replaces }: NewSession,
): Promise<void> {
  if (isUsable(replaces)) {
    await tx.session.deleteMany({ where: { sessionToken: replaces } });
  }
  await tx.session.create({ data: { sessionToken, expires, userId } });
}
