// Deleting a whole workspace (E11 S145). Here, with the unscoped client: it also
// takes the accounts of its people and the outbox rows, and what stays of it, the
// row in workspace_deletions, belongs to no workspace.
//
// All records go in one transaction, so a run that is stopped has deleted either
// nothing or everything but the files; those are listed on the row and deleted
// after it. Planning, cancelling, reminding and deleting each lock the row first,
// so a cancellation and the deletion cannot both win.
import type { Prisma, PrismaClient } from "../../generated/prisma/client";
import {
  cancelledMail,
  DAY_MS,
  DELETION_MAIL_JOB,
  deletedMail,
  deletionDue,
  deletionMailPrefix,
  dueAfterReminder,
  isWorkspaceName,
  plannedMail,
  reminderMail,
} from "../../lib/workspace-deletion";
import { defaultDbClient } from "../db";
import { enqueueJobs } from "../jobs";
import { isUsable } from "./usable";

type Tx = Prisma.TransactionClient;

/**
 * Every table that holds rows of one workspace, in the order in which they can be
 * deleted: what points at a row goes before it. A new one must be added; a test
 * compares this with the registry in src/server/data/models.ts.
 */
export const DELETION_ORDER = [
  "OutboundEmail",
  "OutboundWhatsApp",
  "ScheduledJob",
  "ActivityEntry",
  "CommentMention",
  "Comment",
  "ApprovalLinkToken",
  "ApprovalMessage",
  "Approval",
  "Notification",
  "NotificationPreference",
  "ModeNotice",
  "SavedView",
  "WorkspaceExport",
  "DataRequest",
  "ImportRow",
  "ImportBatch",
  "RecurrenceRun",
  "CustomFieldValue",
  "CustomFieldOption",
  "CustomField",
  "ChecklistItem",
  "TaskWatcher",
  "TaskTag",
  "Tag",
  "Deliverable",
  "InboundMessage",
  "AllowedSender",
  "CaptureAddress",
  "Task",
  "TaskStatus",
  "RecurrenceRule",
  "Project",
  "ClientManager",
  "Invitation",
  "Membership",
  "ClientCompany",
  "Workspace",
] as const satisfies readonly Prisma.ModelName[];

/** Those without a foreign key: a request that was still running may add one later. */
const OUTBOX = ["OutboundEmail", "OutboundWhatsApp", "ScheduledJob"] as const;

interface Deletable {
  deleteMany(args: { where: { id: string } | { workspaceId: string } }): Promise<unknown>;
}

async function deleteRows(
  db: Tx,
  models: readonly (typeof DELETION_ORDER)[number][],
  workspaceId: string,
) {
  for (const model of models) {
    const name = `${model[0].toLowerCase()}${model.slice(1)}` as keyof Tx;
    const where = model === "Workspace" ? { id: workspaceId } : { workspaceId };
    await (db[name] as unknown as Deletable).deleteMany({ where });
  }
}

/** Waits for whoever changes this deletion, and keeps others out until the end. */
async function lockDeletion(tx: Tx, workspaceId: string) {
  await tx.$queryRaw`SELECT id FROM workspace_deletions WHERE workspace_id = ${workspaceId} FOR UPDATE`;
  return tx.workspaceDeletion.findUnique({ where: { workspaceId } });
}

const nameOf = (user: { name: string | null; email: string } | undefined) =>
  user ? user.name?.trim() || user.email : "An Admin";

async function memberName(db: Tx, workspaceId: string, membershipId: string | null) {
  if (membershipId === null) return nameOf(undefined);
  const found = await db.membership.findFirst({
    where: { id: membershipId, workspaceId },
    select: { user: { select: { name: true, email: true } } },
  });
  return nameOf(found?.user);
}

/** An email to every active Admin, sent by a job each, saved with the caller's change. */
async function mailAdmins(
  tx: Tx,
  workspaceId: string,
  to: string[],
  mail: { subject: string; body: string },
  now: Date,
  /** Without the workspace an email is deleted after a week, like a sign-in email. */
  { withWorkspace = true } = {},
) {
  const rows = await tx.outboundEmail.createManyAndReturn({
    data: to.map((address) => ({
      to: address,
      ...mail,
      workspaceId: withWorkspace ? workspaceId : null,
    })),
    select: { id: true },
  });
  await enqueueJobs(
    rows.map(({ id }) => ({
      kind: DELETION_MAIL_JOB,
      dedupeKey: `${deletionMailPrefix(workspaceId)}${id}`,
      runAt: now,
      payload: { emailId: id },
    })),
    tx,
  );
}

async function adminAddresses(tx: Tx, workspaceId: string) {
  const admins = await tx.membership.findMany({
    where: { workspaceId, role: "ADMIN", deactivatedAt: null },
    select: { user: { select: { email: true } } },
    orderBy: { id: "asc" },
  });
  return admins.map(({ user }) => user.email);
}

export interface DeletionAsker {
  workspaceId: string;
  membershipId: string;
}

export interface PlannedDeletion {
  dueAt: Date;
  plannedAt: Date;
  /** The Admin who asked. */
  plannedBy: string;
}

/** The deletion this workspace waits for, or null. */
export async function findPlannedDeletion(
  workspaceId: string,
  db: PrismaClient = defaultDbClient(),
): Promise<PlannedDeletion | null> {
  if (!isUsable(workspaceId)) return null;
  const row = await db.workspaceDeletion.findUnique({ where: { workspaceId } });
  if (!row || row.deletedAt) return null;
  const plannedBy = await memberName(db, workspaceId, row.plannedById);
  return { dueAt: row.dueAt, plannedAt: row.plannedAt, plannedBy };
}

/** How many accounts would go: of the team, and of client users. */
export async function countAccounts(
  workspaceId: string,
  db: PrismaClient = defaultDbClient(),
): Promise<{ team: number; clients: number }> {
  if (!isUsable(workspaceId)) return { team: 0, clients: 0 };
  const of = (role: Prisma.MembershipWhereInput["role"]) =>
    db.membership.count({ where: { workspaceId, role, user: { erasedAt: null } } });
  const [team, clients] = await Promise.all([of({ not: "CLIENT" }), of("CLIENT")]);
  return { team, clients };
}

/** The active Admin who asks, and their workspace; null for anyone else. */
async function askingAdmin(tx: Tx, asker: DeletionAsker) {
  if (!isUsable(asker.workspaceId) || !isUsable(asker.membershipId)) return null;
  return tx.membership.findFirst({
    where: {
      id: asker.membershipId,
      workspaceId: asker.workspaceId,
      role: "ADMIN",
      deactivatedAt: null,
    },
    select: {
      user: { select: { name: true, email: true } },
      workspace: { select: { name: true } },
    },
  });
}

export type PlanOutcome =
  | { status: "forbidden" }
  | { status: "wrong-name" }
  /** `planned`: by this call. `already`: another Admin was first, and their date holds. */
  | { status: "planned" | "already"; dueAt: Date };

/** Sets the date, if the name was typed exactly. */
export async function planDeletion(
  asker: DeletionAsker,
  typedName: unknown,
  { now, link }: { now: Date; link: string },
  db: PrismaClient = defaultDbClient(),
): Promise<PlanOutcome> {
  return db.$transaction(async (tx): Promise<PlanOutcome> => {
    const admin = await askingAdmin(tx, asker);
    if (!admin) return { status: "forbidden" };
    const { workspaceId } = asker;
    const { name } = admin.workspace;
    if (!isWorkspaceName(typedName, name)) return { status: "wrong-name" };
    const dueAt = deletionDue(now);
    const { count } = await tx.workspaceDeletion.createMany({
      data: [{ workspaceId, plannedById: asker.membershipId, plannedAt: now, dueAt }],
      skipDuplicates: true,
    });
    if (count === 0) {
      const first = await tx.workspaceDeletion.findUniqueOrThrow({ where: { workspaceId } });
      return { status: "already", dueAt: first.dueAt };
    }
    const mail = plannedMail(name, nameOf(admin.user), dueAt, link);
    await mailAdmins(tx, workspaceId, await adminAddresses(tx, workspaceId), mail, now);
    return { status: "planned", dueAt };
  });
}

export type CancelOutcome =
  | { status: "forbidden" }
  | { status: "cancelled" }
  /** Nothing was planned: another Admin was quicker. */
  | { status: "none" };

export async function cancelDeletion(
  asker: DeletionAsker,
  now: Date,
  db: PrismaClient = defaultDbClient(),
): Promise<CancelOutcome> {
  if (!isUsable(asker.workspaceId)) return { status: "forbidden" };
  return db.$transaction(async (tx): Promise<CancelOutcome> => {
    const { workspaceId } = asker;
    // Before looking at the Admin: a deletion that is running takes them away.
    const row = await lockDeletion(tx, workspaceId);
    const admin = await askingAdmin(tx, asker);
    if (!admin) return { status: "forbidden" };
    // Deleted already, and back with a backup: it is deleted again within minutes.
    if (!row || row.deletedAt) return { status: "none" };
    await tx.workspaceDeletion.delete({ where: { workspaceId } });
    const mail = cancelledMail(admin.workspace.name, nameOf(admin.user));
    await mailAdmins(tx, workspaceId, await adminAddresses(tx, workspaceId), mail, now);
    return { status: "cancelled" };
  });
}

/** Sends the one reminder, if it is time and it has not gone out. */
export async function remindOfDeletion(
  workspaceId: string,
  { now, link }: { now: Date; link: string },
  db: PrismaClient = defaultDbClient(),
): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const row = await lockDeletion(tx, workspaceId);
    if (!row || row.deletedAt || row.remindedAt) return false;
    if (row.dueAt.getTime() - DAY_MS > now.getTime()) return false;
    const workspace = await tx.workspace.findUnique({ where: { id: workspaceId } });
    if (!workspace) return false;
    const dueAt = dueAfterReminder(row.dueAt, now);
    await tx.workspaceDeletion.update({
      where: { workspaceId },
      data: { remindedAt: now, dueAt },
    });
    const mail = reminderMail(workspace.name, dueAt, link);
    await mailAdmins(tx, workspaceId, await adminAddresses(tx, workspaceId), mail, now);
    return true;
  });
}

/** Everything of these accounts that names no workspace. The accounts go last. */
async function deleteAccounts(tx: Tx, userIds: string[]) {
  const users = await tx.user.findMany({
    where: { id: { in: userIds } },
    select: {
      email: true,
      emailChanges: { select: { email: true } },
      formerDetails: { select: { email: true } },
    },
  });
  const addresses = new Set<string>();
  for (const { email, emailChanges, formerDetails } of users) {
    addresses.add(email);
    for (const other of [...emailChanges, ...formerDetails]) {
      if (other.email !== null) addresses.add(other.email);
    }
  }
  // Sessions, waiting and former addresses go with the user.
  await tx.user.deleteMany({ where: { id: { in: userIds } } });
  // An address they once had or wanted may be somebody else's.
  const others = await tx.user.findMany({
    where: { email: { in: [...addresses] } },
    select: { email: true },
  });
  for (const { email } of others) addresses.delete(email);
  const gone = [...addresses];
  await tx.verificationToken.deleteMany({ where: { identifier: { in: gone } } });
  await tx.signUpRequest.deleteMany({ where: { email: { in: gone } } });
  await tx.outboundEmail.deleteMany({ where: { workspaceId: null, to: { in: gone } } });
}

async function storedFiles(tx: Tx, workspaceId: string) {
  const query = {
    where: { workspaceId, storageKey: { not: null } },
    select: { storageKey: true },
  };
  const rows = [
    ...(await tx.deliverable.findMany(query)),
    ...(await tx.workspaceExport.findMany(query)),
    ...(await tx.dataRequest.findMany(query)),
  ];
  return rows.flatMap(({ storageKey }) => storageKey ?? []);
}

/** Below the lease of a job (5 minutes), so that two runs never overlap. */
const DELETE_TIMEOUT_MS = 4 * 60_000;

/**
 * Deletes every record of a workspace whose time has come; false if it has not. A
 * deleted workspace that is there again came back with a backup: it is deleted
 * once more, without an email.
 */
export async function deleteWorkspaceRecords(
  workspaceId: string,
  now: Date,
  db: PrismaClient = defaultDbClient(),
): Promise<boolean> {
  if (!isUsable(workspaceId)) return false;
  return db.$transaction(
    async (tx) => {
      const row = await lockDeletion(tx, workspaceId);
      if (!row || (!row.deletedAt && (!row.remindedAt || row.dueAt > now))) return false;
      // Waits for changes that are being saved; later ones find no workspace.
      await tx.$queryRaw`SELECT id FROM workspaces WHERE id = ${workspaceId} FOR UPDATE`;
      const workspace = await tx.workspace.findUnique({ where: { id: workspaceId } });
      if (!workspace) return false;

      const admins = await adminAddresses(tx, workspaceId);
      const plannedBy = await memberName(tx, workspaceId, row.plannedById);
      const people = await tx.membership.findMany({
        where: { workspaceId },
        select: { userId: true },
      });
      const files = await storedFiles(tx, workspaceId);

      // The activity log refuses to lose entries in any other transaction.
      await tx.$executeRaw`SELECT set_config('opentask.workspace_deletion', ${workspaceId}, true)`;
      await deleteRows(tx, DELETION_ORDER, workspaceId);
      await deleteAccounts(tx, people.map(({ userId }) => userId));
      await tx.workspaceDeletion.update({
        where: { workspaceId },
        data: {
          deletedAt: row.deletedAt ?? now,
          plannedById: null,
          filesLeft: [...new Set([...row.filesLeft, ...files])],
        },
      });
      if (!row.deletedAt) {
        const mail = deletedMail(workspace.name, plannedBy, row.plannedAt, now);
        await mailAdmins(tx, workspaceId, admins, mail, now, { withWorkspace: false });
      }
      return true;
    },
    { maxWait: 10_000, timeout: DELETE_TIMEOUT_MS },
  );
}

/** The files of a deleted workspace that are still there. */
export async function filesLeft(
  workspaceId: string,
  db: PrismaClient = defaultDbClient(),
): Promise<string[]> {
  const row = await db.workspaceDeletion.findUnique({ where: { workspaceId } });
  return row?.deletedAt ? row.filesLeft : [];
}

export async function setFilesLeft(
  workspaceId: string,
  keys: string[],
  db: PrismaClient = defaultDbClient(),
): Promise<void> {
  await db.workspaceDeletion.updateMany({
    where: { workspaceId, deletedAt: { not: null } },
    data: { filesLeft: keys },
  });
}

/** Takes away what a request that was still running wrote about a deleted workspace. */
export async function deleteLeftovers(
  workspaceId: string,
  db: PrismaClient = defaultDbClient(),
): Promise<void> {
  const row = await db.workspaceDeletion.findUnique({ where: { workspaceId } });
  if (!row?.deletedAt) return;
  if ((await db.workspace.count({ where: { id: workspaceId } })) > 0) return;
  await deleteRows(db, OUTBOX, workspaceId);
}
