// What a personal data request (E11 S93) reaches beyond one workspace's tables:
// the person's account, sessions, sign-in links, consent history and the outbox.
// Here, with the unscoped client, because those belong to the user and to the
// system, not to a workspace. Every query that touches a workspace's rows names
// the workspace, and every function takes the Admin's membership and re-checks
// that they are an active Admin of it, inside the transaction.
//
// An erasure is one serializable transaction: it either does every step or none.
// The activity log's trigger allows only a redaction of text, and only in a
// transaction that sets `opentask.erasure` (see the data_requests migration).
// ConsentRecord is never read for writing here: it is append-only evidence and
// an erasure leaves it alone.
import type { Prisma, PrismaClient, Role } from "../../generated/prisma/client";
import {
  emptySummary,
  ERASED_NAME,
  erasedEmail,
  REDACTED_TEXT,
  summaryText,
  WRITTEN_FIELDS,
  type AccessTable,
  type Eraser,
  type ErasureSummary,
} from "../../lib/data-requests";
import { EMAIL_CHANGE_SUBJECTS } from "../../lib/email-change";
import { hashSender } from "../../lib/inbound";
import { defaultDbClient } from "../db";
import { gatherAboutMember, gatherSentEmails } from "./access-copy-store";
import { findFormerDetails } from "./details-store";
import { serializable } from "./team-store";
import { isUsable } from "./usable";

/** The steps of an erasure, in order: where a failure is said to have stopped. */
export type ErasureStep = "account" | "comments" | "records";

/** A step failed: the transaction was rolled back, so nothing was changed. */
export class ErasureStepError extends Error {
  constructor(
    readonly step: ErasureStep | "other",
    cause: unknown,
  ) {
    super(`Erasure stopped at ${step}.`, { cause });
    this.name = "ErasureStepError";
  }
}

export interface ErasureHooks {
  /** For tests: runs before each step; throwing from it fails that step. */
  beforeStep?: (step: ErasureStep) => void | Promise<void>;
}

export type ErasureOutcome =
  | { status: "done"; summary: ErasureSummary }
  /** It had been done before (the request is DONE, or the person is erased already). */
  | { status: "already" }
  /** The Admin is not an active Admin of the workspace (any more). */
  | { status: "forbidden" }
  /** No such person or request in this workspace. */
  | { status: "not-found" }
  | { status: "self" }
  | { status: "last-admin" };

interface Asker {
  workspaceId: string;
  membershipId: string;
}

type Tx = Prisma.TransactionClient;

const activeAdmin = (tx: Tx, asker: Asker) =>
  tx.membership.findFirst({
    where: {
      id: asker.membershipId,
      workspaceId: asker.workspaceId,
      role: "ADMIN",
      deactivatedAt: null,
    },
    select: { id: true },
  });

/** Whether this person is the only active Admin left. */
async function isLastAdmin(
  tx: Tx,
  workspaceId: string,
  member: { id: string; role: Role; deactivatedAt: Date | null },
) {
  if (member.role !== "ADMIN" || member.deactivatedAt !== null) return false;
  const others = await tx.membership.count({
    where: { workspaceId, role: "ADMIN", deactivatedAt: null, id: { not: member.id } },
  });
  return others === 0;
}

export type PreviewOutcome =
  | { status: "ok"; counts: ErasurePreviewCounts }
  | { status: "forbidden" }
  | { status: "not-found" }
  | { status: "self" }
  | { status: "last-admin" };

export interface ErasurePreviewCounts {
  comments: number;
  descriptions: number;
  notifications: number;
  sessions: number;
  tasks: number;
  history: number;
}

/**
 * Tasks whose current description is the person's: the newest description entry in
 * the log is theirs. A task made from an email (E10 S82) is logged under its
 * owner, but the words are the sender's, so an EMAIL entry is nobody's here
 * (src/server/work/message-eraser.ts clears those for the sender).
 */
const DESCRIPTIONS_OF = `
  FROM tasks t
  WHERE t.workspace_id = $1
    AND t.description <> ''
    AND (
      SELECT CASE WHEN a.source = 'EMAIL' THEN NULL ELSE a.actor_id END FROM activity_entries a
      WHERE a.workspace_id = t.workspace_id AND a.entity_type = 'task'
        AND a.entity_id = t.id AND a.field = 'description'
      ORDER BY a.created_at DESC, a.sequence DESC LIMIT 1
    ) = $2`;

/** The check on the start screen: who may be erased, and how much it would change. Writes nothing. */
export async function previewErasure(
  asker: Asker,
  membershipId: string,
  db: PrismaClient = defaultDbClient(),
): Promise<PreviewOutcome> {
  const { workspaceId } = asker;
  if (!isUsable(workspaceId) || !isUsable(asker.membershipId)) return { status: "forbidden" };
  if (!isUsable(membershipId)) return { status: "not-found" };
  const [admin, member] = await Promise.all([
    activeAdmin(db, asker),
    db.membership.findFirst({
      where: { id: membershipId, workspaceId },
      select: { id: true, role: true, deactivatedAt: true, userId: true },
    }),
  ]);
  if (!admin) return { status: "forbidden" };
  if (!member) return { status: "not-found" };
  if (await isLastAdmin(db, workspaceId, member)) return { status: "last-admin" };
  if (member.id === asker.membershipId) return { status: "self" };
  const [comments, descriptions, notifications, sessions, tasks, history] = await Promise.all([
    db.comment.count({ where: { workspaceId, authorId: member.id, body: { not: REDACTED_TEXT } } }),
    db.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n ${DESCRIPTIONS_OF}`, workspaceId, member.id),
    db.notification.count({ where: { workspaceId, recipientId: member.id } }),
    db.session.count({ where: { userId: member.userId } }),
    db.task.count({
      where: { workspaceId, OR: [{ ownerId: member.id }, { assignedById: member.id }] },
    }),
    db.activityEntry.count({ where: { workspaceId, actorId: member.id } }),
  ]);
  return {
    status: "ok",
    counts: {
      comments,
      descriptions: Number(descriptions[0]?.n ?? 0),
      notifications,
      sessions,
      tasks,
      history,
    },
  };
}

/** The person's current email, for the typed confirmation. Null if not in this workspace. */
export async function subjectEmail(
  workspaceId: string,
  membershipId: string,
  db: PrismaClient = defaultDbClient(),
): Promise<string | null> {
  if (!isUsable(workspaceId) || !isUsable(membershipId)) return null;
  const found = await db.membership.findFirst({
    where: { id: membershipId, workspaceId },
    select: { user: { select: { email: true } } },
  });
  return found?.user.email ?? null;
}

export interface EraseInput {
  asker: Asker;
  requestId: string;
  membershipId: string;
  now: Date;
  erasers?: readonly Eraser[];
  hooks?: ErasureHooks;
}

/**
 * Carries out an erasure request, all or nothing. The checks (an active Admin,
 * not the person themself, not the last Admin) and the steps share one
 * serializable transaction, so two changes at once cannot both pass the
 * last-Admin check. Running it again for a request that is done changes nothing.
 * A failing step rolls everything back and throws ErasureStepError.
 */
export async function eraseMember(
  input: EraseInput,
  db: PrismaClient = defaultDbClient(),
): Promise<ErasureOutcome> {
  const { asker, requestId, membershipId, now } = input;
  const { workspaceId } = asker;
  if (!isUsable(workspaceId) || !isUsable(asker.membershipId)) return { status: "forbidden" };
  if (!isUsable(requestId) || !isUsable(membershipId)) return { status: "not-found" };
  return serializable(
    db,
    async (tx): Promise<ErasureOutcome> => {
      // Only this transaction, and only the log's text, may change (the trigger checks).
      await tx.$queryRaw`SELECT set_config('opentask.erasure', 'on', true)`;
      if (!(await activeAdmin(tx, asker))) return { status: "forbidden" };
      const request = await tx.dataRequest.findFirst({
        where: { id: requestId, workspaceId, kind: "ERASURE", subjectMembershipId: membershipId },
        select: { id: true, status: true },
      });
      const member = await tx.membership.findFirst({
        where: { id: membershipId, workspaceId },
        select: {
          id: true,
          role: true,
          deactivatedAt: true,
          user: { select: { id: true, email: true, name: true, phone: true, erasedAt: true } },
        },
      });
      if (!request || !member) return { status: "not-found" };
      if (request.status === "DONE" || member.user.erasedAt !== null) return { status: "already" };
      if (await isLastAdmin(tx, workspaceId, member)) return { status: "last-admin" };
      if (member.id === asker.membershipId) return { status: "self" };
      // Two erasures of one person at once: the second waits here, then finds it done.
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${member.user.id} FOR UPDATE`;

      const summary = emptySummary();
      const { user } = member;
      const former = await findFormerDetails(user.id, tx);
      const addresses = [user.email, ...former.emails];
      const step = async <T>(name: ErasureStep, run: () => Promise<T>): Promise<T> => {
        try {
          await input.hooks?.beforeStep?.(name);
          return await run();
        } catch (error) {
          throw new ErasureStepError(name, error);
        }
      };

      await step("account", async () => {
        summary.removed.sessions = (await tx.session.deleteMany({ where: { userId: user.id } })).count;
        await tx.verificationToken.deleteMany({ where: { identifier: { in: addresses } } });
        // New addresses they asked for (S142), with the emails sent there; then those
        // and the former names and addresses themselves.
        await tx.$executeRaw`
          DELETE FROM outbound_emails m USING email_changes c
           WHERE c.user_id = ${user.id} AND m."to" = c.email AND m.workspace_id IS NULL
             AND m.subject = ANY(${EMAIL_CHANGE_SUBJECTS}::text[])`;
        await tx.emailChange.deleteMany({ where: { userId: user.id } });
        await tx.formerDetail.deleteMany({ where: { userId: user.id } });
        await tx.user.update({
          where: { id: user.id },
          data: {
            name: ERASED_NAME,
            email: erasedEmail(user.id),
            phone: null,
            whatsappOptInAt: null,
            whatsappOptOutAt: null,
            whatsappRepliesReviewedAt: null,
            emailVerified: null,
            erasedAt: now,
          },
        });
        // Access ended; a deactivated person keeps the date they were deactivated.
        await tx.membership.update({
          where: { id: member.id },
          data: { deactivatedAt: member.deactivatedAt ?? now },
        });
        summary.removed.whatsapp = (
          await tx.outboundWhatsApp.updateMany({
            where: { userId: user.id, status: { in: ["PENDING", "FAILED"] } },
            data: { status: "SKIPPED", lastError: "Person erased" },
          })
        ).count;
        summary.removed.notifications = (
          await tx.notification.deleteMany({ where: { workspaceId, recipientId: member.id } })
        ).count;
        await tx.approvalLinkToken.updateMany({
          where: { workspaceId, membershipId: member.id, revokedAt: null },
          data: { revokedAt: now },
        });
        // Invitations they sent die with their authority to invite.
        summary.removed.invitations += (
          await tx.invitation.deleteMany({
            where: { workspaceId, invitedById: member.id, acceptedAt: null },
          })
        ).count;
      });

      await step("comments", async () => {
        summary.removed.comments = (
          await tx.comment.updateMany({
            where: { workspaceId, authorId: member.id, body: { not: REDACTED_TEXT } },
            data: { body: REDACTED_TEXT },
          })
        ).count;
        // A stale edit form must not write the old text back: the version moves on.
        summary.removed.descriptions = await tx.$executeRawUnsafe(
          `UPDATE tasks SET description = '', version = version + 1 WHERE id IN (SELECT t.id ${DESCRIPTIONS_OF})`,
          workspaceId,
          member.id,
        );
        summary.removed.history = await tx.$executeRawUnsafe(
          `UPDATE activity_entries
             SET old_value = CASE WHEN old_value IS NULL THEN NULL ELSE $3 END,
                 new_value = CASE WHEN new_value IS NULL THEN NULL ELSE $3 END
           WHERE workspace_id = $1 AND actor_id = $2
             AND field = ANY($4::text[])
             AND NOT (field = 'description' AND source = 'EMAIL')
             AND ((old_value IS NOT NULL AND old_value <> $3) OR (new_value IS NOT NULL AND new_value <> $3))`,
          workspaceId,
          member.id,
          REDACTED_TEXT,
          [...WRITTEN_FIELDS],
        );
        summary.removed.approvalNotes = (
          await tx.approval.updateMany({
            where: { workspaceId, decidedById: member.id, note: { not: null }, NOT: { note: REDACTED_TEXT } },
            data: { note: REDACTED_TEXT },
          })
        ).count;
      });

      await step("records", async () => {
        // Accepted invitations carry the address they were sent to.
        const invitations = await tx.invitation.findMany({
          where: { workspaceId, email: { in: addresses } },
          select: { id: true },
        });
        for (const invitation of invitations) {
          await tx.invitation.update({
            where: { id: invitation.id },
            data: { email: erasedEmail(invitation.id) },
          });
        }
        summary.removed.invitations += invitations.length;
        summary.removed.emails = await clearOutboundEmail(tx, addresses, erasedEmail(user.id));
        summary.removed.cells = await clearImportCells(tx, workspaceId, [
          ...addresses,
          user.name,
          ...former.names,
          user.phone,
        ]);
        for (const eraser of input.erasers ?? []) {
          const count = await eraser.erase({
            tx,
            workspaceId,
            membershipId: member.id,
            userId: user.id,
            email: user.email,
            name: user.name,
            phone: user.phone,
            former,
            now,
          });
          summary.extra.push({ key: eraser.key, label: eraser.label, count });
        }
      });

      // What stays, counted after the steps (the comments by others that mention them).
      const [tasks, history, mentions, files] = await Promise.all([
        tx.task.count({
          where: { workspaceId, OR: [{ ownerId: member.id }, { assignedById: member.id }] },
        }),
        tx.activityEntry.count({ where: { workspaceId, actorId: member.id } }),
        tx.commentMention.count({
          where: { workspaceId, membershipId: member.id, comment: { authorId: { not: member.id } } },
        }),
        tx.deliverable.findMany({
          where: { workspaceId, addedById: member.id, kind: "FILE", fileName: { not: null } },
          select: { fileName: true },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          take: 200,
        }),
      ]);
      summary.kept = {
        tasks,
        history,
        mentions,
        files: [...new Set(files.map((f) => f.fileName as string))],
      };
      const { count } = await tx.dataRequest.updateMany({
        where: { id: request.id, workspaceId, status: { in: ["PREPARING", "FAILED"] } },
        data: { status: "DONE", failure: null, finishedAt: now, summary: summaryText(summary) },
      });
      if (count !== 1) throw new ErasureStepError("other", new Error("The request is not open."));
      return { status: "done", summary };
    },
    60_000,
  );
}

/**
 * Takes the addresses out of the sent-email records, also out of what the mail
 * provider answered; whatever was still queued is skipped.
 */
async function clearOutboundEmail(tx: Tx, emails: string[], replacement: string): Promise<number> {
  return tx.$executeRaw`
    UPDATE outbound_emails
       SET "to" = ${replacement}, subject = ${REDACTED_TEXT}, body = ${REDACTED_TEXT},
           last_error = NULL,
           status = CASE WHEN status IN ('PENDING', 'FAILED') THEN 'SKIPPED'::"EmailStatus" ELSE status END
     WHERE "to" = ANY(${emails}::text[])`;
}

/** Empties the cells of imported rows that are exactly the person's email, name or phone. */
async function clearImportCells(
  tx: Tx,
  workspaceId: string,
  values: (string | null)[],
): Promise<number> {
  const needles = [
    ...new Set(values.flatMap((v) => (v && v.trim() !== "" ? [v.trim().toLowerCase()] : []))),
  ];
  if (needles.length === 0) return 0;
  const rows = await tx.$queryRaw<{ id: string; cells: string[] }[]>`
    SELECT id, cells FROM import_rows
     WHERE workspace_id = ${workspaceId}
       AND EXISTS (SELECT 1 FROM unnest(cells) AS c WHERE lower(btrim(c)) = ANY(${needles}::text[]))`;
  let cleared = 0;
  for (const row of rows) {
    const cells = row.cells.map((cell) => {
      if (!needles.includes(cell.trim().toLowerCase())) return cell;
      cleared += 1;
      return "";
    });
    await tx.$executeRaw`
      UPDATE import_rows SET cells = ${cells}::text[]
       WHERE id = ${row.id} AND workspace_id = ${workspaceId}`;
  }
  return cleared;
}

/**
 * Erases someone who was invited but never joined: their pending invitation is
 * deleted, and the address is taken out of the sent-email records. Same checks.
 */
export async function eraseInvited(
  input: Omit<EraseInput, "membershipId"> & { invitationId: string },
  db: PrismaClient = defaultDbClient(),
): Promise<ErasureOutcome> {
  const { asker, requestId, invitationId, now } = input;
  const { workspaceId } = asker;
  if (!isUsable(workspaceId) || !isUsable(asker.membershipId)) return { status: "forbidden" };
  if (!isUsable(requestId) || !isUsable(invitationId)) return { status: "not-found" };
  return serializable(
    db,
    async (tx): Promise<ErasureOutcome> => {
      if (!(await activeAdmin(tx, asker))) return { status: "forbidden" };
      const request = await tx.dataRequest.findFirst({
        where: { id: requestId, workspaceId, kind: "ERASURE", subjectInvitationId: invitationId },
        select: { id: true, status: true },
      });
      if (!request) return { status: "not-found" };
      if (request.status === "DONE") return { status: "already" };
      const invitation = await tx.invitation.findFirst({
        where: { id: invitationId, workspaceId, acceptedAt: null },
        select: { id: true, email: true },
      });
      // Already cancelled or accepted: nothing of theirs is left to erase here.
      const summary = emptySummary();
      try {
        await input.hooks?.beforeStep?.("records");
        if (invitation) {
          summary.removed.invitations = (
            await tx.invitation.deleteMany({ where: { id: invitation.id, workspaceId } })
          ).count;
          summary.removed.emails = await clearOutboundEmail(
            tx,
            [invitation.email],
            erasedEmail(invitation.id),
          );
          await tx.verificationToken.deleteMany({ where: { identifier: invitation.email } });
        }
        for (const eraser of input.erasers ?? []) {
          if (!invitation) break;
          const count = await eraser.erase({
            tx,
            workspaceId,
            membershipId: null,
            userId: null,
            email: invitation.email,
            name: null,
            phone: null,
            former: { names: [], emails: [] },
            now,
          });
          summary.extra.push({ key: eraser.key, label: eraser.label, count });
        }
      } catch (error) {
        throw new ErasureStepError("records", error);
      }
      const { count } = await tx.dataRequest.updateMany({
        where: { id: request.id, workspaceId, status: { in: ["PREPARING", "FAILED"] } },
        data: { status: "DONE", failure: null, finishedAt: now, summary: summaryText(summary) },
      });
      if (count !== 1) throw new ErasureStepError("other", new Error("The request is not open."));
      return { status: "done", summary };
    },
    30_000,
  );
}

// ---- The access copy ----

/** What the access copy of one person holds, as spreadsheets; null if they are not in this workspace. */
export async function gatherAccessTables(
  workspaceId: string,
  subject: { kind: "member" | "invited"; id: string },
  db: PrismaClient = defaultDbClient(),
): Promise<AccessTable[] | null> {
  if (!isUsable(workspaceId) || !isUsable(subject.id)) return null;
  if (subject.kind === "invited") {
    const invitation = await db.invitation.findFirst({
      where: { id: subject.id, workspaceId },
      select: {
        id: true,
        email: true,
        role: true,
        expires: true,
        acceptedAt: true,
        createdAt: true,
        clientId: true,
      },
    });
    if (!invitation) return null;
    return [
      {
        file: "invitations",
        label: "The invitation sent to them",
        columns: ["id", "email", "role", "clientId", "createdAt", "expires", "acceptedAt"],
        rows: [invitation],
      },
      await gatherSentEmails(workspaceId, [invitation.email], db),
    ];
  }
  const member = await db.membership.findFirst({
    where: { id: subject.id, workspaceId },
    select: {
      id: true,
      role: true,
      clientId: true,
      deactivatedAt: true,
      createdAt: true,
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          emailVerified: true,
          whatsappOptInAt: true,
          whatsappOptOutAt: true,
          erasedAt: true,
          createdAt: true,
        },
      },
    },
  });
  if (!member) return null;
  const { user, ...membership } = member;
  const take = 20_000;
  const former = await findFormerDetails(user.id, db);
  const [
    formerDetails, emailChanges,
    comments, owned, activity, notifications, consent, files, approvals, invitations,
  ] =
    await Promise.all([
      db.formerDetail.findMany({
        where: { userId: user.id },
        select: { name: true, email: true, replacedAt: true },
        orderBy: [{ replacedAt: "asc" }, { id: "asc" }],
      }),
      db.emailChange.findMany({
        where: { userId: user.id },
        select: { email: true, createdAt: true, expires: true, consumedAt: true, cancelledAt: true },
        orderBy: { createdAt: "asc" },
      }),
      db.comment.findMany({
        where: { workspaceId, authorId: member.id },
        select: { id: true, taskId: true, body: true, visibility: true, createdAt: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take,
      }),
      db.task.findMany({
        where: {
          workspaceId,
          OR: [{ ownerId: member.id }, { assignedById: member.id }, { reportedDoneById: member.id }],
        },
        select: {
          id: true,
          number: true,
          title: true,
          description: true,
          ownerId: true,
          assignedById: true,
          reportedDoneById: true,
          priority: true,
          dueDate: true,
          createdAt: true,
        },
        orderBy: [{ number: "asc" }],
        take,
      }),
      db.activityEntry.findMany({
        where: { workspaceId, actorId: member.id },
        select: {
          id: true,
          entityType: true,
          entityId: true,
          field: true,
          oldValue: true,
          newValue: true,
          source: true,
          createdAt: true,
        },
        orderBy: [{ createdAt: "asc" }, { sequence: "asc" }],
        take,
      }),
      db.notification.findMany({
        where: { workspaceId, recipientId: member.id },
        select: { id: true, event: true, taskId: true, createdAt: true, readAt: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take,
      }),
      db.consentRecord.findMany({
        where: { userId: user.id },
        select: { id: true, kind: true, action: true, version: true, recordedAt: true },
        orderBy: [{ recordedAt: "asc" }, { id: "asc" }],
      }),
      db.deliverable.findMany({
        where: { workspaceId, addedById: member.id },
        select: { id: true, taskId: true, kind: true, fileName: true, url: true, version: true, createdAt: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take,
      }),
      db.approval.findMany({
        where: { workspaceId, decidedById: member.id },
        select: { id: true, taskId: true, status: true, note: true, decidedAt: true, decidedVia: true },
        orderBy: [{ decidedAt: "asc" }, { id: "asc" }],
        take,
      }),
      db.invitation.findMany({
        where: { workspaceId, email: { in: [user.email, ...former.emails] } },
        select: { id: true, email: true, role: true, createdAt: true, expires: true, acceptedAt: true },
      }),
    ]);
  // What they sent by email or WhatsApp (E10): by who sent it, or by a change it made in their name.
  const messages = await db.inboundMessage.findMany({
    where: {
      workspaceId,
      OR: [
        { senderHash: { in: [user.email, ...former.emails, user.phone].flatMap((from) => (from ? [hashSender(from)] : [])) } },
        { activity: { some: { actorId: member.id } } },
      ],
    },
    select: {
      id: true, channel: true, receivedAt: true, outcome: true, taskId: true, subject: true, body: true, sender: true,
    },
    orderBy: [{ receivedAt: "asc" }, { id: "asc" }],
    take,
  });
  return [
    {
      file: "messages",
      label: "Email and WhatsApp messages they sent in (the text only where it was kept)",
      columns: ["id", "channel", "receivedAt", "outcome", "taskId", "subject", "body", "sender"],
      rows: messages,
    },
    {
      file: "profile",
      label: "Their account and membership",
      columns: [
        "userId", "name", "email", "phone", "emailVerified", "whatsappOptInAt", "whatsappOptOutAt",
        "accountCreatedAt", "membershipId", "role", "clientId", "deactivatedAt", "joinedAt",
      ],
      rows: [
        {
          userId: user.id,
          name: user.name,
          email: user.email,
          phone: user.phone,
          emailVerified: user.emailVerified,
          whatsappOptInAt: user.whatsappOptInAt,
          whatsappOptOutAt: user.whatsappOptOutAt,
          accountCreatedAt: user.createdAt,
          membershipId: membership.id,
          role: membership.role,
          clientId: membership.clientId,
          deactivatedAt: membership.deactivatedAt,
          joinedAt: membership.createdAt,
        },
      ],
    },
    {
      file: "former-details",
      label: "Names and email addresses they had before",
      columns: ["name", "email", "replacedAt"],
      rows: formerDetails,
    },
    {
      file: "email-changes",
      label: "New email addresses that were asked for (kept for about a week)",
      columns: ["email", "createdAt", "expires", "consumedAt", "cancelledAt"],
      rows: emailChanges,
    },
    {
      file: "comments",
      label: "Comments they wrote",
      columns: ["id", "taskId", "body", "visibility", "createdAt"],
      rows: comments,
    },
    {
      file: "tasks",
      label: "Tasks they own, assigned or reported as done",
      columns: [
        "id", "number", "title", "description", "ownerId", "assignedById", "reportedDoneById", "priority",
        "dueDate", "createdAt",
      ],
      rows: owned,
    },
    {
      file: "activity",
      label: "Changes they made",
      columns: ["id", "entityType", "entityId", "field", "oldValue", "newValue", "source", "createdAt"],
      rows: activity,
    },
    {
      file: "notifications",
      label: "Notifications sent to them",
      columns: ["id", "event", "taskId", "createdAt", "readAt"],
      rows: notifications,
    },
    {
      file: "consent-records",
      label: "What they agreed to or withdrew, and when",
      columns: ["id", "kind", "action", "version", "recordedAt"],
      rows: consent,
    },
    {
      file: "deliverables",
      label: "Files and links they added (the files themselves are not in this copy)",
      columns: ["id", "taskId", "kind", "fileName", "url", "version", "createdAt"],
      rows: files,
    },
    {
      file: "approvals",
      label: "Approval decisions they made",
      columns: ["id", "taskId", "status", "note", "decidedAt", "decidedVia"],
      rows: approvals,
    },
    {
      file: "invitations",
      label: "Invitations sent to their address",
      columns: ["id", "email", "role", "createdAt", "expires", "acceptedAt"],
      rows: invitations,
    },
    ...(await gatherAboutMember(
      workspaceId,
      { id: member.id, userId: user.id },
      [user.email, ...former.emails],
      db,
    )),
  ];
}
