/// <reference types="vite/client" />
// E11 S90: the access-control sweep. tests/support/access-registry.ts lists every
// route handler, server action and page; this file calls each of them as every
// kind of caller (nobody, the wrong role, another workspace's Admin, client X and
// client Y) against the same seeded records, and asserts a refusal that leaves
// no data in the answer and changes nothing. The public endpoints run their own
// explicit checks from the registry.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  inject,
  it,
  vi,
} from "vitest";
import {
  ACTIONS,
  APP_ORIGIN,
  CALLERS,
  PAGES,
  REFUSED_STATUSES,
  ROUTES,
  type ActionEntry,
  type Arg,
  type Caller,
  type Ids,
  type PublicCheck,
  type PublicEnv,
  type RouteCall,
  type Target,
} from "../support/access-registry";
import { TEMPLATES } from "../../src/lib/templates";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { mintApprovalLink, revokeApprovalLinks } from "../../src/server/auth/approval-links";
import type { Actor } from "../../src/server/identity";
import { canOpen, type AreaId } from "../../src/server/policy/areas";
import { getPortalDeliverable, getPortalActivity, getPortalTask } from "../../src/server/portal/read";
import { localStorage } from "../../src/server/storage";
import type { WorkActor } from "../../src/server/work/actor";
import * as capture from "../../src/server/work/capture";
import * as checklist from "../../src/server/work/checklist";
import * as clients from "../../src/server/work/clients";
import * as comments from "../../src/server/work/comments";
import * as customFields from "../../src/server/work/custom-fields";
import * as deliverables from "../../src/server/work/deliverables";
import * as emailReply from "../../src/server/work/email-reply";
import * as emailSource from "../../src/server/work/email-source";
import * as history from "../../src/server/work/history";
import * as imports from "../../src/server/work/imports";
import * as projects from "../../src/server/work/projects";
import * as recurrence from "../../src/server/work/recurrence";
import * as report from "../../src/server/work/report";
import * as statusSettings from "../../src/server/work/status-settings";
import * as taskQuery from "../../src/server/work/task-query";
import * as tasks from "../../src/server/work/tasks";
import { workspaceStatuses } from "../../src/server/work/statuses";
import {
  createMigratedDatabase,
  databaseUrl,
  dropDatabase,
  randomDatabaseName,
} from "../support/test-database";

// ---------------------------------------------------------------------------
// What the code under test reads from Next.js: who is signed in, and the jar.
// ---------------------------------------------------------------------------
const state = vi.hoisted(() => ({
  actor: null as unknown,
  cookies: [] as string[],
}));

vi.mock("../../src/server/auth/session", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../src/server/auth/session")>();
  const { redirect } = await import("next/navigation");
  return {
    ...original,
    getActor: async () => state.actor,
    requireActor: async () => state.actor ?? redirect(original.SIGN_IN_REQUIRED_PATH),
  };
});
vi.mock("next/cache", () => ({ refresh: () => undefined, revalidatePath: () => undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => undefined,
    set: (name: string) => void state.cookies.push(name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/server", () => ({
  connection: async () => undefined,
  after: (task: () => Promise<void>) => void task().catch(() => undefined),
}));
// Auth.js is not part of what is probed: who is signed in comes from `state`.
vi.mock("next-auth", () => ({ default: () => ({ auth: async () => null }) }));

const configured = inject("configuredDatabaseUrl");
const url = databaseUrl(configured, randomDatabaseName("test"));
const db = createDbClient(url);
let directory: string;

const SECRETS = { cron: `cron-${randomBytes(12).toString("hex")}`, inbound: `inb-${randomBytes(12).toString("hex")}` };
const M_INT = `ACCINT${randomBytes(8).toString("hex")}`;
const M_SHR = `ACCSHR${randomBytes(8).toString("hex")}`;
const FILLERS = 60;
const M_MSG = `ACCMSG${randomBytes(8).toString("hex")}`;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "opentask-access-"));
  process.env.DATABASE_URL = url;
  process.env.FILE_STORAGE_DIR = directory;
  process.env.CRON_SECRET = SECRETS.cron;
  process.env.INBOUND_SECRET = SECRETS.inbound;
  await createMigratedDatabase(url, configured);
});
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
  await rm(directory, { recursive: true, force: true });
});

const store = () => localStorage(directory);
const pdf = (marker: string) => Buffer.from(`%PDF-1.7\n${marker}\n${"x".repeat(100)}`);
const upload = (marker: string) => {
  const bytes = pdf(marker);
  return {
    name: "banners.pdf",
    size: bytes.length,
    content: (async function* () {
      yield bytes;
    })(),
  };
};

// ---------------------------------------------------------------------------
// The world: workspace A (client X, client Y, client Z, one person of each role)
// and workspace B (an Admin and nothing else).
// ---------------------------------------------------------------------------
async function person(
  workspaceId: string,
  role: Actor["role"],
  clientId: string | null,
  label: string,
): Promise<Actor> {
  const user = await db.user.create({
    data: { email: `${randomBytes(8).toString("hex")}@example.test`, name: `The ${label}` },
  });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId },
  });
  return {
    userId: user.id,
    email: user.email,
    name: user.name,
    membershipId: id,
    workspaceId,
    role,
    clientId,
  };
}

async function newTask(
  admin: WorkActor,
  clientId: string,
  title: string,
  options: { shared: boolean },
): Promise<string> {
  const made = await tasks.createTask(
    admin,
    {
      title,
      description: `${title} description`,
      clientId,
      projectId: "",
      ownerId: admin.membershipId,
      statusId: "",
      priority: "MEDIUM",
      startDate: "",
      dueDate: "",
    },
    db,
  );
  if (made.status !== "ok") throw new Error(JSON.stringify(made));
  if (options.shared) {
    await db.task.update({
      where: {
        workspaceId_number: { workspaceId: admin.workspaceId, number: Number(made.key.slice(2)) },
      },
      data: { visibility: "SHARED" },
    });
  }
  return made.key;
}

async function taskRow(workspaceId: string, key: string) {
  return db.task.findFirstOrThrow({ where: { workspaceId, number: Number(key.slice(2)) } });
}

interface World {
  workspaceId: string;
  workspaceBId: string;
  actors: Record<Caller, Actor | null>;
  target: Target;
  /** Y's own Shared task, for the activity checks. */
  yKey: string;
  clientXName: string;
  link: PublicEnv["links"];
  pageProps: Record<string, unknown>;
}
let world: World;

async function mintFor(
  admin: Actor,
  workspaceId: string,
  approvalId: string,
  membershipId: string,
  /** When it was made: a link lasts 14 days from then. */
  madeAt: Date = new Date(),
) {
  const token = await forWorkspace(admin, db).transaction((tx) =>
    mintApprovalLink(tx, { approvalId, membershipId }, madeAt),
  );
  if (!token) throw new Error("No link was minted.");
  void workspaceId;
  return token;
}

async function seed(): Promise<World> {
  const { id: workspaceId } = await db.workspace.create({ data: { name: "Workspace A" } });
  const { id: workspaceBId } = await db.workspace.create({ data: { name: "Workspace B" } });
  const admin = await person(workspaceId, "ADMIN", null, "Admin");
  const adminB = await person(workspaceBId, "ADMIN", null, "Admin B");
  // So that B's own Admin reaches the custom fields' ids, not "Simple mode".
  await db.workspace.update({ where: { id: workspaceBId }, data: { advancedMode: true } });
  const manager = await person(workspaceId, "MANAGER", null, "Manager");
  const member = await person(workspaceId, "MEMBER", null, "Member");
  const guest = await person(workspaceId, "GUEST", null, "Guest");

  const data = forWorkspace(admin, db);
  const clientXName = `Xcorp ${randomBytes(6).toString("hex")}`;
  const [x, y] = await Promise.all([data.clients.create(clientXName), data.clients.create(`Ycorp ${randomBytes(6).toString("hex")}`)]);
  // The Manager looks after a client of their own, and none of X's or Y's.
  const z = await clients.createClient(
    admin,
    { name: `Zcorp ${randomBytes(6).toString("hex")}`, managerIds: [manager.membershipId] },
    db,
  );
  if (z.status !== "ok") throw new Error(JSON.stringify(z));
  // So that A's task numbers do not exist in B, whatever B's own Admin makes there
  // (a template, a split task): another workspace's T-n must never be A's T-n.
  for (let n = 0; n < FILLERS; n++) {
    await newTask(admin, x.id, `Filler ${n}`, { shared: false });
  }
  const clientX = await person(workspaceId, "CLIENT", x.id, "Client X");
  const clientY = await person(workspaceId, "CLIENT", y.id, "Client Y");

  const added = await projects.addProject(admin, x.id, "Project X", db);
  if (added.status !== "ok") throw new Error(JSON.stringify(added));
  const project = await db.project.findFirstOrThrow({ where: { workspaceId, clientId: x.id } });

  // Client X's Internal task, with an internal comment, a file and a pending request.
  const internalKey = await newTask(admin, x.id, `${M_INT} internal task`, { shared: false });
  const post = async (key: string, visibility: "INTERNAL" | "SHARED", body: string) => {
    const result = await comments.postComment(admin, key, { body, visibility, mentions: [] }, db);
    if (result.status !== "ok") throw new Error(JSON.stringify(result));
    return result.comment.id;
  };
  const internalComment = await post(internalKey, "INTERNAL", `${M_INT} internal comment`);
  expect(await deliverables.uploadFile(admin, internalKey, upload(M_INT), "", db, store)).toEqual({ status: "ok" });
  const internalRow = await taskRow(workspaceId, internalKey);
  const internalFile = await db.deliverable.findFirstOrThrow({ where: { taskId: internalRow.id } });
  const internalApproval = await db.approval.create({
    data: { workspaceId, taskId: internalRow.id, deliverableId: internalFile.id, requestedById: admin.membershipId },
  });

  // Client X's Shared task: a shared file, a shared comment, an internal comment and an internal draft.
  const sharedKey = await newTask(admin, x.id, `${M_SHR} shared task`, { shared: true });
  const sharedComment = await post(sharedKey, "SHARED", `${M_SHR} shared comment`);
  await post(sharedKey, "INTERNAL", `${M_INT} internal comment on a shared task`);
  expect(await deliverables.uploadFile(admin, sharedKey, upload(M_SHR), "", db, store)).toEqual({ status: "ok" });
  const sharedRow = await taskRow(workspaceId, sharedKey);
  const sharedFile = await db.deliverable.findFirstOrThrow({ where: { taskId: sharedRow.id } });
  await db.deliverable.update({ where: { id: sharedFile.id }, data: { sharedAt: new Date() } });
  expect(
    await deliverables.saveLink(admin, sharedKey, `https://example.com/${M_INT}`, sharedFile.id, db),
  ).toEqual({ status: "ok" });
  const sharedApproval = await db.approval.create({
    data: { workspaceId, taskId: sharedRow.id, deliverableId: sharedFile.id, requestedById: admin.membershipId },
  });

  // Client Y's Shared task, so that client Y has records of their own.
  const yKey = await newTask(admin, y.id, `Ytask ${randomBytes(6).toString("hex")}`, { shared: true });
  await post(yKey, "SHARED", "A note for Y");
  const yRow = await taskRow(workspaceId, yKey);
  expect(await deliverables.saveLink(admin, yKey, "https://example.com/y", "", db)).toEqual({ status: "ok" });
  const yLink = await db.deliverable.findFirstOrThrow({ where: { taskId: yRow.id } });
  await db.deliverable.update({ where: { id: yLink.id }, data: { sharedAt: new Date() } });
  const yApproval = await db.approval.create({
    data: { workspaceId, taskId: yRow.id, deliverableId: yLink.id, requestedById: admin.membershipId },
  });

  // E10: an email that made the internal task, a WhatsApp message with a photo, a reported Done.
  const inboundEmail = await db.inboundMessage.create({
    data: {
      workspaceId,
      channel: "EMAIL",
      externalId: `<${randomUUID()}@example.com>`,
      dedupeKey: randomUUID(),
      receivedAt: new Date(),
      senderHash: "h".repeat(64),
      outcome: "CREATED",
      taskId: internalRow.id,
      subject: `${M_MSG} subject`,
      body: `${M_MSG} body`,
      sender: `${M_MSG} <sender@example.com>`,
    },
  });
  const whatsapp = await db.inboundMessage.create({
    data: {
      workspaceId,
      channel: "WHATSAPP",
      dedupeKey: randomUUID(),
      receivedAt: new Date(),
      senderHash: "w".repeat(64),
      outcome: "UPDATED",
      taskId: sharedRow.id,
      body: `${M_MSG} whatsapp body`,
    },
  });
  await db.deliverable.update({ where: { id: sharedFile.id }, data: { sourceMessageId: whatsapp.id } });
  await db.task.update({
    where: { id: sharedRow.id },
    data: { reportedDoneAt: new Date(), reportedDoneById: member.membershipId, reportedDoneVia: "WHATSAPP" },
  });

  const added1 = await checklist.addChecklistItem(admin, internalKey, `${M_INT} step`, db);
  if (added1.status !== "ok" || !added1.added) throw new Error(JSON.stringify(added1));
  const tagged = await db.tag.create({ data: { workspaceId, name: `tag${randomBytes(4).toString("hex")}` } });

  const rule = await recurrence.createRule(
    admin,
    { title: `${M_INT} rule`, clientId: x.id, ownerId: admin.membershipId, freq: "DAILY", startDate: "2099-01-01" },
    new Date("2026-12-18T05:00:00Z"),
    db,
  );
  if (rule.status !== "ok") throw new Error(JSON.stringify(rule));
  await db.workspace.update({ where: { id: workspaceId }, data: { advancedMode: true } });
  const field = await customFields.createCustomField(admin, { name: `${M_INT} field`, type: "TEXT" }, db);
  if (field.status !== "ok") throw new Error(JSON.stringify(field));
  const csv = Buffer.from(`Task\r\n${M_INT} imported\r\n`);
  const batch = await imports.uploadImportFile(
    admin,
    {
      name: "seed.csv",
      size: csv.length,
      content: (async function* () {
        yield csv;
      })(),
    },
    db,
  );
  if (batch.status !== "ok") throw new Error(JSON.stringify(batch));
  const address = await db.captureAddress.create({
    data: { workspaceId, projectId: project.id, token: randomBytes(12).toString("hex") },
  });
  const sender = await db.allowedSender.create({
    data: { workspaceId, kind: "EMAIL", value: `${randomBytes(5).toString("hex")}@example.com`, clientId: x.id },
  });
  const notification = await db.notification.create({
    data: {
      workspaceId,
      recipientId: admin.membershipId,
      event: "ASSIGNED",
      taskId: internalRow.id,
      actorId: admin.membershipId,
      dedupeKey: `assign:${randomUUID()}`,
    },
  });
  const notice = await db.modeNotice.create({
    data: { workspaceId, membershipId: admin.membershipId, templateId: "t", templateName: "T", fieldCount: 1 },
  });
  const view = await db.savedView.create({
    data: {
      workspaceId,
      ownerId: admin.membershipId,
      surface: "TASKS",
      name: "Private",
      nameKey: "private",
      query: `client=${x.id}`,
      shared: false,
    },
  });
  const sharedView = await db.savedView.create({
    data: {
      workspaceId,
      ownerId: admin.membershipId,
      surface: "TASKS",
      name: "Shared with the team",
      nameKey: "shared with the team",
      query: "group=client",
      shared: true,
    },
  });
  const inviteExpires = new Date(Date.now() + 5 * 86_400_000);
  const staffInvitation = await db.invitation.create({
    data: {
      workspaceId,
      email: `${randomUUID()}@example.test`,
      role: "MEMBER",
      invitedById: admin.membershipId,
      tokenHash: randomUUID(),
      expires: inviteExpires,
    },
  });
  const clientInvitation = await db.invitation.create({
    data: {
      workspaceId,
      email: `${randomUUID()}@example.test`,
      role: "CLIENT",
      clientId: x.id,
      invitedById: admin.membershipId,
      tokenHash: randomUUID(),
      expires: inviteExpires,
    },
  });
  const statuses = await workspaceStatuses(data);
  const settings = await statusSettings.getStatusSettings(admin, db);
  if (!settings) throw new Error("No status settings.");

  // Approval links: one working request about a link-type version, one about a
  // file, one expired, one revoked, one already decided, and another company's.
  const makeRequest = async (kind: "link" | "file", clientId: string, memberId: string) => {
    const key = await newTask(admin, clientId, `Link task ${randomBytes(6).toString("hex")}`, { shared: true });
    const row = await taskRow(workspaceId, key);
    if (kind === "file") {
      expect(await deliverables.uploadFile(admin, key, upload(M_SHR), "", db, store)).toEqual({ status: "ok" });
    } else {
      expect(await deliverables.saveLink(admin, key, "https://example.com/work", "", db)).toEqual({ status: "ok" });
    }
    const version = await db.deliverable.findFirstOrThrow({ where: { taskId: row.id } });
    await db.deliverable.update({ where: { id: version.id }, data: { sharedAt: new Date() } });
    const approval = await db.approval.create({
      data: { workspaceId, taskId: row.id, deliverableId: version.id, requestedById: admin.membershipId },
    });
    return { approvalId: approval.id, memberId };
  };
  const valid = await makeRequest("link", x.id, clientX.membershipId);
  const validFile = await makeRequest("file", x.id, clientX.membershipId);
  const expired = await makeRequest("link", x.id, clientX.membershipId);
  const revoked = await makeRequest("link", x.id, clientX.membershipId);
  const used = await makeRequest("link", x.id, clientX.membershipId);
  const link: PublicEnv["links"] = {
    valid: await mintFor(admin, workspaceId, valid.approvalId, clientX.membershipId),
    validApprovalId: valid.approvalId,
    validFile: await mintFor(admin, workspaceId, validFile.approvalId, clientX.membershipId),
    otherApprovalId: yApproval.id,
    expired: await mintFor(admin, workspaceId, expired.approvalId, clientX.membershipId, new Date(Date.now() - 15 * 86_400_000)),
    revoked: await mintFor(admin, workspaceId, revoked.approvalId, clientX.membershipId),
    used: await mintFor(admin, workspaceId, used.approvalId, clientX.membershipId),
    usedApprovalId: used.approvalId,
  };
  await forWorkspace(admin, db).transaction((tx) => revokeApprovalLinks(tx, revoked.approvalId));
  await db.approval.update({
    where: { id: used.approvalId },
    data: { status: "APPROVED", decidedById: clientX.membershipId, decidedAt: new Date(), decidedVia: "TOKEN" },
  });

  // An export and an access copy that are ready to download, and an erasure that stopped (E11).
  const ready = {
    workspaceId,
    requestedById: admin.membershipId,
    status: "READY" as const,
    size: 10,
    tableCount: 1,
    recordCount: 1,
    finishedAt: new Date(),
    expiresAt: new Date(Date.now() + 86_400_000),
  };
  const exported = await db.workspaceExport.create({
    data: { ...ready, fileName: "export.zip", storageKey: randomUUID(), fileCount: 0 },
  });
  const about = { subjectMembershipId: member.membershipId, subjectRole: "MEMBER" as const };
  const accessCopy = await db.dataRequest.create({
    data: { ...ready, ...about, number: 1, kind: "ACCESS", fileName: "access.zip", storageKey: randomUUID() },
  });
  const failedErasure = await db.dataRequest.create({
    data: {
      ...about,
      workspaceId,
      requestedById: admin.membershipId,
      number: 2,
      kind: "ERASURE",
      status: "FAILED",
      failure: "other",
    },
  });

  const target: Target = {
    internal: {
      key: internalKey,
      commentId: internalComment,
      deliverableId: internalFile.id,
      approvalId: internalApproval.id,
    },
    shared: {
      key: sharedKey,
      commentId: sharedComment,
      deliverableId: sharedFile.id,
      approvalId: sharedApproval.id,
    },
    clientId: x.id,
    otherClientId: y.id,
    projectId: project.id,
    staffInvitationId: staffInvitation.id,
    clientInvitationId: clientInvitation.id,
    clientMembershipId: clientX.membershipId,
    memberMembershipId: member.membershipId,
    viewId: view.id,
    sharedViewId: sharedView.id,
    ruleId: rule.id,
    fieldId: field.id,
    batchId: batch.summary.batchId,
    addressId: address.id,
    senderId: sender.id,
    notificationId: notification.id,
    noticeId: notice.id,
    messageId: inboundEmail.id,
    statusId: statuses[0].id,
    otherStatusId: statuses[1].id,
    templateId: TEMPLATES[0].id,
    checklistItemId: added1.added,
    tagId: tagged.id,
    exportId: exported.id,
    accessRequestId: accessCopy.id,
    erasureRequestId: failedErasure.id,
  };
  void whatsapp;
  return {
    workspaceId,
    workspaceBId,
    actors: { none: null, admin, adminB, manager, member, guest, clientX, clientY },
    target,
    yKey,
    clientXName,
    link,
    pageProps: {},
  };
}

beforeAll(async () => {
  world = await seed();
}, 120_000);

// ---------------------------------------------------------------------------
// Calling things
// ---------------------------------------------------------------------------
const actionModules = import.meta.glob("../../src/app/**/*actions.ts");
const routeModules = import.meta.glob("../../src/app/**/route.ts");
const pageModules = import.meta.glob("../../src/app/**/page.tsx");

async function load(modules: Record<string, () => Promise<unknown>>, file: string) {
  const loader = modules[`../../src/app/${file}`];
  if (!loader) throw new Error(`No module for ${file}.`);
  return (await loader()) as Record<string, (...args: unknown[]) => unknown>;
}

interface Outcome {
  redirect?: string;
  value?: unknown;
  response?: Response;
  /** The body of a response. */
  text: string;
}

const redirectOf = (error: unknown): string | null => {
  const digest = (error as { digest?: unknown } | null)?.digest;
  if (typeof digest !== "string") return null;
  if (digest.startsWith("NEXT_REDIRECT")) return digest.split(";")[2] ?? "";
  if (digest.startsWith("NEXT_HTTP_ERROR_FALLBACK;404") || digest === "NEXT_NOT_FOUND") return "not-found";
  return null;
};

const actorOf = (caller: Caller) => world.actors[caller];
const sign = (caller: Caller | null) => {
  state.actor = caller ? actorOf(caller) : null;
  state.cookies = [];
};

async function callAction(file: string, name: string, caller: Caller, args: unknown[]): Promise<Outcome> {
  sign(caller);
  const mod = await load(actionModules, file);
  try {
    return { value: await mod[name](...args), text: "" };
  } catch (error) {
    const to = redirectOf(error);
    if (to !== null) return { redirect: to, text: "" };
    throw error;
  }
}

async function callRoute(
  file: string,
  method: string,
  caller: Caller,
  spec: { request: Request; params?: Record<string, string> },
): Promise<Outcome> {
  sign(caller);
  const mod = await load(routeModules, file);
  try {
    const response = (await mod[method](spec.request, { params: Promise.resolve(spec.params ?? {}) })) as Response;
    const text = await response.text().catch(() => "");
    return { response, text };
  } catch (error) {
    const to = redirectOf(error);
    if (to !== null) return { redirect: to, text: "" };
    throw error;
  }
}

/** The answers of server functions that mean "no". */
const REFUSED = new Set([
  "denied",
  "forbidden",
  "stale",
  "stale-screen",
  "gone",
  "none",
  "no-clients",
  "not-allowed",
  "not-found",
  "no-access",
  "refused",
  "signed-out",
  // A task that is not there to be watched, moved or bulk-edited.
  "cannot-watch",
  "unavailable",
]);

function refusedValue(value: unknown, extra: readonly string[] = []): boolean {
  if (value === null || value === undefined || value === false) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  if (typeof record.status === "string") {
    if (REFUSED.has(record.status) || extra.includes(record.status)) return true;
    // `{ status: "invalid", error: "gone" }`: a view or record that is not the caller's.
    if (record.status === "invalid" && record.error === "gone") return true;
    // A client that is not one the caller may use.
    const errors = record.errors as Record<string, unknown> | undefined;
    if (record.status === "invalid" && errors && Object.keys(errors).join() === "clientId") return true;
    // A bulk change that found nothing to change; a removal of nothing.
    if (record.status === "ok" && Array.isArray(record.updated) && record.updated.length === 0) return true;
    if (record.status === "ok" && record.removed === false) return true;
    // `{ status: "done", outcome: { status: "denied" } }`
    if (record.outcome !== undefined && record.status === "done") return refusedValue(record.outcome, extra);
  }
  return false;
}

function isRefused(outcome: Outcome, extra: readonly string[] = []): boolean {
  if (outcome.redirect !== undefined) return true;
  if (outcome.response) {
    const { status } = outcome.response;
    if (REFUSED_STATUSES.includes(status)) return true;
    return (status === 303 || status === 307) && /page-not-found|sign-in/.test(outcome.response.headers.get("location") ?? "");
  }
  return refusedValue(outcome.value, extra);
}

const describeOutcome = (outcome: Outcome): string =>
  outcome.redirect !== undefined
    ? `redirect ${outcome.redirect}`
    : outcome.response
      ? `${outcome.response.status} ${outcome.text.slice(0, 200)}`
      : JSON.stringify(outcome.value)?.slice(0, 300) ?? "undefined";

/** What the caller must not see anywhere in an answer. */
function forbidden(caller: Caller, portalLegit: boolean): string[] {
  if (portalLegit && caller === "clientX") return [M_INT, M_MSG];
  return [M_INT, M_SHR, M_MSG];
}

function textOf(outcome: Outcome): string {
  if (outcome.response) return outcome.text;
  if (outcome.redirect !== undefined) return outcome.redirect;
  return JSON.stringify(outcome.value) ?? "";
}

/** Everything in workspace A that a refused call must leave alone, table by table. */
type Fingerprint = Record<string, string>;
async function fingerprint(): Promise<Fingerprint> {
  const where = { workspaceId: world.workspaceId };
  const orderBy = { id: "asc" as const };
  const tables: Record<string, Promise<unknown>> = {
    task: db.task.findMany({ where, orderBy }),
    comment: db.comment.findMany({ where, orderBy }),
    deliverable: db.deliverable.findMany({ where, orderBy }),
    approval: db.approval.findMany({ where, orderBy }),
    membership: db.membership.findMany({ where, orderBy }),
    invitation: db.invitation.findMany({ where, orderBy }),
    clientCompany: db.clientCompany.findMany({ where, orderBy }),
    project: db.project.findMany({ where, orderBy }),
    taskStatus: db.taskStatus.findMany({ where, orderBy }),
    savedView: db.savedView.findMany({ where, orderBy }),
    notification: db.notification.findMany({ where, orderBy }),
    checklistItem: db.checklistItem.findMany({ where, orderBy }),
    recurrenceRule: db.recurrenceRule.findMany({ where, orderBy }),
    customField: db.customField.findMany({ where, orderBy }),
    customFieldValue: db.customFieldValue.findMany({ where, orderBy }),
    importBatch: db.importBatch.findMany({ where, orderBy }),
    captureAddress: db.captureAddress.findMany({ where, orderBy }),
    allowedSender: db.allowedSender.findMany({ where, orderBy }),
    workspaceExport: db.workspaceExport.findMany({ where, orderBy }),
    dataRequest: db.dataRequest.findMany({ where, orderBy }),
    tag: db.tag.findMany({ where, orderBy }),
    taskWatcher: db.taskWatcher.findMany({ where }),
    inboundMessage: db.inboundMessage.findMany({ where, orderBy }),
    modeNotice: db.modeNotice.findMany({ where, orderBy }),
    // Not `updatedAt`: taking the workspace's lock for a write touches it, and a refused write does that too.
    workspace: db.workspace.findMany({
      where: { id: world.workspaceId },
      select: { id: true, name: true, lastTaskNumber: true, postApprovalStatusId: true, advancedMode: true },
    }),
    activityEntries: db.activityEntry.count({ where }),
    approvalLinks: db.approvalLinkToken.count({ where: { approval: { workspaceId: world.workspaceId } } }),
    outbox: db.outboundEmail.count({ where }),
  };
  const done: Fingerprint = {};
  for (const [name, read] of Object.entries(tables)) done[name] = JSON.stringify(await read);
  return done;
}

/** The tables that differ, each with the first place they do. */
const changed = (before: Fingerprint, after: Fingerprint): string[] =>
  Object.keys(before)
    .filter((name) => before[name] !== after[name])
    .map((name) => {
      let at = 0;
      while (before[name][at] === after[name][at]) at++;
      const from = Math.max(0, at - 60);
      return `${name}: ${before[name].slice(from, at + 80)} => ${after[name].slice(from, at + 80)}`;
    });

const uid = () => randomBytes(8).toString("hex");
async function argFor(caller: Caller, ids: Ids): Promise<Arg> {
  const actor = actorOf(caller);
  // Another workspace's Admin acts on that workspace's own status list.
  const settings = await statusSettings.getStatusSettings(
    actor?.role === "ADMIN" ? actor : world.actors.admin!,
    db,
  );
  return {
    s: (actor ?? world.actors.admin)!.membershipId,
    t: world.target,
    i: ids,
    uid: uid(),
    rev: settings?.revision ?? "",
    caller,
  };
}

// ---------------------------------------------------------------------------
// The matrix
// ---------------------------------------------------------------------------
/** Who is refused, who may act on their own data, and who is the legitimate caller (never run here). */
function split(entry: { class: string; allow?: readonly Caller[] }) {
  const legit: Caller[] = entry.class === "portal" ? ["clientX"] : ["admin"];
  const allowed = new Set<Caller>(entry.allow ?? []);
  if (entry.class === "any") {
    for (const caller of CALLERS) if (caller !== "none") allowed.add(caller);
  }
  const refuse = CALLERS.filter((caller) => !legit.includes(caller) && !allowed.has(caller) && caller !== "none");
  const scoped = CALLERS.filter((caller) => !legit.includes(caller) && allowed.has(caller));
  return { legit, refuse, scoped };
}

function ids(entry: { class: string }): Ids {
  return entry.class === "portal" ? world.target.shared : world.target.internal;
}

describe("every server action refuses what it must", () => {
  const actionEntries = Object.entries(ACTIONS).flatMap(([file, list]) =>
    Object.entries(list)
      .filter((pair): pair is [string, ActionEntry] => pair[1].class !== "public")
      .map(([name, entry]) => ({ file, name, entry })),
  );

  it.each(actionEntries.map((e) => [`${e.file} ${e.name}`, e] as const))(
    "%s",
    async (_label, { file, name, entry }) => {
      const { refuse, scoped } = split(entry);
      const target = ids(entry);
      const auth = entry.auth ?? "require";
      const portal = entry.class === "portal";
      const extra = entry.refusedAs ?? [];
      const unmarked = (caller: Caller, outcome: Outcome) => {
        for (const marker of forbidden(caller, portal)) {
          expect(textOf(outcome), `${caller} saw ${marker} in ${describeOutcome(outcome)}`).not.toContain(marker);
        }
      };

      // Nobody signed in.
      for (const args of entry.calls(await argFor("admin", target))) {
        const outcome = await callAction(file, name, "none", args);
        const value = outcome.value as { status?: string } | undefined;
        const ok =
          (outcome.redirect !== undefined && /\/sign-in/.test(outcome.redirect)) ||
          (auth === "get" && value?.status === "signed-out");
        expect(ok, `unauthenticated: ${describeOutcome(outcome)}`).toBe(true);
        unmarked("none", outcome);
      }

      // The wrong role, another workspace, the other client company: refused, no data, no change.
      const before = await fingerprint();
      for (const caller of refuse) {
        for (const args of entry.calls(await argFor(caller, target))) {
          const outcome = await callAction(file, name, caller, args);
          expect(isRefused(outcome, extra), `${caller}: ${describeOutcome(outcome)}`).toBe(true);
          unmarked(caller, outcome);
        }
      }
      expect(changed(before, await fingerprint()), "a refused call changed something").toEqual([]);

      // A client user of X against X's own Internal task: the same refusal.
      if (portal) {
        for (const args of entry.calls(await argFor("clientX", world.target.internal))) {
          const outcome = await callAction(file, name, "clientX", args);
          if (!(entry.allow ?? []).includes("clientX")) {
            expect(isRefused(outcome, extra), `clientX on Internal: ${describeOutcome(outcome)}`).toBe(true);
          }
          expect(textOf(outcome)).not.toContain(M_INT);
        }
        if (!(entry.allow ?? []).includes("clientX")) {
          expect(changed(before, await fingerprint()), "a refused call changed something").toEqual([]);
        }
      }

      // Callers who may act on their own data see none of the target's, and are
      // refused what is not theirs.
      for (const caller of scoped) {
        for (const args of entry.calls(await argFor(caller, target))) {
          unmarked(caller, await callAction(file, name, caller, args));
        }
        for (const args of entry.foreign?.(await argFor(caller, target)) ?? []) {
          const outcome = await callAction(file, name, caller, args);
          expect(isRefused(outcome, extra), `${caller} on a foreign record: ${describeOutcome(outcome)}`).toBe(true);
          unmarked(caller, outcome);
        }
      }
    },
  );
});

describe("every route handler refuses what it must", () => {
  const routeEntries = Object.entries(ROUTES).flatMap(([file, methods]) =>
    Object.entries(methods)
      .filter((pair): pair is [string, RouteCall] => typeof pair[1] !== "string" && pair[1].class !== "public")
      .map(([method, entry]) => ({ file, method, entry })),
  );

  it.each(routeEntries.map((e) => [`${e.method} ${e.file}`, e] as const))(
    "%s",
    async (_label, { file, method, entry }) => {
      const { refuse, scoped } = split(entry);
      const target = ids(entry);
      const portal = entry.class === "portal";

      const unauthenticated = await callRoute(file, method, "none", entry.request(await argFor("admin", target)));
      expect(isRefused(unauthenticated), `unauthenticated: ${describeOutcome(unauthenticated)}`).toBe(true);
      if (unauthenticated.response) {
        expect([401, 303, 307]).toContain(unauthenticated.response.status);
      } else {
        expect(unauthenticated.redirect).toMatch(/\/sign-in/);
      }

      const before = await fingerprint();
      for (const caller of refuse) {
        const outcome = await callRoute(file, method, caller, entry.request(await argFor(caller, target)));
        expect(isRefused(outcome), `${caller}: ${describeOutcome(outcome)}`).toBe(true);
        for (const marker of forbidden(caller, portal)) {
          expect(textOf(outcome), `${caller} saw ${marker}`).not.toContain(marker);
        }
      }
      expect(changed(before, await fingerprint()), "a refused call changed something").toEqual([]);

      if (portal) {
        const outcome = await callRoute(
          file,
          method,
          "clientX",
          entry.request(await argFor("clientX", world.target.internal)),
        );
        expect(isRefused(outcome), `clientX on Internal: ${describeOutcome(outcome)}`).toBe(true);
        expect(textOf(outcome)).not.toContain(M_INT);
      }

      for (const caller of scoped) {
        const outcome = await callRoute(file, method, caller, entry.request(await argFor(caller, target)));
        for (const marker of forbidden(caller, portal)) {
          expect(textOf(outcome), `${caller} saw ${marker} in ${describeOutcome(outcome)}`).not.toContain(marker);
        }
      }
    },
  );

  it("answers HEAD with a bare 405 and opens nothing", async () => {
    for (const [file, methods] of Object.entries(ROUTES)) {
      if (methods.HEAD !== "inert") continue;
      const mod = await load(routeModules, file);
      const response = (await mod.HEAD()) as Response;
      expect(response.status, file).toBe(405);
      expect(response.headers.get("allow"), file).toBe("GET");
      expect(await response.text(), file).toBe("");
    }
  });
});

describe("the controls: the legitimate caller does get the data", () => {
  it("an Admin reads the Internal task's list, file and comments, so the markers are really there to find", async () => {
    const own = world.target.internal;
    const file = await callRoute("api/tasks/[id]/files/[fileId]/route.ts", "GET", "admin", {
      request: new Request(`${APP_ORIGIN}/x`),
      params: { id: own.key, fileId: own.deliverableId },
    });
    expect(file.response?.status).toBe(200);
    expect(file.text).toContain(M_INT);

    let listed = "";
    for (let page = 1; page <= 6; page++) {
      listed += textOf(
        await callAction("(app)/tasks/actions.ts", "loadTasks", "admin", [
          world.actors.admin!.membershipId,
          `page=${page}`,
        ]),
      );
    }
    expect(listed).toContain(M_INT);
    expect(listed).toContain(M_SHR);

    const exported = await callRoute("api/export/route.ts", "GET", "admin", {
      request: new Request(`${APP_ORIGIN}/api/export?format=csv`),
    });
    expect(exported.response?.status).toBe(200);
    expect(exported.text).toContain(M_INT);
  });

  it("a client user of X reads their own Shared task, comment and file, and the portal activity", async () => {
    const own = world.target.shared;
    const screen = world.actors.clientX!.membershipId;
    const comments = await callAction("(portal)/portal/tasks/[id]/actions.ts", "loadComments", "clientX", [screen, own.key]);
    expect(textOf(comments)).toContain(M_SHR);
    expect(textOf(comments)).not.toContain(M_INT);
    const file = await callRoute("(portal)/portal/tasks/[id]/files/[fileId]/route.ts", "GET", "clientX", {
      request: new Request(`${APP_ORIGIN}/x`),
      params: { id: own.key, fileId: own.deliverableId },
    });
    expect(file.response?.status).toBe(200);
    expect(file.text).toContain(M_SHR);
    expect(textOf(await callAction("(portal)/portal/activity/actions.ts", "loadActivity", "clientX", [screen, undefined]))).toContain(
      '"status":"ok"',
    );
  });

  it("a client user of Y reads their own activity and none of X's", async () => {
    const answer = await callAction("(portal)/portal/activity/actions.ts", "loadActivity", "clientY", [
      world.actors.clientY!.membershipId,
      undefined,
    ]);
    const text = textOf(answer);
    expect(text).toContain('"status":"ok"');
    expect(text).not.toContain(M_SHR);
    expect(text).not.toContain(world.clientXName);
    expect(text).toContain(world.yKey);
  });
});

// ---------------------------------------------------------------------------
// Explicit guards the matrix cannot say
// ---------------------------------------------------------------------------
describe("route guards besides who is asking", () => {
  const admin = () => world.actors.admin!;
  it("export refuses a request a browser says is cross-site, and an unknown format", async () => {
    const cross = await callRoute("api/export/route.ts", "GET", "admin", {
      request: new Request(`${APP_ORIGIN}/api/export?format=csv`, { headers: { "sec-fetch-site": "cross-site" } }),
    });
    expect(cross.response?.status).toBe(403);
    const unknown = await callRoute("api/export/route.ts", "GET", "admin", {
      request: new Request(`${APP_ORIGIN}/api/export?format=zip`),
    });
    expect(unknown.response?.status).toBe(400);
    expect(unknown.text).not.toContain(M_INT);
  });

  it("export gives a Member or Guest the denied page in a tab, and a client user a plain 404", async () => {
    const page = await callRoute("api/export/route.ts", "GET", "member", {
      request: new Request(`${APP_ORIGIN}/api/export?format=csv`, { headers: { accept: "text/html" } }),
    });
    expect(page.response?.status).toBe(403);
    expect(page.text).not.toContain(M_INT);
    const client = await callRoute("api/export/route.ts", "GET", "clientX", {
      request: new Request(`${APP_ORIGIN}/api/export?format=csv`),
    });
    expect(client.response?.status).toBe(404);
    expect(client.text).toBe("Not found");
  });

  it("posts from another origin, or with none, are refused before anything is read", async () => {
    for (const [file, path] of [
      ["api/import/sheet/route.ts", "/api/import/sheet"],
      ["api/import/upload/route.ts", "/api/import/upload"],
      ["api/tasks/[id]/deliverable/route.ts", "/api/tasks/x/deliverable"],
    ] as const) {
      const wrongOrigins: Record<string, string>[] = [{}, { origin: "http://evil.example" }, { origin: "null" }];
      for (const headers of wrongOrigins) {
        const outcome = await callRoute(file, "POST", "admin", {
          request: new Request(`${APP_ORIGIN}${path}`, {
            method: "POST",
            headers: { ...headers, "x-screen": admin().membershipId, "x-file-name": "a.csv", "content-length": "3" },
            body: "abc",
          }),
          params: { id: world.target.internal.key },
        });
        expect(outcome.response?.status, `${file} ${JSON.stringify(headers)}`).toBe(403);
      }
    }
  });

  it("a post made for another screen (another person signed in since) is refused as stale", async () => {
    for (const [file, path] of [
      ["api/import/sheet/route.ts", "/api/import/sheet"],
      ["api/import/upload/route.ts", "/api/import/upload"],
      ["api/tasks/[id]/deliverable/route.ts", "/api/tasks/x/deliverable"],
    ] as const) {
      const outcome = await callRoute(file, "POST", "admin", {
        request: new Request(`${APP_ORIGIN}${path}`, {
          method: "POST",
          headers: {
            origin: APP_ORIGIN,
            "x-screen": world.actors.manager!.membershipId,
            "x-file-name": "a.csv",
            "content-length": "3",
          },
          body: "abc",
        }),
        params: { id: world.target.internal.key },
      });
      expect(outcome.response?.status, file).toBe(409);
    }
  });

  it("export is refused in every format to everyone who may not export, and holds no other client's rows for those who may", async () => {
    for (const format of ["csv", "xlsx", "pdf"]) {
      for (const caller of ["none", "member", "guest", "clientX", "clientY"] as const) {
        const outcome = await callRoute("api/export/route.ts", "GET", caller, {
          request: new Request(`${APP_ORIGIN}/api/export?format=${format}&client=${world.target.clientId}`),
        });
        expect(isRefused(outcome), `${caller} ${format}: ${describeOutcome(outcome)}`).toBe(true);
      }
      // A Manager of another client, and another workspace's Admin, export their own rows: none of A's.
      for (const caller of ["manager", "adminB"] as const) {
        const outcome = await callRoute("api/export/route.ts", "GET", caller, {
          request: new Request(`${APP_ORIGIN}/api/export?format=${format}&client=${world.target.clientId}`),
        });
        expect(outcome.response?.status, `${caller} ${format}`).toBe(200);
        expect(outcome.response?.headers.get("x-export-rows"), `${caller} ${format}`).toBe("0");
        expect(outcome.text).not.toContain(M_INT);
      }
    }
  });

  it("a client user of another workspace reaches nothing of A's, by task key, comment, approval or file", async () => {
    const other = await db.workspace.create({ data: { name: "Workspace C" } });
    const otherAdmin = await person(other.id, "ADMIN", null, "Admin C");
    const company = await forWorkspace(otherAdmin, db).clients.create("Company C");
    const outsider = await person(other.id, "CLIENT", company.id, "Client C");
    const key = await newTask(otherAdmin, company.id, "C's own task", { shared: true });
    const mine = await getPortalTask(outsider, key, db);
    expect(mine).not.toBeNull();
    const before = await fingerprint();
    state.actor = outsider;
    state.cookies = [];
    const { shared, internal } = world.target;
    for (const ids of [shared, internal]) {
      for (const [file, name, args] of [
        ["(portal)/portal/tasks/[id]/actions.ts", "loadComments", [outsider.membershipId, ids.key]],
        ["(portal)/portal/tasks/[id]/actions.ts", "loadComments", [outsider.membershipId, ids.key, ids.commentId]],
        ["(portal)/portal/tasks/[id]/actions.ts", "postComment", [outsider.membershipId, ids.key, { body: "Hostile" }]],
        ["(portal)/portal/tasks/[id]/actions.ts", "decideApproval", [outsider.membershipId, ids.key, ids.approvalId, { decision: "approve" }]],
        ["(portal)/portal/people/actions.ts", "resendInvitation", [outsider.membershipId, world.target.clientInvitationId]],
        ["(portal)/portal/people/actions.ts", "cancelInvitation", [outsider.membershipId, world.target.clientInvitationId]],
      ] as const) {
        const mod = await load(actionModules, file);
        const answer = await mod[name](...args);
        expect(refusedValue(answer, ["cancelled"]), `${name}: ${JSON.stringify(answer)}`).toBe(true);
        expect(JSON.stringify(answer)).not.toContain(M_SHR);
      }
      const file = await load(routeModules, "(portal)/portal/tasks/[id]/files/[fileId]/route.ts");
      const response = (await file.GET(new Request(`${APP_ORIGIN}/x`), {
        params: Promise.resolve({ id: ids.key, fileId: ids.deliverableId }),
      })) as Response;
      expect(response.status).toBe(404);
      expect(await response.text()).not.toContain(M_SHR);
    }
    expect(changed(before, await fingerprint())).toEqual([]);
  });

  it("a client user's invitation goes to their own company, whichever company they name", async () => {
    const { clientId, otherClientId } = world.target;
    const email = `colleague-${uid()}@example.test`;
    const forX = () => db.invitation.count({ where: { workspaceId: world.workspaceId, clientId } });
    const before = await forX();
    const asked = await callAction("(app)/clients/[id]/client-users-actions.ts", "inviteClientUser", "clientY", [
      world.actors.clientY!.membershipId,
      clientId,
      email,
    ]);
    expect((asked.value as { status: string }).status).toBe("sent");
    expect(await forX()).toBe(before);
    const made = await db.invitation.findFirstOrThrow({ where: { workspaceId: world.workspaceId, email } });
    expect(made.clientId).toBe(otherClientId);
    expect(made.role).toBe("CLIENT");
  });

  it("a file route answers a missing task, a foreign file id and a path alike for staff", async () => {
    const own = world.target.internal;
    const base = { id: own.key, fileId: own.deliverableId };
    const answers = [];
    for (const params of [
      { id: "T-99999", fileId: own.deliverableId },
      { id: own.key, fileId: randomUUID() },
      { id: own.key, fileId: "../x" },
      { id: world.target.shared.key, fileId: own.deliverableId },
      { id: "nonsense", fileId: "nonsense" },
    ]) {
      const outcome = await callRoute("api/tasks/[id]/files/[fileId]/route.ts", "GET", "admin", {
        request: new Request(`${APP_ORIGIN}/x`),
        params,
      });
      answers.push([outcome.response?.status, outcome.text]);
    }
    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
    expect(answers[0][0]).toBe(404);
    expect(base.fileId).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------
describe("every page refuses what it must", () => {
  type Seen =
    | { kind: "redirect"; to: string }
    | { kind: "not-found" }
    | { kind: "content" }
    | { kind: "denied" };

  const isElement = (node: unknown): node is { type: unknown; props: Record<string, unknown> } =>
    typeof node === "object" && node !== null && "type" in node && "props" in node;
  const SENTINEL = "__PAGE_CONTENT__";

  async function seen(file: string, caller: Caller): Promise<Seen> {
    sign(caller);
    const mod = await load(pageModules, file);
    const { AreaPage } = await import("../../src/app/(app)/_components/area-page");
    const { PortalPage } = await import("../../src/app/(portal)/_components/portal-page");
    const props = {
      params: Promise.resolve({ id: world.target.internal.key, token: "x" }),
      searchParams: Promise.resolve({}),
    };
    let called = false;
    const spy = () => {
      called = true;
      return SENTINEL;
    };
    try {
      let node: unknown = await (mod.default as (p: unknown) => unknown)(props);
      for (let depth = 0; depth < 12; depth++) {
        if (!isElement(node)) return { kind: "content" };
        if (node.type === AreaPage || node.type === PortalPage) {
          const wrapper = (node.type as (p: unknown) => unknown)({ ...node.props, children: spy }) as {
            props: { children: { type: (p: unknown) => Promise<{ props: { children: unknown } }>; props: unknown } };
          };
          const inner = wrapper.props.children;
          const out = await inner.type(inner.props);
          if (node.type === PortalPage) return called ? { kind: "content" } : { kind: "denied" };
          return called && out.props.children === SENTINEL ? { kind: "content" } : { kind: "denied" };
        }
        // Only the async components (the server ones) can refuse; a sync one is content.
        if (typeof node.type === "function" && node.type.constructor.name === "AsyncFunction") {
          node = await (node.type as (p: unknown) => unknown)(node.props);
          continue;
        }
        if (typeof node.type === "function") return { kind: "content" };
        const children = node.props.children;
        const next = Array.isArray(children) ? children.find(isElement) : children;
        if (!isElement(next)) return { kind: "content" };
        node = next;
      }
      return { kind: "content" };
    } catch (error) {
      const to = redirectOf(error);
      if (to === "not-found") return { kind: "not-found" };
      if (to !== null) return { kind: "redirect", to };
      throw error;
    }
  }

  const rolesToCaller: Record<string, Caller> = {
    ADMIN: "admin",
    MANAGER: "manager",
    MEMBER: "member",
    GUEST: "guest",
  };

  const staffPages = Object.entries(PAGES).filter(([, entry]) => entry.class === "area" || entry.class === "viewer");
  it.each(staffPages)("%s", async (file, entry) => {
    const signedOut = await seen(file, "none");
    expect(signedOut.kind, file).toBe("redirect");
    expect((signedOut as { to: string }).to).toMatch(/^\/sign-in/);
    // A client user has no staff page, whichever company: they are sent to the portal.
    for (const caller of ["clientX", "clientY"] as const) {
      const client = await seen(file, caller);
      expect(client, `${caller}`).toEqual({ kind: "redirect", to: "/portal" });
    }
    for (const [role, caller] of Object.entries(rolesToCaller)) {
      const result = await seen(file, caller);
      if (entry.class === "area") {
        const allowed = entry.roles.includes(role);
        expect(canOpen(role as "ADMIN", entry.area as AreaId), `${file} ${role}`).toBe(allowed);
        expect(result.kind, `${file} ${role}`).toBe(allowed ? "content" : "denied");
      } else {
        expect(result.kind, `${file} ${role}`).not.toBe("redirect");
      }
    }
    // Another workspace's Admin has an Admin's access to their own, which is empty.
    const other = await seen(file, "adminB");
    expect(other.kind).not.toBe("redirect");
  });

  const portalPages = Object.entries(PAGES).filter(([, entry]) => entry.class === "portal");
  it.each(portalPages)("%s", async (file) => {
    const signedOut = await seen(file, "none");
    expect(signedOut.kind).toBe("redirect");
    expect((signedOut as { to: string }).to).toMatch(/^\/sign-in/);
    for (const caller of ["admin", "adminB", "manager", "member", "guest"] as const) {
      expect(await seen(file, caller), caller).toEqual({ kind: "redirect", to: "/home" });
    }
    for (const caller of ["clientX", "clientY"] as const) {
      expect((await seen(file, caller)).kind, caller).toBe("content");
    }
  });

  it("the public pages show a dead approval link, invitation and sign-in link as one neutral page", async () => {
    sign("none");
    const approve = await load(pageModules, "approve/[token]/page.tsx");
    const render = async (node: unknown): Promise<string> => {
      let current = node;
      for (let depth = 0; depth < 6 && isElement(current) && typeof current.type === "function"; depth++) {
        current = await (current.type as (p: unknown) => unknown)(current.props);
      }
      if (isElement(current) && current.type === Symbol.for("react.suspense")) {
        return render((current.props as { children: unknown }).children);
      }
      return JSON.stringify(current) ?? "";
    };
    const page = (token: string) =>
      approve.default({ params: Promise.resolve({ token }) }) as unknown;
    const dead: string[] = [];
    for (const token of ["x", world.link.expired, world.link.revoked, "0".repeat(64)]) {
      dead.push(await render(page(token)));
    }
    for (const text of dead) {
      expect(text).not.toContain(M_SHR);
      expect(text).not.toContain(M_INT);
      expect(text).not.toContain("Workspace A");
    }
  });
});

// ---------------------------------------------------------------------------
// Public endpoints: their own explicit checks
// ---------------------------------------------------------------------------
describe("public endpoints", () => {
  const env = (): PublicEnv => ({
    route: async (file, method, request, params) => {
      sign(null);
      const mod = await load(routeModules, file);
      return (await mod[method](request, { params: Promise.resolve(params ?? {}) })) as Response;
    },
    action: async (file, name, ...args) => {
      sign(null);
      const mod = await load(actionModules, file);
      return mod[name](...args);
    },
    withEnv: async (vars, body) => {
      const saved: Record<string, string | undefined> = {};
      for (const [name, value] of Object.entries(vars)) {
        saved[name] = process.env[name];
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      try {
        return await body();
      } finally {
        for (const [name, value] of Object.entries(saved)) {
          if (value === undefined) delete process.env[name];
          else process.env[name] = value;
        }
      }
    },
    secrets: SECRETS,
    sentEmail: () =>
      db.outboundEmail.create({
        data: { to: "bounce@example.test", subject: "s", body: "b", status: "SENT" },
        select: { id: true },
      }),
    emailStatus: async (id) => (await db.outboundEmail.findUniqueOrThrow({ where: { id } })).status,
    links: world.link,
    markers: { all: M_SHR, internal: M_INT },
    snapshot: async () => {
      const where = { workspaceId: world.workspaceId };
      return {
        tasks: await db.task.count({ where }),
        comments: await db.comment.count({ where }),
        approvals: await db.approval.count({ where }),
        decided: await db.approval.count({ where: { ...where, status: { not: "PENDING" } } }),
        memberships: await db.membership.count(),
        users: await db.user.count(),
        workspaces: await db.workspace.count(),
        invitations: await db.invitation.count(),
        approvalLinks: await db.approvalLinkToken.count(),
      };
    },
    cookiesSet: () => state.cookies,
    deadTokens: ["x", "0".repeat(64), randomBytes(32).toString("hex"), "../../etc/passwd", "a".repeat(5000)],
  });

  const publicChecks: [string, PublicCheck][] = [
    ...Object.entries(ROUTES).flatMap(([file, methods]) =>
      Object.entries(methods).flatMap(([method, entry]) =>
        typeof entry !== "string" && entry.class === "public"
          ? entry.checks.map((check) => [`${method} ${file}: ${check.name}`, check] as [string, PublicCheck])
          : [],
      ),
    ),
    ...Object.entries(ACTIONS).flatMap(([file, list]) =>
      Object.entries(list).flatMap(([name, entry]) =>
        entry.class === "public"
          ? entry.checks.map((check) => [`${file} ${name}: ${check.name}`, check] as [string, PublicCheck])
          : [],
      ),
    ),
  ];

  it("has checks to run", () => {
    expect(publicChecks.length).toBeGreaterThan(20);
  });

  it.each(publicChecks)("%s", async (_name, check) => {
    await check.run(env());
  });
});

// ---------------------------------------------------------------------------
// Gaps beyond the registry: the E10 data (inbound messages, reply panels, email
// source, reported Done, WhatsApp rows, the unmatched list, deliverable source
// links) read directly as every kind of caller that is not allowed to.
// ---------------------------------------------------------------------------
describe("E10 data is for the team members who may see the task, and never for another company", () => {
  const unrelated: Caller[] = ["manager", "member", "guest", "adminB", "clientX", "clientY"];
  const noData = (value: unknown) => {
    const text = JSON.stringify(value) ?? "";
    for (const marker of [M_INT, M_SHR, M_MSG]) expect(text).not.toContain(marker);
  };
  const actorFor = (caller: Caller) => actorOf(caller) as WorkActor;

  it("the email source, the original message, the triage form and a reply are for the people who may see the task", async () => {
    const { key } = world.target.internal;
    for (const caller of unrelated) {
      const actor = actorFor(caller);
      for (const answer of [
        await emailSource.getEmailSource(actor, key, db),
        await emailSource.getOriginal(actor, key, db),
        await emailSource.getTriageForm(actor, key, db),
        await emailReply.getReply(actor, key, world.target.messageId, db),
        await emailReply.getReplyNote(actor, key, new Date(), db),
        await history.getHistory(actor, key, undefined, db),
      ]) {
        noData(answer);
        expect(refusedValue(answer) || answer === null, `${caller}: ${JSON.stringify(answer)}`).toBe(true);
      }
    }
    // The control: the Admin does read the message.
    const original = await emailSource.getOriginal(actorFor("admin"), key, db);
    expect(JSON.stringify(original)).toContain(M_MSG);
  });

  it("the reported Done of a Shared task is the team's: not the other company's, nor an unrelated member's", async () => {
    const { key } = world.target.shared;
    for (const caller of unrelated) {
      const actor = actorFor(caller);
      for (const answer of [
        await report.getReportView(actor, key, db),
        await report.getReportState(actor, key, db),
        await report.getReportOutcome(actor, key, db),
      ]) {
        noData(answer);
        expect(refusedValue(answer) || answer === null, `${caller}: ${JSON.stringify(answer)}`).toBe(true);
      }
    }
    expect(JSON.stringify(await report.getReportView(actorFor("admin"), key, db))).not.toBe("null");
  });

  it("the S80 list (addresses, senders, unmatched messages) is the Admin's alone", async () => {
    for (const caller of unrelated) {
      const answer = await capture.getCaptureSettings(actorFor(caller), new Date(), db);
      noData(answer);
      // Another workspace's Admin reads their own (empty) settings, and nothing of A's.
      if (caller === "adminB") continue;
      expect(refusedValue(answer) || answer === null, `${caller}: ${JSON.stringify(answer)}`).toBe(true);
    }
    expect(await capture.getCaptureSettings(actorFor("admin"), new Date(), db)).not.toBeNull();
  });

  it("the file versions and their WhatsApp source link are read by unrelated callers as nothing, and never reach the portal's whitelist", async () => {
    const { key } = world.target.shared;
    for (const caller of unrelated.filter((c) => !["clientX"].includes(c))) {
      const answer = await deliverables.getDeliverable(actorFor(caller), key, db);
      noData(answer);
      expect(answer === null || refusedValue(answer), `${caller}: ${JSON.stringify(answer)}`).toBe(true);
    }
    // The team's view says where the photo came from; the client's never does.
    const staff = await deliverables.getDeliverable(actorFor("admin"), key, db);
    expect(JSON.stringify(staff)).toContain("WHATSAPP");
    const portal = await getPortalDeliverable(actorFor("clientX"), key, db);
    const text = JSON.stringify(portal);
    expect(portal).not.toBeNull();
    expect(text).not.toContain("WHATSAPP");
    expect(text).not.toMatch(/sourceMessage|messageId|via/);
    expect(text).not.toContain(M_MSG);
    expect(text).not.toContain(M_INT);
  });

  it("what the portal reads of a task a message touched is the whitelist and nothing of the message", async () => {
    const { key } = world.target.shared;
    const reads = [
      await getPortalTask(actorFor("clientX"), key, db),
      await getPortalActivity(actorFor("clientX"), undefined, db),
    ];
    for (const read of reads) {
      const text = JSON.stringify(read);
      expect(text).not.toContain(M_MSG);
      expect(text).not.toContain(M_INT);
      expect(text).not.toMatch(/reportedDone|reported|whatsapp|inbound/i);
    }
    // And another company reads nothing of it.
    expect(await getPortalTask(actorFor("clientY"), key, db)).toBeNull();
    expect(JSON.stringify(await getPortalActivity(actorFor("clientY"), undefined, db))).not.toContain(M_SHR);
  });

  it("the email counts and the task list name nothing to those without the task", async () => {
    for (const caller of ["member", "guest", "adminB", "clientX", "clientY"] as const) {
      const counts = await taskQuery.emailCounts(actorFor(caller), db);
      noData(counts);
      if (counts !== null) {
        expect(JSON.stringify(counts), caller).not.toMatch(/[1-9]/);
      }
      const list = await tasks.listTasks(actorFor(caller), {}, db);
      noData(list);
    }
  });
});
