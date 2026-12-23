// Storage for invitations and membership changes that reaches beyond one
// workspace's tables: users, sessions and sign-in links. Every membership query
// still names its workspace.
import { Prisma, type PrismaClient, type Role } from "../../generated/prisma/client";
import { defaultDbClient } from "../db";
import { codedError } from "../log";
import { claimUser, startSession, type NewSession } from "./sign-up-store";
import { isUsable } from "./usable";

const SENT_BY = {
  workspace: { select: { name: true } },
  invitedBy: { select: { user: { select: { name: true, email: true } } } },
  // Set for a client invitation only.
  client: { select: { name: true } },
} as const;

/** An invitation looked up by the hash of its link, before anyone has joined. */
export async function findInvitation(
  tokenHash: string,
  db: PrismaClient = defaultDbClient(),
) {
  if (!isUsable(tokenHash)) return null;
  const row = await db.invitation.findUnique({
    where: { tokenHash },
    select: {
      email: true,
      role: true,
      expires: true,
      acceptedAt: true,
      ...SENT_BY,
    },
  });
  if (!row) return null;
  const { workspace, invitedBy, client, ...invitation } = row;
  return {
    ...invitation,
    businessName: workspace.name,
    inviter: invitedBy.user,
    clientName: client?.name ?? null,
  };
}

/** Unexpired, unaccepted invitations for an address, in any workspace. */
export async function findPendingInvitations(
  email: string,
  db: PrismaClient = defaultDbClient(),
) {
  if (!isUsable(email)) return [];
  const rows = await db.invitation.findMany({
    where: { email, acceptedAt: null, expires: { gt: new Date() } },
    select: {
      id: true,
      role: true,
      expires: true,
      workspaceId: true,
      invitedById: true,
      tokenHash: true,
      ...SENT_BY,
    },
    orderBy: { createdAt: "desc" },
  });
  return rows.map(({ workspace, invitedBy, client, ...invitation }) => ({
    ...invitation,
    businessName: workspace.name,
    inviter: invitedBy.user,
    clientName: client?.name ?? null,
  }));
}

/**
 * Uses an invitation: marks it used, creates the account with the invited role
 * and signs it in, all or nothing. Throws if it is no longer usable.
 */
export async function completeInvitation(
  tokenHash: string,
  name: string,
  session: NewSession,
  db: PrismaClient = defaultDbClient(),
): Promise<void> {
  if (!isUsable(tokenHash)) throw codedError("LINK_UNAVAILABLE", "No link.");
  await db.$transaction(async (client) => {
    const tx = client as unknown as PrismaClient;
    // First, and conditional: of several attempts, only one gets past here.
    const [invitation] = await tx.invitation.updateManyAndReturn({
      where: { tokenHash, acceptedAt: null, expires: { gt: new Date() } },
      data: { acceptedAt: new Date() },
    });
    if (!invitation) {
      throw codedError("LINK_UNAVAILABLE", "The link cannot be used.");
    }
    const { email, workspaceId, role, clientId } = invitation;
    const userId = await claimUser(tx, { name, email });
    // A client invitation carries its company into the membership.
    await tx.membership.create({
      data: { workspaceId, userId, role, clientId },
    });
    await startSession(tx, userId, session);
  });
}

export type MembershipChange =
  | { kind: "role"; role: Role }
  | { kind: "deactivate" }
  | { kind: "reactivate" };

export type MembershipOutcome =
  | { status: "ok"; name: string | null; email: string; role: Role }
  /** The one asking is no longer an active Admin. */
  | { status: "forbidden" }
  /** Never in this workspace, or erased from it (S93). */
  | { status: "not-found" }
  /** A deactivated person's role stays as it was until they are back. */
  | { status: "deactivated" }
  /** The workspace would be left without an Admin. */
  | { status: "last-admin" };

const ATTEMPTS = 10;

// Retrying at once can lose again to a winner that has not finished committing.
const pause = (attempt: number) =>
  new Promise((resolve) =>
    setTimeout(resolve, attempt * (5 + Math.random() * 10)),
  );

/** Postgres gave up on one of two transactions that could not both be right. */
function isWriteConflict(error: unknown): boolean {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2034"
  ) {
    return true;
  }
  const cause = (error as { cause?: { kind?: unknown } } | null)?.cause;
  return cause?.kind === "TransactionWriteConflict";
}

/**
 * Changes someone's role or access. The checks and the change share one
 * serializable transaction, so two changes at once cannot both pass the
 * last-Admin check. Losing such a race starts again from the checks.
 */
export async function changeMembership(
  actor: { workspaceId: string; membershipId: string },
  membershipId: string,
  change: MembershipChange,
  db: PrismaClient = defaultDbClient(),
): Promise<MembershipOutcome> {
  const { workspaceId } = actor;
  if (!isUsable(workspaceId) || !isUsable(actor.membershipId)) {
    return { status: "forbidden" };
  }
  if (!isUsable(membershipId)) return { status: "not-found" };

  const apply = async (
    tx: Prisma.TransactionClient,
  ): Promise<MembershipOutcome> => {
    const activeAdmin = {
      workspaceId,
      role: "ADMIN",
      deactivatedAt: null,
    } as const;
    const asking = await tx.membership.findFirst({
      where: { ...activeAdmin, id: actor.membershipId },
      select: { id: true },
    });
    if (!asking) return { status: "forbidden" };

    const target = await tx.membership.findFirst({
      where: { id: membershipId, workspaceId, role: { not: "CLIENT" } },
      select: {
        role: true,
        deactivatedAt: true,
        userId: true,
        user: { select: { name: true, email: true, erasedAt: true } },
      },
    });
    // There is nobody left to let back in, or to count as an Admin.
    if (!target || target.user.erasedAt) return { status: "not-found" };
    const active = target.deactivatedAt === null;
    if (change.kind === "role" && !active) return { status: "deactivated" };
    const role = change.kind === "role" ? change.role : target.role;
    const { name, email } = target.user;
    const done = { status: "ok", name, email, role } as const;
    // Already so: nothing to write.
    if (change.kind === "deactivate" && !active) return done;
    if (change.kind === "reactivate" && active) return done;

    const losesAdmin =
      active &&
      target.role === "ADMIN" &&
      (change.kind === "deactivate" || role !== "ADMIN");
    if (losesAdmin) {
      const others = await tx.membership.count({
        where: { ...activeAdmin, id: { not: membershipId } },
      });
      if (others === 0) return { status: "last-admin" };
    }

    await tx.membership.update({
      where: { id: membershipId, workspaceId },
      data:
        change.kind === "role"
          ? { role }
          : { deactivatedAt: change.kind === "deactivate" ? new Date() : null },
    });
    if (change.kind === "deactivate" || losesAdmin) {
      // Invitations they sent die with their authority to invite; otherwise
      // one sent to a second address of theirs would let them back in.
      await tx.invitation.deleteMany({
        where: { workspaceId, invitedById: membershipId, acceptedAt: null },
      });
    }
    if (target.role === "MANAGER" && role !== "MANAGER") {
      // Otherwise a later promotion would silently bring back their clients.
      await tx.clientManager.deleteMany({
        where: { workspaceId, membershipId },
      });
    }
    if (change.kind !== "role") {
      // Ends access now, and on the way back too: nothing from before the
      // deactivation may come back to life.
      await tx.session.deleteMany({ where: { userId: target.userId } });
      await tx.verificationToken.deleteMany({
        where: { identifier: target.user.email },
      });
      await cancelEmailChanges(tx, target.userId);
    }
    return done;
  };

  return serializable(db, apply);
}

/** Stops the link to a new address that this person has not used yet (E11 S142). */
export async function cancelEmailChanges(
  tx: Pick<Prisma.TransactionClient, "emailChange">,
  userId: string,
): Promise<void> {
  if (!isUsable(userId)) return;
  await tx.emailChange.updateMany({
    where: { userId, consumedAt: null, cancelledAt: null },
    data: { cancelledAt: new Date() },
  });
}

/** Runs `apply` in a serializable transaction, again if it loses a race. */
export async function serializable<T>(
  db: PrismaClient,
  apply: (tx: Prisma.TransactionClient) => Promise<T>,
  /** Longer than Prisma's 5 s default, for a transaction that rewrites many rows (E11 S93). */
  timeout?: number,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      // maxWait: under load a transaction queues for a connection; wait longer
      // than Prisma's 2 s default, as `forWorkspace().transaction` does (S123).
      return await db.$transaction(apply, {
        isolationLevel: "Serializable",
        maxWait: 10_000,
        ...(timeout ? { timeout } : {}),
      });
    } catch (error) {
      if (attempt === ATTEMPTS || !isWriteConflict(error)) throw error;
      await pause(attempt);
    }
  }
}

export type ClientUserOutcome =
  | { status: "ok"; name: string | null; email: string }
  /** The one asking is not an active Admin or Manager of that company. */
  | { status: "denied" }
  /** No such client user in that company. */
  | { status: "not-found" };

/**
 * Deactivates or reactivates one client user of one company, for an active
 * Admin or an active Manager assigned to that company. The checks and the
 * change share one transaction, so someone who loses the right at the same
 * moment changes nothing. Deactivating also ends every session at once.
 */
export async function changeClientUser(
  actor: { workspaceId: string; membershipId: string },
  clientId: string,
  membershipId: string,
  change: "deactivate" | "reactivate",
  db: PrismaClient = defaultDbClient(),
): Promise<ClientUserOutcome> {
  const { workspaceId } = actor;
  if (!isUsable(workspaceId) || !isUsable(actor.membershipId)) {
    return { status: "denied" };
  }
  if (!isUsable(clientId)) return { status: "denied" };
  if (!isUsable(membershipId)) return { status: "not-found" };
  return serializable(db, async (tx): Promise<ClientUserOutcome> => {
    const asking = await tx.membership.findFirst({
      where: { id: actor.membershipId, workspaceId, deactivatedAt: null },
      select: { role: true },
    });
    const assigned =
      asking?.role === "MANAGER" &&
      (await tx.clientManager.count({
        where: { workspaceId, clientId, membershipId: actor.membershipId },
      })) > 0;
    if (!asking || (asking.role !== "ADMIN" && !assigned)) {
      return { status: "denied" };
    }

    const target = await tx.membership.findFirst({
      where: { id: membershipId, workspaceId, role: "CLIENT", clientId },
      select: {
        deactivatedAt: true,
        userId: true,
        user: { select: { name: true, email: true, erasedAt: true } },
      },
    });
    if (!target || target.user.erasedAt) return { status: "not-found" };
    const { name, email } = target.user;
    const done = { status: "ok", name, email } as const;
    const active = target.deactivatedAt === null;
    // Already so: nothing to write.
    if ((change === "deactivate") === !active) return done;

    await tx.membership.update({
      where: { id: membershipId, workspaceId },
      data: { deactivatedAt: change === "deactivate" ? new Date() : null },
    });
    if (change === "deactivate") {
      // Invitations they sent die with their authority to invite.
      await tx.invitation.deleteMany({
        where: { workspaceId, invitedById: membershipId, acceptedAt: null },
      });
    }
    // Ends access now, and on the way back too: nothing from before the
    // deactivation may come back to life.
    await tx.session.deleteMany({ where: { userId: target.userId } });
    await tx.verificationToken.deleteMany({
      where: { identifier: target.user.email },
    });
    await cancelEmailChanges(tx, target.userId);
    return done;
  });
}
