// Correcting a person's name or email address (E11 S142). Here, with the unscoped
// client, because both belong to the user, not to a workspace. Every change takes
// the one asking and a membership of their workspace, and checks inside its own
// transaction that it is either their own or that they are an active Admin.
import type { Prisma, PrismaClient } from "../../generated/prisma/client";
import { defaultDbClient } from "../db";
import { codedError } from "../log";
import { cancelEmailChanges, serializable } from "./team-store";
import { isUsable } from "./usable";

type Tx = Prisma.TransactionClient;

export interface DetailsAsker {
  workspaceId: string;
  membershipId: string;
}

export type DetailsRefusal =
  /** Not their own, and the one asking is not an active Admin (any more). */
  | { status: "forbidden" }
  /** Not a team member of this workspace, or erased from it. */
  | { status: "not-found" }
  | { status: "deactivated" };

/** The person whose details may be changed, locked until the transaction ends. */
async function lockPerson(tx: Tx, asker: DetailsAsker, membershipId: string) {
  const { workspaceId } = asker;
  if (!isUsable(workspaceId) || !isUsable(asker.membershipId)) {
    return { status: "forbidden" } as const;
  }
  if (!isUsable(membershipId)) return { status: "not-found" } as const;
  const own = membershipId === asker.membershipId;
  const asking = await tx.membership.findFirst({
    where: { id: asker.membershipId, workspaceId, deactivatedAt: null },
    select: { role: true },
  });
  if (!asking || (!own && asking.role !== "ADMIN")) {
    return { status: "forbidden" } as const;
  }
  const found = await tx.membership.findFirst({
    // Client users correct their own details; nobody does it for them.
    where: { id: membershipId, workspaceId, ...(own ? {} : { role: { not: "CLIENT" } }) },
    select: { userId: true, deactivatedAt: true, workspace: { select: { name: true } } },
  });
  if (!found) return { status: "not-found" } as const;
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${found.userId} FOR UPDATE`;
  const user = await tx.user.findUniqueOrThrow({
    where: { id: found.userId },
    select: { id: true, name: true, email: true, erasedAt: true },
  });
  if (user.erasedAt) return { status: "not-found" } as const;
  if (found.deactivatedAt) return { status: "deactivated" } as const;
  return {
    status: "ok",
    user,
    businessName: found.workspace.name,
    asAdmin: asking.role === "ADMIN",
  } as const;
}

/** Still open: not used, not cancelled. */
const open = { consumedAt: null, cancelledAt: null } as const;

export type NameOutcome = DetailsRefusal | { status: "ok"; name: string };

/** Saves a checked name, and keeps the one before for a later erasure. */
export async function correctPersonName(
  asker: DetailsAsker,
  membershipId: string,
  name: string,
  db: PrismaClient = defaultDbClient(),
): Promise<NameOutcome> {
  return serializable(db, async (tx): Promise<NameOutcome> => {
    const person = await lockPerson(tx, asker, membershipId);
    if (person.status !== "ok") return person;
    const { user } = person;
    if (user.name === name) return { status: "ok", name };
    if (user.name !== null && user.name.trim() !== "") {
      const former = { userId: user.id, name: user.name };
      if ((await tx.formerDetail.count({ where: former })) === 0) {
        await tx.formerDetail.create({ data: former });
      }
    }
    await tx.user.update({ where: { id: user.id }, data: { name } });
    return { status: "ok", name };
  });
}

export type EmailChangeOutcome =
  | DetailsRefusal
  | {
      status: "ok";
      userId: string;
      currentEmail: string;
      businessName: string;
      /** The new address has an account: its link must not be sent to anyone. */
      inUse: boolean;
    }
  /** It is the address they have. */
  | { status: "same" }
  /** Somebody in this workspace has it. Said to an Admin only, who sees them anyway. */
  | { status: "taken"; name: string };

/** Records a new address that waits for its link, in place of any earlier one. */
export async function openEmailChange(
  asker: DetailsAsker,
  membershipId: string,
  change: { email: string; tokenHash: string; expires: Date },
  db: PrismaClient = defaultDbClient(),
): Promise<EmailChangeOutcome> {
  return serializable(db, async (tx): Promise<EmailChangeOutcome> => {
    const person = await lockPerson(tx, asker, membershipId);
    if (person.status !== "ok") return person;
    const { user, businessName, asAdmin } = person;
    if (user.email === change.email) return { status: "same" };
    const holder = await tx.user.findUnique({
      where: { email: change.email },
      select: { name: true, email: true, membership: { select: { workspaceId: true } } },
    });
    if (asAdmin && holder?.membership?.workspaceId === asker.workspaceId) {
      return { status: "taken", name: holder.name?.trim() || holder.email };
    }
    await cancelEmailChanges(tx, user.id);
    await tx.emailChange.create({ data: { userId: user.id, ...change } });
    return {
      status: "ok",
      userId: user.id,
      currentEmail: user.email,
      businessName,
      inUse: holder !== null,
    };
  });
}

export async function markEmailChangeFailed(
  tokenHash: string,
  db: PrismaClient = defaultDbClient(),
): Promise<void> {
  if (!isUsable(tokenHash)) return;
  await db.emailChange.updateMany({ where: { tokenHash }, data: { emailFailed: true } });
}

export type CancelChangeOutcome =
  | DetailsRefusal
  | { status: "ok"; email: string };

/** Keeps the address they have; the link stops working. Safe to repeat. */
export async function cancelEmailChange(
  asker: DetailsAsker,
  membershipId: string,
  db: PrismaClient = defaultDbClient(),
): Promise<CancelChangeOutcome> {
  return serializable(db, async (tx): Promise<CancelChangeOutcome> => {
    const person = await lockPerson(tx, asker, membershipId);
    if (person.status !== "ok") return person;
    await cancelEmailChanges(tx, person.user.id);
    return { status: "ok", email: person.user.email };
  });
}

export interface PendingEmail {
  membershipId: string;
  email: string;
  expires: Date;
  emailFailed: boolean;
}

/** New addresses that wait in one workspace, or for one person of it. */
export async function listPendingEmails(
  workspaceId: string,
  membershipId: string | null = null,
  db: PrismaClient = defaultDbClient(),
): Promise<PendingEmail[]> {
  if (!isUsable(workspaceId)) return [];
  if (membershipId !== null && !isUsable(membershipId)) return [];
  const rows = await db.emailChange.findMany({
    where: {
      ...open,
      expires: { gt: new Date() },
      user: {
        membership: {
          is: { workspaceId, deactivatedAt: null, ...(membershipId ? { id: membershipId } : {}) },
        },
      },
    },
    select: {
      email: true,
      expires: true,
      emailFailed: true,
      user: { select: { membership: { select: { id: true } } } },
    },
  });
  return rows.flatMap(({ user, ...row }) =>
    user.membership ? [{ membershipId: user.membership.id, ...row }] : [],
  );
}

/** The stored record of a link to a new address, and whether it could be used now. */
export async function findEmailChange(
  tokenHash: string,
  db: PrismaClient = defaultDbClient(),
) {
  if (!isUsable(tokenHash)) return null;
  const row = await db.emailChange.findUnique({
    where: { tokenHash },
    select: {
      email: true,
      expires: true,
      consumedAt: true,
      cancelledAt: true,
      userId: true,
      user: {
        select: {
          membership: {
            select: { deactivatedAt: true, workspace: { select: { name: true } } },
          },
        },
      },
    },
  });
  if (!row) return null;
  const { user, userId, ...change } = row;
  const holder = await db.user.findUnique({
    where: { email: change.email },
    select: { id: true },
  });
  return {
    ...change,
    businessName: user.membership?.workspace.name ?? null,
    active: user.membership?.deactivatedAt === null,
    inUse: holder !== null && holder.id !== userId,
  };
}

/**
 * Uses a link: from here on the person signs in with the new address, and only
 * with it. All or nothing; throws if the link cannot be used. The database
 * refuses an address that somebody got at the same moment.
 */
export async function completeEmailChange(
  tokenHash: string,
  db: PrismaClient = defaultDbClient(),
): Promise<void> {
  if (!isUsable(tokenHash)) throw codedError("LINK_UNAVAILABLE", "No link.");
  await serializable(db, async (tx) => {
    // First, and conditional: of several attempts, only one gets past here.
    const [change] = await tx.emailChange.updateManyAndReturn({
      where: { tokenHash, ...open, expires: { gt: new Date() } },
      data: { consumedAt: new Date() },
    });
    if (!change) throw codedError("LINK_UNAVAILABLE", "The link cannot be used.");
    const { userId, email } = change;
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    const user = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true, erasedAt: true, membership: true },
    });
    const { membership } = user;
    if (user.erasedAt || !membership || membership.deactivatedAt) {
      throw codedError("LINK_UNAVAILABLE", "The person may not sign in.");
    }
    const { workspaceId } = membership;
    const former = { userId, email: user.email };
    if ((await tx.formerDetail.count({ where: former })) === 0) {
      await tx.formerDetail.create({ data: former });
    }
    await tx.user.update({
      where: { id: userId },
      data: { email, emailVerified: new Date() },
    });
    await tx.session.deleteMany({ where: { userId } });
    await tx.verificationToken.deleteMany({
      where: { identifier: { in: [user.email, email] } },
    });
    // They are here already, under this address now.
    await tx.invitation.deleteMany({ where: { workspaceId, email, acceptedAt: null } });
    // What still waits to be sent, or to be sent again, goes where they read it.
    await tx.outboundEmail.updateMany({
      where: { workspaceId, to: user.email, status: { in: ["PENDING", "FAILED"] } },
      data: { to: email },
    });
    // A sender rule in their name: mail from the old address is not theirs any more.
    const rule = { workspaceId, kind: "EMAIL", membershipId: membership.id } as const;
    const known = await tx.allowedSender.count({
      where: { workspaceId, kind: "EMAIL", value: email },
    });
    if (known > 0) {
      await tx.allowedSender.deleteMany({ where: { ...rule, value: user.email } });
    } else {
      await tx.allowedSender.updateMany({
        where: { ...rule, value: user.email },
        data: { value: email },
      });
    }
  });
}

export interface FormerDetails {
  names: string[];
  /** Without those that belong to somebody else by now. */
  emails: string[];
}

/**
 * The names and addresses a person had before. An address that is somebody else's
 * account today, or that somebody is invited with, is left out: what is stored
 * under it may be theirs.
 */
export async function findFormerDetails(
  userId: string,
  db: Pick<Tx, "formerDetail" | "invitation" | "user"> = defaultDbClient(),
): Promise<FormerDetails> {
  if (!isUsable(userId)) return { names: [], emails: [] };
  const former = await db.formerDetail.findMany({
    where: { userId },
    select: { name: true, email: true },
  });
  const emails = former.flatMap(({ email }) => (email ? [email] : []));
  const [held, invited] = await Promise.all([
    db.user.findMany({ where: { email: { in: emails } }, select: { email: true } }),
    db.invitation.findMany({
      where: { email: { in: emails }, acceptedAt: null },
      select: { email: true },
    }),
  ]);
  const taken = new Set([...held, ...invited].map(({ email }) => email));
  return {
    names: former.flatMap(({ name }) => (name ? [name] : [])),
    emails: emails.filter((email) => !taken.has(email)),
  };
}
