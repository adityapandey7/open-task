// The parts of an access copy (E11 S143) that are not the person's own words: what
// the app sent to them, their settings, and where else their name stands. With the
// unscoped client, like data-request-store.ts, because the outbox and sessions
// belong to no workspace; every query names the workspace or the person.
import type { PrismaClient } from "../../generated/prisma/client";
import { withoutPersonalLinks, type AccessTable } from "../../lib/data-requests";

/** At most this many rows of a kind, as in the rest of the copy. */
const TAKE = 20_000;

/** The emails of a workspace to these addresses. Sign-in emails are not a workspace's. */
export async function gatherSentEmails(
  workspaceId: string,
  addresses: string[],
  db: PrismaClient,
): Promise<AccessTable> {
  const rows = await db.outboundEmail.findMany({
    where: { workspaceId, to: { in: addresses } },
    select: { id: true, createdAt: true, to: true, subject: true, body: true, status: true, taskId: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: TAKE,
  });
  return {
    file: "emails-sent-to-them",
    label: "Emails the app sent to them (personal links are taken out)",
    columns: ["id", "createdAt", "to", "subject", "body", "status", "taskId"],
    rows: rows.map((row) => ({ ...row, body: withoutPersonalLinks(row.body) })),
  };
}

export async function gatherAboutMember(
  workspaceId: string,
  member: { id: string; userId: string },
  addresses: string[],
  db: PrismaClient,
): Promise<AccessTable[]> {
  const mine = { workspaceId, membershipId: member.id };
  const oldest = [{ createdAt: "asc" as const }, { id: "asc" as const }];
  const [
    emails, whatsapp, settings, views, watched, mentions, clients, senders, rules, asked, links,
    invited, imports, exports, deletions, requests, notices, sessions,
  ] = await Promise.all([
    gatherSentEmails(workspaceId, addresses, db),
    db.outboundWhatsApp.findMany({
      where: { workspaceId, userId: member.userId },
      select: { id: true, createdAt: true, template: true, params: true, status: true, taskId: true },
      orderBy: oldest,
      take: TAKE,
    }),
    db.notificationPreference.findMany({
      where: mine,
      select: { event: true, channel: true, enabled: true },
      orderBy: [{ event: "asc" }, { channel: "asc" }],
    }),
    db.savedView.findMany({
      where: { workspaceId, ownerId: member.id },
      select: { id: true, surface: true, name: true, query: true, shared: true, createdAt: true },
      orderBy: oldest,
      take: TAKE,
    }),
    db.taskWatcher.findMany({
      where: mine,
      select: { taskId: true, createdAt: true },
      orderBy: oldest,
      take: TAKE,
    }),
    db.commentMention.findMany({
      where: mine,
      select: { commentId: true, comment: { select: { taskId: true, createdAt: true } } },
      orderBy: { id: "asc" },
      take: TAKE,
    }),
    db.clientManager.findMany({
      where: mine,
      select: { clientId: true, createdAt: true, client: { select: { name: true } } },
      orderBy: oldest,
      take: TAKE,
    }),
    db.allowedSender.findMany({
      where: { workspaceId, OR: [{ membershipId: member.id }, { kind: "EMAIL", value: { in: addresses } }] },
      select: { id: true, kind: true, value: true, createdAt: true },
      orderBy: oldest,
      take: TAKE,
    }),
    db.recurrenceRule.findMany({
      where: {
        workspaceId,
        OR: [{ ownerId: member.id }, { createdById: member.id }, { stoppedById: member.id }],
      },
      select: {
        id: true, title: true, description: true, ownerId: true, createdById: true, stoppedById: true,
        createdAt: true, stoppedAt: true,
      },
      orderBy: oldest,
      take: TAKE,
    }),
    db.approval.findMany({
      where: { workspaceId, requestedById: member.id },
      select: { id: true, taskId: true, status: true, requestedAt: true },
      orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
      take: TAKE,
    }),
    db.approvalLinkToken.findMany({
      where: mine,
      select: { id: true, approvalId: true, createdAt: true, expiresAt: true, usedAt: true, revokedAt: true },
      orderBy: oldest,
      take: TAKE,
    }),
    db.invitation.findMany({
      where: { workspaceId, invitedById: member.id },
      select: { id: true, role: true, createdAt: true, acceptedAt: true },
      orderBy: oldest,
      take: TAKE,
    }),
    db.importBatch.findMany({
      where: {
        workspaceId,
        OR: [{ createdById: member.id }, { mappedById: member.id }, { startedById: member.id }],
      },
      select: { id: true, fileName: true, status: true, rowCount: true, createdAt: true },
      orderBy: oldest,
      take: TAKE,
    }),
    db.workspaceExport.findMany({
      where: { workspaceId, requestedById: member.id },
      select: { id: true, status: true, createdAt: true },
      orderBy: oldest,
      take: TAKE,
    }),
    db.workspaceDeletion.findMany({
      where: { workspaceId, plannedById: member.id },
      select: { plannedAt: true, dueAt: true },
    }),
    db.dataRequest.findMany({
      where: { workspaceId, OR: [{ subjectMembershipId: member.id }, { requestedById: member.id }] },
      select: { id: true, number: true, kind: true, status: true, subjectMembershipId: true, createdAt: true },
      orderBy: oldest,
      take: TAKE,
    }),
    db.modeNotice.findMany({
      where: mine,
      select: { id: true, templateName: true, createdAt: true, dismissedAt: true },
      orderBy: oldest,
      take: TAKE,
    }),
    db.session.findMany({
      where: { userId: member.userId },
      select: { createdAt: true, expires: true },
      orderBy: oldest,
      take: TAKE,
    }),
  ]);
  return [
    emails,
    {
      file: "whatsapp-sent-to-them",
      label: "WhatsApp messages the app sent to them (personal links are taken out)",
      columns: ["id", "createdAt", "template", "params", "status", "taskId"],
      rows: whatsapp.map((row) => ({ ...row, params: withoutPersonalLinks(row.params) })),
    },
    {
      file: "notification-settings",
      label: "Notification choices they changed (anything not here is at its starting setting)",
      columns: ["event", "channel", "enabled"],
      rows: settings,
    },
    {
      file: "saved-views",
      label: "Views they saved",
      columns: ["id", "surface", "name", "query", "shared", "createdAt"],
      rows: views,
    },
    {
      file: "watched-tasks",
      label: "Tasks they follow",
      columns: ["taskId", "createdAt"],
      rows: watched,
    },
    {
      file: "mentions",
      label: "Comments by others that mention them (which ones, not the text)",
      columns: ["commentId", "taskId", "createdAt"],
      rows: mentions.map(({ commentId, comment }) => ({ commentId, ...comment })),
    },
    {
      file: "assigned-clients",
      label: "Clients they were assigned to",
      columns: ["clientId", "name", "createdAt"],
      rows: clients.map(({ client, ...row }) => ({ ...row, name: client.name })),
    },
    {
      file: "sender-rules",
      label: "Rules that let their email become tasks",
      columns: ["id", "kind", "value", "createdAt"],
      rows: senders,
    },
    {
      file: "repeating-tasks",
      label: "Repeating tasks they own, made or stopped",
      columns: ["id", "title", "description", "ownerId", "createdById", "stoppedById", "createdAt", "stoppedAt"],
      rows: rules,
    },
    {
      file: "approval-requests",
      label: "Approval requests they sent",
      columns: ["id", "taskId", "status", "requestedAt"],
      rows: asked,
    },
    {
      file: "approval-links",
      label: "Personal approval links made for them (without the links)",
      columns: ["id", "approvalId", "createdAt", "expiresAt", "usedAt", "revokedAt"],
      rows: links,
    },
    {
      file: "invitations-they-sent",
      label: "Invitations they sent (not to whom)",
      columns: ["id", "role", "createdAt", "acceptedAt"],
      rows: invited,
    },
    {
      file: "imports",
      label: "Files they imported tasks from",
      columns: ["id", "fileName", "status", "rowCount", "createdAt"],
      rows: imports,
    },
    {
      file: "workspace-exports",
      label: "Workspace exports they asked for",
      columns: ["id", "status", "createdAt"],
      rows: exports,
    },
    {
      file: "workspace-deletion",
      label: "The deletion of the workspace, if they asked for it",
      columns: ["plannedAt", "dueAt"],
      rows: deletions,
    },
    {
      file: "data-requests",
      label: "Personal data requests about them, or that they ran",
      columns: ["id", "number", "kind", "status", "subjectMembershipId", "createdAt"],
      rows: requests,
    },
    {
      file: "setup-notices",
      label: "Notices about new custom fields that were shown to them",
      columns: ["id", "templateName", "createdAt", "dismissedAt"],
      rows: notices,
    },
    {
      file: "sessions",
      label: "Their open sign-ins: since when, and until when at most",
      columns: ["createdAt", "expires"],
      rows: sessions,
    },
  ];
}
