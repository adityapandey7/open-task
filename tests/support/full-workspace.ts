// A workspace with a row in every table that belongs to one, and with accounts
// that have a row in every table of their own (E11 S145). Written straight into the
// database: it is about the rows, not about how the app makes them.
import { randomBytes, randomUUID } from "node:crypto";
import type { createDbClient } from "../../src/server/db.ts";

type Db = ReturnType<typeof createDbClient>;

const hex = (bytes = 8) => randomBytes(bytes).toString("hex");
const SOON = () => new Date(Date.now() + 3_600_000);

export interface FullPerson {
  userId: string;
  membershipId: string;
  email: string;
  name: string;
}

export type FullWorkspace = Awaited<ReturnType<typeof fullWorkspace>>;

/** `files`: the storage keys of its deliverable, its export and its access copy. */
export async function fullWorkspace(db: Db, label: string, files = [hex(16), hex(16), hex(16)]) {
  const name = `${label} Studio ${hex(3)}`;
  const { id: workspaceId } = await db.workspace.create({ data: { name } });
  const client = await db.clientCompany.create({ data: { workspaceId, name: `${label} client` } });
  const person = async (role: "ADMIN" | "MANAGER" | "CLIENT", first: string): Promise<FullPerson> => {
    const email = `${first.toLowerCase()}-${hex()}@example.test`;
    const user = await db.user.create({
      data: {
        name: `${first} ${label}`,
        email,
        sessions: { create: { sessionToken: hex(16), expires: SOON() } },
        emailChanges: { create: { tokenHash: hex(32), email: `new-${email}`, expires: SOON() } },
        formerDetails: { create: { email: `old-${email}` } },
      },
    });
    const membership = await db.membership.create({
      data: { workspaceId, userId: user.id, role, clientId: role === "CLIENT" ? client.id : null },
    });
    await db.verificationToken.create({ data: { identifier: email, token: hex(32), expires: SOON() } });
    await db.signUpRequest.create({
      data: { tokenHash: hex(32), email, businessName: name, name: first, expires: SOON() },
    });
    await db.outboundEmail.create({ data: { to: email, subject: "Sign in", body: "A link" } });
    await db.consentRecord.create({
      data: { userId: user.id, kind: "PRIVACY_NOTICE", action: "ACCEPTED", version: 1 },
    });
    return { userId: user.id, membershipId: membership.id, email, name: user.name! };
  };
  const admin = await person("ADMIN", "Asha");
  const secondAdmin = await person("ADMIN", "Kabir");
  const manager = await person("MANAGER", "Meera");
  const clientUser = await person("CLIENT", "Priya");

  const mine = { workspaceId, membershipId: admin.membershipId };
  const day = new Date("2026-12-01T00:00:00Z");
  await db.clientManager.create({
    data: { workspaceId, clientId: client.id, membershipId: manager.membershipId },
  });
  await db.invitation.create({
    data: {
      workspaceId,
      email: `invited-${hex()}@example.test`,
      role: "MEMBER",
      invitedById: admin.membershipId,
      tokenHash: hex(32),
      expires: SOON(),
    },
  });
  const project = await db.project.create({
    data: { workspaceId, clientId: client.id, name: "Website" },
  });
  const status = await db.taskStatus.create({
    data: { workspaceId, name: "In progress", category: "ACTIVE", position: 1 },
  });
  await db.workspace.update({ where: { id: workspaceId }, data: { postApprovalStatusId: status.id } });
  const rule = await db.recurrenceRule.create({
    data: {
      workspaceId,
      title: "Weekly report",
      clientId: client.id,
      ownerId: admin.membershipId,
      createdById: admin.membershipId,
      freq: "WEEKLY",
      weekdays: [1],
      startDate: day,
    },
  });
  const address = await db.captureAddress.create({
    data: { workspaceId, projectId: project.id, token: hex(16) },
  });
  const taskOf = {
    workspaceId,
    clientId: client.id,
    projectId: project.id,
    ownerId: admin.membershipId,
    assignedById: admin.membershipId,
    statusId: status.id,
  };
  const task = await db.task.create({
    data: { ...taskOf, number: 1, title: "Homepage", recurrenceRuleId: rule.id, occurrenceDate: day },
  });
  const inTask = { workspaceId, taskId: task.id };
  await db.task.create({ data: { ...taskOf, number: 2, title: "A part of it", parentId: task.id } });
  const message = await db.inboundMessage.create({
    data: {
      workspaceId,
      channel: "EMAIL",
      dedupeKey: hex(16),
      receivedAt: new Date(),
      senderHash: hex(32),
      outcome: "CREATED",
      addressId: address.id,
      taskId: task.id,
    },
  });
  const deliverable = await db.deliverable.create({
    data: {
      ...inTask,
      version: 1,
      kind: "FILE",
      fileName: "draft.pdf",
      size: 5,
      storageKey: files[0],
      addedById: admin.membershipId,
      sourceMessageId: message.id,
      sharedAt: new Date(),
    },
  });
  const approval = await db.approval.create({
    data: { ...inTask, deliverableId: deliverable.id, requestedById: admin.membershipId },
  });
  await db.approvalMessage.create({
    data: { ...mine, membershipId: clientUser.membershipId, approvalId: approval.id, channel: "EMAIL", outboxId: hex() },
  });
  await db.approvalLinkToken.create({
    data: { ...mine, membershipId: clientUser.membershipId, approvalId: approval.id, tokenHash: hex(32), expiresAt: SOON() },
  });
  const comment = await db.comment.create({
    data: { ...inTask, authorId: admin.membershipId, body: "Please look" },
  });
  await db.commentMention.create({
    data: { workspaceId, commentId: comment.id, membershipId: manager.membershipId },
  });
  await db.taskWatcher.create({ data: { ...inTask, membershipId: manager.membershipId } });
  const tag = await db.tag.create({ data: { workspaceId, name: "print" } });
  await db.taskTag.create({ data: { ...inTask, tagId: tag.id } });
  await db.checklistItem.create({ data: { ...inTask, text: "First step", position: 1 } });
  const field = await db.customField.create({
    data: { workspaceId, name: "Size", type: "DROPDOWN", position: 1 },
  });
  const option = await db.customFieldOption.create({
    data: { workspaceId, fieldId: field.id, name: "Large", position: 1 },
  });
  await db.customFieldValue.create({ data: { ...inTask, fieldId: field.id, optionId: option.id } });
  await db.recurrenceRun.create({
    data: { workspaceId, ruleId: rule.id, runDay: day, kind: "CREATED", occurrenceDate: day, taskId: task.id },
  });
  await db.activityEntry.create({
    data: {
      workspaceId,
      entityType: "task",
      entityId: task.id,
      actorId: admin.membershipId,
      field: "title",
      newValue: "Homepage",
      source: "EMAIL",
      sourceMessageId: message.id,
    },
  });
  await db.savedView.create({
    data: { workspaceId, ownerId: admin.membershipId, surface: "TASKS", name: "Late", nameKey: "late", query: "late=1" },
  });
  await db.notification.create({
    data: {
      workspaceId,
      recipientId: manager.membershipId,
      actorId: admin.membershipId,
      event: "ASSIGNED",
      taskId: task.id,
      dedupeKey: hex(),
    },
  });
  await db.notificationPreference.create({
    data: { ...mine, event: "ASSIGNED", channel: "EMAIL", enabled: false },
  });
  await db.modeNotice.create({
    data: { ...mine, templateId: "agency", templateName: "Agency", fieldCount: 1 },
  });
  await db.allowedSender.create({ data: { ...mine, kind: "EMAIL", value: admin.email } });
  const batch = await db.importBatch.create({
    data: {
      workspaceId,
      createdById: admin.membershipId,
      fileName: "tasks.csv",
      fileSha256: hex(32),
      fileSize: 10,
      fileKind: "CSV",
      rowCount: 1,
      columnCount: 1,
      headers: ["Title"],
    },
  });
  await db.importRow.create({
    data: { workspaceId, batchId: batch.id, rowNumber: 1, cells: ["Homepage"], taskId: task.id },
  });
  await db.workspaceExport.create({
    data: {
      workspaceId,
      requestedById: admin.membershipId,
      status: "READY",
      fileName: "export.zip",
      size: 5,
      storageKey: files[1],
      tableCount: 1,
      recordCount: 1,
      fileCount: 1,
      finishedAt: new Date(),
      expiresAt: SOON(),
    },
  });
  await db.dataRequest.create({
    data: {
      workspaceId,
      number: 1,
      kind: "ACCESS",
      status: "READY",
      requestedById: admin.membershipId,
      subjectMembershipId: manager.membershipId,
      subjectRole: "MANAGER",
      fileName: "meera.zip",
      size: 5,
      storageKey: files[2],
      tableCount: 1,
      recordCount: 1,
      finishedAt: new Date(),
      expiresAt: SOON(),
    },
  });
  await db.outboundEmail.create({
    data: { workspaceId, to: clientUser.email, subject: "Please approve", body: "A link", taskId: task.id },
  });
  await db.outboundWhatsApp.create({
    data: { workspaceId, userId: manager.userId, template: "task_assigned", params: {} },
  });
  await db.scheduledJob.create({
    data: { workspaceId, kind: "notify.tick", dedupeKey: `full:${randomUUID()}`, runAt: SOON() },
  });
  return { workspaceId, name, admin, secondAdmin, manager, clientUser, task, files };
}
