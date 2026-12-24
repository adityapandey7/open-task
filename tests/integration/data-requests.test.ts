// E11 S93: personal data requests against a real database and a temporary file
// store. Who may ask; yourself and the last Admin refused; an erasure that
// anonymises the person and what they wrote and leaves everyone else's data and
// every other workspace alone; the erased person cannot sign in and their
// sessions end; queued WhatsApp skipped; consent records kept; an audit record
// without personal data; a failed erasure that rolls back and can be retried;
// the access copy and its download. Every assertion is on this test's own workspaces.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  DATA_ACCESS_JOB,
  DATA_EXPIRE_JOB,
  DATA_LINK_MS,
  ERASED_NAME,
  LINK_REMOVED,
  REDACTED_TEXT,
  accessJobPrefix,
  readSummary,
  referenceOf,
  type Eraser,
} from "../../src/lib/data-requests";
import { hashSender } from "../../src/lib/inbound";
import { assignedMessage, mentionedMessage } from "../../src/lib/instant-message";
import {
  eraseSubject,
  previewErasureOf,
  retryErasure,
} from "../../src/server/auth/data-requests";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import {
  ErasureStepError,
  eraseMember,
  findActiveActor,
  gatherAccessTables,
} from "../../src/server/identity";
import { runDueJobs, type JobHandlers } from "../../src/server/jobs";
import { localStorage } from "../../src/server/storage";
import type { WorkActor } from "../../src/server/work/actor";
import {
  createAccessHandler,
  createExpireHandler,
  openDataRequest,
  openDataRequestDownload,
  openDataRequests,
  openStartRequest,
  reopenRequest,
  startAccessRequest,
  startErasureRequest,
} from "../../src/server/work/data-requests";
import { createTask } from "../../src/server/work/tasks";
import { companyFor } from "../support/client-user";
import { seedTwoWorkspaces } from "../support/isolation";
import {
  createMigratedDatabase,
  databaseUrl,
  dropDatabase,
  randomDatabaseName,
} from "../support/test-database";
import { unzipText } from "../support/unzip";

const configured = inject("configuredDatabaseUrl");
const url = databaseUrl(configured, randomDatabaseName("test"));
const db = createDbClient(url);
let directory: string;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "opentask-datareq-"));
  await createMigratedDatabase(url, configured);
});
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
  await rm(directory, { recursive: true, force: true });
});

const hex = () => randomBytes(8).toString("hex");
const MINUTE = 60_000;
const storage = () => localStorage(directory);
const files = async () => (await readdir(directory)).sort();

const handlers = (): JobHandlers => ({
  [DATA_ACCESS_JOB]: createAccessHandler({
    storage: storage(),
    gather: (workspaceId, subject, client) => gatherAccessTables(workspaceId, subject, client),
  }),
  [DATA_EXPIRE_JOB]: createExpireHandler({ storage: storage() }),
});

type Role = WorkActor["role"];

interface Person extends WorkActor {
  userId: string;
  name: string;
  email: string;
  phone: string | null;
}

let phones = 0;
async function person(workspaceId: string, role: Role, label: string, withPhone = true): Promise<Person> {
  const name = `${label} ${hex()}`;
  const email = `${hex()}@example.test`;
  const phone = withPhone ? `+9198765${String(10000 + ++phones).slice(-5)}` : null;
  const user = await db.user.create({
    data: {
      name,
      email,
      phone,
      whatsappOptInAt: phone ? new Date("2026-12-01T00:00:00Z") : null,
    },
  });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId: await companyFor(db, workspaceId, role) },
  });
  return { workspaceId, membershipId: id, role, userId: user.id, name, email, phone };
}

/** A workspace with a task and what its people have written. */
async function site(seed: { workspaceId: string; membershipId: string }, label: string) {
  const admin: WorkActor = { workspaceId: seed.workspaceId, membershipId: seed.membershipId, role: "ADMIN" };
  const data = forWorkspace(admin, db);
  const client = await data.clients.create(`${label} client ${hex()}`);
  const title = `${label} task ${hex()}`;
  const made = await createTask(
    admin,
    {
      title,
      description: "Written by the first Admin",
      clientId: client.id,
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
  const task = await db.task.findFirstOrThrow({ where: { workspaceId: admin.workspaceId, title } });
  return { admin, client, task, title };
}

type Site = Awaited<ReturnType<typeof site>>;

/** Everything one person has in the workspace, for the erasure to find. */
async function populate(s: Site, subject: Person, other: WorkActor) {
  const { workspaceId } = s.admin;
  const secretComment = `my email is ${subject.email} ${hex()}`;
  const comments = [
    await db.comment.create({ data: { workspaceId, taskId: s.task.id, authorId: subject.membershipId, body: secretComment } }),
    await db.comment.create({ data: { workspaceId, taskId: s.task.id, authorId: subject.membershipId, body: `second ${hex()}` } }),
  ];
  const mention = await db.comment.create({
    data: { workspaceId, taskId: s.task.id, authorId: other.membershipId, body: `Thanks ${subject.name}, noted` },
  });
  await db.commentMention.create({
    data: { workspaceId, commentId: mention.id, membershipId: subject.membershipId },
  });
  // A second task whose description the person wrote, and one line of history that is theirs.
  const second = await db.task.create({
    data: {
      workspaceId,
      number: 900 + Math.floor(Math.random() * 90000),
      clientId: s.task.clientId,
      title: `Second ${hex()}`,
      description: `Priya's private plan ${hex()}`,
      ownerId: other.membershipId,
      assignedById: other.membershipId,
      statusId: s.task.statusId,
    },
  });
  await db.activityEntry.create({
    data: {
      workspaceId,
      entityType: "task",
      entityId: second.id,
      actorId: subject.membershipId,
      field: "description",
      oldValue: null,
      newValue: second.description,
      source: "APP",
    },
  });
  await db.activityEntry.create({
    data: {
      workspaceId,
      entityType: "task",
      entityId: s.task.id,
      actorId: subject.membershipId,
      field: "checklist",
      oldValue: null,
      newValue: `Call ${subject.phone} ${hex()}`,
      source: "APP",
    },
  });
  await db.activityEntry.create({
    data: {
      workspaceId,
      entityType: "task",
      entityId: s.task.id,
      actorId: subject.membershipId,
      field: "priority",
      oldValue: "LOW",
      newValue: "HIGH",
      source: "APP",
    },
  });
  await db.notification.create({
    data: {
      workspaceId,
      recipientId: subject.membershipId,
      event: "ASSIGNED",
      taskId: s.task.id,
      dedupeKey: `assigned:${hex()}`,
    },
  });
  await db.notification.create({
    data: {
      workspaceId,
      recipientId: other.membershipId,
      event: "ASSIGNED",
      taskId: s.task.id,
      dedupeKey: `assigned:${hex()}`,
    },
  });
  const session = await db.session.create({
    data: { sessionToken: hex(), userId: subject.userId, expires: new Date(Date.now() + 86_400_000) },
  });
  await db.verificationToken.create({
    data: { identifier: subject.email, token: hex(), expires: new Date(Date.now() + 86_400_000) },
  });
  await db.consentRecord.create({
    data: { userId: subject.userId, kind: "PRIVACY_NOTICE", action: "ACCEPTED", version: 1 },
  });
  await db.consentRecord.create({
    data: { userId: subject.userId, kind: "WHATSAPP", action: "GRANTED", version: 1 },
  });
  const queued = await db.outboundWhatsApp.create({
    data: { userId: subject.userId, workspaceId, template: "approval_request", params: {}, status: "PENDING" },
  });
  const sentWhatsApp = await db.outboundWhatsApp.create({
    data: { userId: subject.userId, workspaceId, template: "approval_request", params: {}, status: "SENT" },
  });
  const email = await db.outboundEmail.create({
    data: { workspaceId, to: subject.email, subject: `For ${subject.name}`, body: `Dear ${subject.name}`, status: "SENT" },
  });
  const pendingEmail = await db.outboundEmail.create({
    data: { workspaceId, to: subject.email, subject: "Reminder", body: "Please look", status: "PENDING" },
  });
  const invitation = await db.invitation.create({
    data: {
      workspaceId,
      email: subject.email,
      role: subject.role === "CLIENT" ? "CLIENT" : "MEMBER",
      clientId: subject.role === "CLIENT" ? s.client.id : null,
      invitedById: other.membershipId,
      tokenHash: hex(),
      expires: new Date(Date.now() + 86_400_000),
      acceptedAt: new Date(),
    },
  });
  const batch = await db.importBatch.create({
    data: {
      workspaceId,
      createdById: other.membershipId,
      fileName: "people.csv",
      fileSha256: hex(),
      fileSize: 100,
      fileKind: "CSV",
      headers: ["Task", "Who", "Name", "Note"],
      rowCount: 1,
      columnCount: 4,
    },
  });
  const row = await db.importRow.create({
    data: { workspaceId, batchId: batch.id, rowNumber: 1, cells: ["Call", subject.email.toUpperCase(), subject.name, "unrelated"] },
  });
  const fileName = `plan-${hex()}.pdf`;
  await db.deliverable.create({
    data: {
      workspaceId,
      taskId: s.task.id,
      kind: "FILE",
      fileName,
      size: 10,
      storageKey: randomBytes(16).toString("hex"),
      addedById: subject.membershipId,
    },
  });
  return { secretComment, comments, mention, second, session, queued, sentWhatsApp, email, pendingEmail, invitation, row, fileName };
}

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  const a = await site(seeded.a, "Alpha");
  const b = await site(seeded.b, "Bravo");
  const firstAdmin: Person = {
    ...a.admin,
    userId: seeded.a.userId,
    name: `First Admin ${hex()}`,
    email: (await db.user.findUniqueOrThrow({ where: { id: seeded.a.userId } })).email,
    phone: null,
  };
  await db.user.update({ where: { id: seeded.a.userId }, data: { name: firstAdmin.name } });
  const secondAdmin = await person(seeded.a.workspaceId, "ADMIN", "Second Admin");
  const manager = await person(seeded.a.workspaceId, "MANAGER", "Manager");
  const subject = await person(seeded.a.workspaceId, "MEMBER", "Priya");
  const guest = await person(seeded.a.workspaceId, "GUEST", "Guest");
  const client = await person(seeded.a.workspaceId, "CLIENT", "Meera");
  const bravo = await person(seeded.b.workspaceId, "MEMBER", "Bravo");
  const mine = await populate(a, subject, secondAdmin);
  const theirs = await populate(b, bravo, b.admin);
  return { seeded, a, b, firstAdmin, secondAdmin, manager, subject, guest, client, bravo, mine, theirs };
}
type World = Awaited<ReturnType<typeof world>>;

/** One erasure end to end: asked and run. */
async function erase(asker: WorkActor, subject: Person, options: Parameters<typeof eraseSubject>[4] = {}) {
  return eraseSubject(asker, { kind: "member", id: subject.membershipId }, subject.email, db, options);
}

const countRequests = (workspaceId: string) => db.dataRequest.count({ where: { workspaceId } });

/** A snapshot of one person's rows, to show that a refused or failed attempt changed none. */
async function snapshot(w: World) {
  const { subject, mine } = w;
  return JSON.stringify({
    user: await db.user.findUnique({ where: { id: subject.userId } }),
    membership: await db.membership.findUnique({ where: { id: subject.membershipId } }),
    comments: await db.comment.findMany({ where: { authorId: subject.membershipId }, orderBy: { id: "asc" } }),
    sessions: await db.session.count({ where: { userId: subject.userId } }),
    tokens: await db.verificationToken.count({ where: { identifier: subject.email } }),
    notifications: await db.notification.count({ where: { recipientId: subject.membershipId } }),
    queued: (await db.outboundWhatsApp.findUnique({ where: { id: mine.queued.id } }))?.status,
    task: await db.task.findUnique({ where: { id: mine.second.id } }),
    history: await db.activityEntry.findMany({ where: { actorId: subject.membershipId }, orderBy: { id: "asc" } }),
  });
}

describe("who may handle personal data requests", () => {
  it("refuses a Manager, a Member, a Guest and a client user, on every call, and creates nothing", async () => {
    const w = await world();
    const before = await snapshot(w);
    const requests = await countRequests(w.a.admin.workspaceId);
    const chosen = { kind: "member", id: w.subject.membershipId } as const;
    for (const who of [w.manager, w.guest, w.client, { ...w.subject }] as WorkActor[]) {
      const label = who.role;
      expect((await openDataRequests(who, "Alpha", db)).status, label).toBe("denied");
      expect((await openStartRequest(who, "Alpha", db)).status, label).toBe("denied");
      expect((await startAccessRequest(who, chosen, db)).status, label).toBe("denied");
      expect((await startErasureRequest(who, chosen, db)).status, label).toBe("denied");
      expect((await previewErasureOf(who, chosen, db)).status, label).toBe("denied");
      expect((await eraseSubject(who, chosen, w.subject.email, db)).status, label).toBe("denied");
      expect((await retryErasure(who, randomUUID(), w.subject.email, db)).status, label).toBe("denied");
      expect((await reopenRequest(who, randomUUID(), db)).status, label).toBe("denied");
      expect((await openDataRequest(who, randomUUID(), db)).status, label).toBe("denied");
      expect((await openDataRequestDownload(who, randomUUID(), db)).status, label).toBe("unavailable");
    }
    expect(await countRequests(w.a.admin.workspaceId)).toBe(requests);
    expect(await snapshot(w)).toBe(before);
  });

  it("refuses an Admin who has been deactivated, even with an old session", async () => {
    const w = await world();
    await db.membership.update({ where: { id: w.secondAdmin.membershipId }, data: { deactivatedAt: new Date() } });
    const before = await snapshot(w);
    expect((await startAccessRequest(w.secondAdmin, { kind: "member", id: w.subject.membershipId }, db)).status).toBe("denied");
    expect((await erase(w.secondAdmin, w.subject)).status).toBe("denied");
    expect(await snapshot(w)).toBe(before);
  });

  it("offers every member, client user and invited person of this workspace, and nobody else", async () => {
    const w = await world();
    await db.invitation.create({
      data: {
        workspaceId: w.a.admin.workspaceId,
        email: `invited-${hex()}@example.test`,
        role: "MANAGER",
        invitedById: w.firstAdmin.membershipId,
        tokenHash: hex(),
        expires: new Date(Date.now() + 86_400_000),
      },
    });
    const read = await openStartRequest(w.firstAdmin, "Alpha", db);
    if (read.status !== "ok") throw new Error("denied");
    const emails = read.view.choices.map((c) => c.email);
    for (const p of [w.firstAdmin, w.secondAdmin, w.manager, w.subject, w.guest, w.client]) {
      expect(emails, p.role).toContain(p.email);
    }
    expect(emails).not.toContain(w.bravo.email);
    expect(read.view.choices.some((c) => c.roleText.startsWith("Invited"))).toBe(true);
    expect(read.view.choices.find((c) => c.email === w.client.email)?.roleText).toMatch(/^Client, /);
    expect(read.view.choices.find((c) => c.you)?.email).toBe(w.firstAdmin.email);
  });
});

describe("tenant isolation", () => {
  it("never lists, reads, starts or downloads another workspace's request or person", async () => {
    const w = await world();
    const mineStarted = await startAccessRequest(w.firstAdmin, { kind: "member", id: w.subject.membershipId }, db);
    if (mineStarted.status !== "ok") throw new Error(JSON.stringify(mineStarted));
    const outsider = w.b.admin;
    const before = await countRequests(w.b.admin.workspaceId);
    // B's Admin names A's person: the same answer as for an id that does not exist.
    const foreign = { kind: "member", id: w.subject.membershipId } as const;
    const missing = { kind: "member", id: randomUUID() } as const;
    for (const chosen of [foreign, missing]) {
      expect((await startAccessRequest(outsider, chosen, db)).status).toBe("not-found");
      expect((await startErasureRequest(outsider, chosen, db)).status).toBe("not-found");
      expect((await previewErasureOf(outsider, chosen, db)).status).toBe("not-found");
    }
    expect((await eraseSubject(outsider, foreign, w.subject.email, db)).status).toBe("not-found");
    expect((await openDataRequest(outsider, mineStarted.id, db)).status).toBe("not-found");
    expect((await openDataRequestDownload(outsider, mineStarted.id, db)).status).toBe("unavailable");
    expect((await reopenRequest(outsider, mineStarted.id, db)).status).toBe("not-found");
    const list = await openDataRequests(outsider, "Bravo", db);
    if (list.status !== "ok") throw new Error("denied");
    expect(list.view.rows).toEqual([]);
    expect(await countRequests(w.b.admin.workspaceId)).toBe(before);
    expect(await forWorkspace(outsider, db).dataRequests.get(mineStarted.id)).toBeNull();
    // And the person is untouched.
    const user = await db.user.findUniqueOrThrow({ where: { id: w.subject.userId } });
    expect(user.erasedAt).toBeNull();
  });
});

describe("what an erasure may not do", () => {
  it("refuses yourself, whether or not other Admins exist, and changes nothing", async () => {
    const w = await world();
    const before = await snapshot(w);
    const requests = await countRequests(w.a.admin.workspaceId);
    const me = { kind: "member", id: w.firstAdmin.membershipId } as const;
    expect((await previewErasureOf(w.firstAdmin, me, db)).status).toBe("self");
    expect((await startErasureRequest(w.firstAdmin, me, db)).status).toBe("self");
    expect((await eraseSubject(w.firstAdmin, me, w.firstAdmin.email, db)).status).toBe("self");
    expect(await countRequests(w.a.admin.workspaceId)).toBe(requests);
    const user = await db.user.findUniqueOrThrow({ where: { id: w.firstAdmin.userId } });
    expect(user.erasedAt).toBeNull();
    expect(user.email).toBe(w.firstAdmin.email);
    expect(await snapshot(w)).toBe(before);
    // The start screen says so before anything is asked.
    const read = await openStartRequest(w.firstAdmin, "Alpha", db);
    if (read.status !== "ok") throw new Error("denied");
    expect(read.view.choices.find((c) => c.you)?.erasable).toBe("self");
    expect(read.view.choices.find((c) => c.email === w.secondAdmin.email)?.erasable).toBeNull();
  });

  it("refuses the last active Admin, in the preview, on starting, and again inside the transaction", async () => {
    const w = await world();
    // Only one active Admin is left: the second is deactivated.
    await db.membership.update({ where: { id: w.secondAdmin.membershipId }, data: { deactivatedAt: new Date() } });
    const me = { kind: "member", id: w.firstAdmin.membershipId } as const;
    expect((await previewErasureOf(w.firstAdmin, me, db)).status).toBe("last-admin");
    expect((await startErasureRequest(w.firstAdmin, me, db)).status).toBe("last-admin");
    const read = await openStartRequest(w.firstAdmin, "Alpha", db);
    if (read.status !== "ok") throw new Error("denied");
    expect(read.view.choices.find((c) => c.you)?.erasable).toBe("last-admin");
    // A request that exists, run by the store itself (a page that was already open):
    // the transaction counts the Admins again and refuses.
    const request = await forWorkspace(w.firstAdmin, db).transaction(async (tx) => {
      await tx.tasks.holdNumbering();
      return tx.dataRequests.begin({
        kind: "ERASURE",
        requestedById: w.firstAdmin.membershipId,
        subject: { kind: "member", id: w.firstAdmin.membershipId, role: "ADMIN" },
      });
    });
    const outcome = await eraseMember(
      { asker: w.firstAdmin, requestId: request.id, membershipId: w.firstAdmin.membershipId, now: new Date() },
      db,
    );
    expect(outcome.status).toBe("last-admin");
    expect((await db.user.findUniqueOrThrow({ where: { id: w.firstAdmin.userId } })).erasedAt).toBeNull();
    expect((await db.dataRequest.findUniqueOrThrow({ where: { id: request.id } })).status).toBe("PREPARING");
  });

  it("refuses when the Admin who asked lost the right between the page and the run", async () => {
    const w = await world();
    const begun = await startErasureRequest(w.firstAdmin, { kind: "member", id: w.subject.membershipId }, db);
    if (begun.status !== "ok") throw new Error(JSON.stringify(begun));
    await db.membership.update({ where: { id: w.firstAdmin.membershipId }, data: { role: "MANAGER" } });
    const before = await snapshot(w);
    const outcome = await eraseMember(
      { asker: w.firstAdmin, requestId: begun.id, membershipId: w.subject.membershipId, now: new Date() },
      db,
    );
    expect(outcome.status).toBe("forbidden");
    expect(await snapshot(w)).toBe(before);
    expect((await db.user.findUniqueOrThrow({ where: { id: w.subject.userId } })).erasedAt).toBeNull();
  });

  it("lets two Admins erase each other at once only one way: at most one of them is erased", async () => {
    const w = await world();
    const results = await Promise.all([
      erase(w.firstAdmin, w.secondAdmin),
      eraseSubject(
        w.secondAdmin,
        { kind: "member", id: w.firstAdmin.membershipId },
        w.firstAdmin.email,
        db,
      ),
    ]);
    const done = results.filter((r) => r.status === "ok").length;
    expect(done).toBeLessThanOrEqual(1);
    const active = await db.membership.count({
      where: { workspaceId: w.a.admin.workspaceId, role: "ADMIN", deactivatedAt: null },
    });
    expect(active).toBeGreaterThanOrEqual(1);
  });

  it("still allows an access copy for yourself", async () => {
    const w = await world();
    const mine = await startAccessRequest(w.firstAdmin, { kind: "member", id: w.firstAdmin.membershipId }, db);
    expect(mine.status).toBe("ok");
  });

  it("asks for the person's exact email and creates nothing for a wrong one", async () => {
    const w = await world();
    const requests = await countRequests(w.a.admin.workspaceId);
    const before = await snapshot(w);
    const chosen = { kind: "member", id: w.subject.membershipId } as const;
    for (const typed of ["", "someone.else@example.test", w.subject.email.slice(0, -1), undefined, 42]) {
      const answer = await eraseSubject(w.firstAdmin, chosen, typed, db);
      expect(answer.status, String(typed)).toBe("email-mismatch");
    }
    expect(await countRequests(w.a.admin.workspaceId)).toBe(requests);
    expect(await snapshot(w)).toBe(before);
  });
});

describe("an erasure", () => {
  let w: World;
  let id: string;
  let when: Date;
  let tasksBefore: number;
  let historyBefore: number;
  beforeAll(async () => {
    w = await world();
    when = new Date("2026-12-21T11:32:00Z");
    tasksBefore = await db.task.count({ where: { workspaceId: w.a.admin.workspaceId } });
    historyBefore = await db.activityEntry.count({ where: { workspaceId: w.a.admin.workspaceId } });
    const done = await erase(w.firstAdmin, w.subject, { now: when });
    if (done.status !== "ok") throw new Error(JSON.stringify(done));
    id = done.id;
  });

  it("anonymises the person: name, email, phone, WhatsApp choice, and ends their access", async () => {
    const user = await db.user.findUniqueOrThrow({ where: { id: w.subject.userId } });
    expect(user.name).toBe(ERASED_NAME);
    expect(user.email).toMatch(/^erased-[0-9a-f]{16}@erased\.invalid$/);
    expect(user.phone).toBeNull();
    expect(user.whatsappOptInAt).toBeNull();
    expect(user.whatsappOptOutAt).toBeNull();
    expect(user.erasedAt).toEqual(when);
    for (const text of [w.subject.name, w.subject.email, w.subject.phone!]) {
      expect(JSON.stringify(user)).not.toContain(text);
    }
    const membership = await db.membership.findUniqueOrThrow({ where: { id: w.subject.membershipId } });
    expect(membership.deactivatedAt).toEqual(when);
    expect(membership.role).toBe("MEMBER");
  });

  it("ends their sessions and sign-in links, and the erased person cannot sign in", async () => {
    expect(await db.session.count({ where: { userId: w.subject.userId } })).toBe(0);
    expect(await db.verificationToken.count({ where: { identifier: w.subject.email } })).toBe(0);
    expect(await findActiveActor({ userId: w.subject.userId }, db)).toBeNull();
    expect(await findActiveActor({ email: w.subject.email }, db)).toBeNull();
    // Their old address belongs to nobody: a sign-in link for it finds no account.
    expect(await db.user.findUnique({ where: { email: w.subject.email } })).toBeNull();
  });

  it("redacts what they wrote, and nothing that others wrote", async () => {
    const theirs = await db.comment.findMany({ where: { authorId: w.subject.membershipId } });
    expect(theirs).toHaveLength(2);
    for (const comment of theirs) expect(comment.body).toBe(REDACTED_TEXT);
    // Another person's comment that names them is left as written.
    const mention = await db.comment.findUniqueOrThrow({ where: { id: w.mine.mention.id } });
    expect(mention.body).toBe(w.mine.mention.body);
    expect(await db.commentMention.count({ where: { membershipId: w.subject.membershipId } })).toBe(1);
    // The description they wrote is gone; the one an Admin wrote is not.
    const second = await db.task.findUniqueOrThrow({ where: { id: w.mine.second.id } });
    expect(second.description).toBe("");
    expect(second.version).toBe(w.mine.second.version + 1);
    const first = await db.task.findUniqueOrThrow({ where: { id: w.a.task.id } });
    expect(first.description).toBe("Written by the first Admin");
  });

  it("keeps the history consistent: the entries stay, only their typed text is replaced", async () => {
    const entries = await db.activityEntry.findMany({
      where: { workspaceId: w.a.admin.workspaceId, actorId: w.subject.membershipId },
      orderBy: { sequence: "asc" },
    });
    expect(entries.map((e) => e.field)).toEqual(["description", "checklist", "priority"]);
    expect(entries[0].newValue).toBe(REDACTED_TEXT);
    expect(entries[1].newValue).toBe(REDACTED_TEXT);
    expect(entries[1].oldValue).toBeNull();
    // Values that are not text a person typed stay.
    expect(entries[2]).toMatchObject({ oldValue: "LOW", newValue: "HIGH" });
    // Tasks and the membership the history points at are all still there.
    expect(await db.task.count({ where: { workspaceId: w.a.admin.workspaceId } })).toBe(tasksBefore);
    expect(await db.activityEntry.count({ where: { workspaceId: w.a.admin.workspaceId } })).toBe(historyBefore);
    expect(await db.membership.count({ where: { id: w.subject.membershipId } })).toBe(1);
  });

  it("deletes their notifications and skips what was queued for them, and sends nothing more", async () => {
    expect(await db.notification.count({ where: { recipientId: w.subject.membershipId } })).toBe(0);
    expect((await db.outboundWhatsApp.findUniqueOrThrow({ where: { id: w.mine.queued.id } })).status).toBe("SKIPPED");
    // A message that was already sent stays as a record of what happened.
    expect((await db.outboundWhatsApp.findUniqueOrThrow({ where: { id: w.mine.sentWhatsApp.id } })).status).toBe("SENT");
  });

  it("clears their address from invitations, sent email and imported cells", async () => {
    const invitation = await db.invitation.findUniqueOrThrow({ where: { id: w.mine.invitation.id } });
    expect(invitation.email).toMatch(/^erased-[0-9a-f]{16}@erased\.invalid$/);
    for (const id of [w.mine.email.id, w.mine.pendingEmail.id]) {
      const sent = await db.outboundEmail.findUniqueOrThrow({ where: { id } });
      expect(sent.to).toMatch(/@erased\.invalid$/);
      expect(sent.subject).toBe(REDACTED_TEXT);
      expect(sent.body).toBe(REDACTED_TEXT);
    }
    expect((await db.outboundEmail.findUniqueOrThrow({ where: { id: w.mine.pendingEmail.id } })).status).toBe("SKIPPED");
    expect((await db.outboundEmail.findUniqueOrThrow({ where: { id: w.mine.email.id } })).status).toBe("SENT");
    const row = await db.importRow.findUniqueOrThrow({ where: { id: w.mine.row.id } });
    expect(row.cells).toEqual(["Call", "", "", "unrelated"]);
  });

  it("leaves uploaded files, and lists the names of the ones the person uploaded", async () => {
    const kept = await db.deliverable.findMany({ where: { addedById: w.subject.membershipId } });
    expect(kept.map((d) => d.fileName)).toEqual([w.mine.fileName]);
    const request = await db.dataRequest.findUniqueOrThrow({ where: { id } });
    expect(readSummary(request.summary).kept.files).toEqual([w.mine.fileName]);
  });

  it("does not touch the consent history: it is evidence", async () => {
    const records = await db.consentRecord.findMany({ where: { userId: w.subject.userId } });
    expect(records.map((r) => `${r.kind}:${r.action}`).sort()).toEqual(["PRIVACY_NOTICE:ACCEPTED", "WHATSAPP:GRANTED"]);
    // And the database still refuses to change it, even by someone who erases.
    await expect(db.consentRecord.deleteMany({ where: { userId: w.subject.userId } })).rejects.toThrow();
  });

  it("leaves everyone else's data and the other workspace as it was", async () => {
    const other = await db.user.findUniqueOrThrow({ where: { id: w.secondAdmin.userId } });
    expect(other).toMatchObject({ name: w.secondAdmin.name, email: w.secondAdmin.email, erasedAt: null });
    expect(await db.notification.count({ where: { recipientId: w.secondAdmin.membershipId } })).toBeGreaterThan(0);
    const bravo = await db.user.findUniqueOrThrow({ where: { id: w.bravo.userId } });
    expect(bravo).toMatchObject({ name: w.bravo.name, email: w.bravo.email, phone: w.bravo.phone, erasedAt: null });
    expect(await db.session.count({ where: { userId: w.bravo.userId } })).toBe(1);
    expect(await db.verificationToken.count({ where: { identifier: w.bravo.email } })).toBe(1);
    const bravoComments = await db.comment.findMany({ where: { authorId: w.bravo.membershipId }, orderBy: { id: "asc" } });
    expect(bravoComments.map((c) => c.body).sort()).toEqual(w.theirs.comments.map((c) => c.body).sort());
    expect((await db.task.findUniqueOrThrow({ where: { id: w.theirs.second.id } })).description).toBe(
      w.theirs.second.description,
    );
    expect((await db.outboundWhatsApp.findUniqueOrThrow({ where: { id: w.theirs.queued.id } })).status).toBe("PENDING");
    expect((await db.outboundEmail.findUniqueOrThrow({ where: { id: w.theirs.email.id } })).to).toBe(w.bravo.email);
    expect((await db.invitation.findUniqueOrThrow({ where: { id: w.theirs.invitation.id } })).email).toBe(w.bravo.email);
    expect((await db.importRow.findUniqueOrThrow({ where: { id: w.theirs.row.id } })).cells).toContain(w.bravo.name);
    const bravoHistory = await db.activityEntry.findMany({
      where: { workspaceId: w.b.admin.workspaceId, actorId: w.bravo.membershipId, field: "checklist" },
    });
    expect(bravoHistory.every((e) => e.newValue !== REDACTED_TEXT)).toBe(true);
  });

  it("writes an audit record with no personal data, a reference, and what was done", async () => {
    const request = await db.dataRequest.findUniqueOrThrow({ where: { id } });
    expect(request).toMatchObject({
      kind: "ERASURE",
      status: "DONE",
      subjectMembershipId: w.subject.membershipId,
      subjectRole: "MEMBER",
      requestedById: w.firstAdmin.membershipId,
      failure: null,
    });
    expect(request.finishedAt).toEqual(when);
    const raw = JSON.stringify(request);
    for (const personal of [w.subject.name, w.subject.email, w.subject.phone!, w.mine.secretComment]) {
      expect(raw, personal).not.toContain(personal);
    }
    const summary = readSummary(request.summary);
    expect(summary.removed).toMatchObject({
      comments: 2,
      descriptions: 1,
      history: 2,
      notifications: 1,
      sessions: 1,
      whatsapp: 1,
      invitations: 1,
      emails: 2,
      cells: 2,
    });
    expect(summary.kept.mentions).toBe(1);
    expect(summary.kept.history).toBe(3);
    expect(summary.kept.tasks).toBe(0);
    // The page shows the person as erased, with the reference, and not by name.
    const detail = await openDataRequest(w.firstAdmin, id, db);
    if (detail.status !== "ok") throw new Error("not ok");
    expect(detail.view).toMatchObject({ phase: "done", person: ERASED_NAME, erased: true, confirmEmail: null });
    expect(detail.view.reference).toBe(referenceOf(request.number));
    const list = await openDataRequests(w.firstAdmin, "Alpha", db);
    if (list.status !== "ok") throw new Error("denied");
    const row = list.view.rows.find((r) => r.id === id)!;
    expect(row).toMatchObject({ person: ERASED_NAME, detail: `Ref ${referenceOf(request.number)}`, phase: "done" });
    expect(JSON.stringify(list.view)).not.toContain(w.subject.name);
  });

  it("is safe to run again: nothing more changes, no second request is made", async () => {
    const before = await snapshot(w);
    const requests = await countRequests(w.a.admin.workspaceId);
    const again = await erase(w.firstAdmin, { ...w.subject, email: (await db.user.findUniqueOrThrow({ where: { id: w.subject.userId } })).email });
    expect(again.status).toBe("already");
    expect(await countRequests(w.a.admin.workspaceId)).toBe(requests);
    expect(await snapshot(w)).toBe(before);
    // Their old address no longer names anyone.
    expect((await eraseSubject(w.firstAdmin, { kind: "member", id: w.subject.membershipId }, w.subject.email, db)).status).toBe("email-mismatch");
    // And an erased person is not offered any more.
    const read = await openStartRequest(w.firstAdmin, "Alpha", db);
    if (read.status !== "ok") throw new Error("denied");
    expect(read.view.choices.map((c) => c.email)).not.toContain(w.subject.email);
    expect((await startAccessRequest(w.firstAdmin, { kind: "member", id: w.subject.membershipId }, db)).status).toBe("not-found");
  });
});

describe("an erasure that fails", () => {
  it("rolls back every step, says where it stopped, and can be tried again to the same result", async () => {
    const w = await world();
    const before = await snapshot(w);
    const chosen = { kind: "member", id: w.subject.membershipId } as const;
    // A real failure inside the comments step: the database refuses the update.
    const guard = `fail_${hex()}`;
    await db.$executeRawUnsafe(
      `CREATE FUNCTION ${guard}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused for the test'; END; $$`,
    );
    await db.$executeRawUnsafe(
      `CREATE TRIGGER ${guard} BEFORE UPDATE ON comments FOR EACH ROW WHEN (OLD.workspace_id = '${w.a.admin.workspaceId}') EXECUTE FUNCTION ${guard}()`,
    );
    const failed = await eraseSubject(w.firstAdmin, chosen, w.subject.email, db);
    expect(failed.status).toBe("failed");
    if (failed.status !== "failed") throw new Error("expected a failure");

    // Nothing the earlier step did stays: the account is as it was, with its sessions.
    expect(await snapshot(w)).toBe(before);
    const request = await db.dataRequest.findUniqueOrThrow({ where: { id: failed.id } });
    expect(request).toMatchObject({ status: "FAILED", failure: "comments", summary: null });
    const view = await openDataRequest(w.firstAdmin, failed.id, db);
    if (view.status !== "ok") throw new Error("not ok");
    expect(view.view).toMatchObject({ phase: "failed", failure: "comments", confirmEmail: w.subject.email });
    expect(view.view.person).toBe(w.subject.name);

    // Trying again asks for the email again, and fails the same way while the cause stays.
    expect((await retryErasure(w.firstAdmin, failed.id, "wrong@example.test", db)).status).toBe("email-mismatch");
    expect((await db.dataRequest.findUniqueOrThrow({ where: { id: failed.id } })).status).toBe("FAILED");
    expect((await retryErasure(w.firstAdmin, failed.id, w.subject.email, db)).status).toBe("failed");
    expect(await snapshot(w)).toBe(before);
    expect(await countRequests(w.a.admin.workspaceId)).toBe(1);

    // The cause goes away: the same request is run to the end.
    await db.$executeRawUnsafe(`DROP TRIGGER ${guard} ON comments`);
    await db.$executeRawUnsafe(`DROP FUNCTION ${guard}()`);
    const retried = await retryErasure(w.firstAdmin, failed.id, w.subject.email, db);
    expect(retried).toEqual({ status: "ok", id: failed.id });
    const done = await db.dataRequest.findUniqueOrThrow({ where: { id: failed.id } });
    expect(done).toMatchObject({ status: "DONE", failure: null });
    expect(readSummary(done.summary).removed.comments).toBe(2);
    expect((await db.user.findUniqueOrThrow({ where: { id: w.subject.userId } })).erasedAt).not.toBeNull();
    // Running it once more does nothing.
    expect((await retryErasure(w.firstAdmin, failed.id, "anything", db)).status).toBe("already");
    expect(await countRequests(w.a.admin.workspaceId)).toBe(1);
  });

  it("stops at the step that failed, and a failing eraser undoes the whole erasure", async () => {
    const w = await world();
    const chosen = { kind: "member", id: w.subject.membershipId } as const;
    const before = await snapshot(w);
    const seen: string[] = [];
    const broken: Eraser = {
      key: "email-text",
      label: "Stored inbound email text",
      erase: async ({ email }) => {
        seen.push(email);
        throw new Error("cannot reach the store");
      },
    };
    const failed = await eraseSubject(w.firstAdmin, chosen, w.subject.email, db, { erasers: [broken] });
    expect(failed.status).toBe("failed");
    expect(seen).toEqual([w.subject.email]);
    expect(await snapshot(w)).toBe(before);
    if (failed.status !== "failed") throw new Error("expected a failure");
    expect((await db.dataRequest.findUniqueOrThrow({ where: { id: failed.id } })).failure).toBe("records");

    // A hook that fails in the first step, then the last one.
    for (const step of ["account", "comments", "records"] as const) {
      const hit = await retryErasure(w.firstAdmin, failed.id, w.subject.email, db, {
        hooks: {
          beforeStep: (name) => {
            if (name === step) throw new Error(`stop at ${step}`);
          },
        },
      });
      expect(hit.status).toBe("failed");
      expect(await snapshot(w)).toBe(before);
      expect((await db.dataRequest.findUniqueOrThrow({ where: { id: failed.id } })).failure).toBe(step);
    }
    expect(ErasureStepError.name).toBe("ErasureStepError");
  });

  it("runs a registered eraser inside the transaction and counts what it removed", async () => {
    const w = await world();
    const eraser: Eraser = {
      key: "email-text",
      label: "Stored inbound email text",
      erase: async ({ tx, workspaceId, email, membershipId, userId }) => {
        expect(membershipId).toBe(w.subject.membershipId);
        expect(workspaceId).toBe(w.a.admin.workspaceId);
        // It is told who they were, and sees the account as the erasure has left it so far.
        expect(email).toBe(w.subject.email);
        const [row] = await tx.$queryRawUnsafe<{ name: string }[]>(
          "SELECT name FROM users WHERE id = $1",
          userId,
        );
        expect(row.name).toBe(ERASED_NAME);
        return tx.$executeRawUnsafe(
          `UPDATE import_rows SET reason = $1 WHERE workspace_id = $2`,
          "erased by the registered eraser",
          workspaceId,
        );
      },
    };
    const done = await erase(w.firstAdmin, w.subject, { erasers: [eraser] });
    if (done.status !== "ok") throw new Error(JSON.stringify(done));
    const request = await db.dataRequest.findUniqueOrThrow({ where: { id: done.id } });
    expect(readSummary(request.summary).extra).toEqual([
      { key: "email-text", label: "Stored inbound email text", count: 1 },
    ]);
    expect((await db.importRow.findUniqueOrThrow({ where: { id: w.mine.row.id } })).reason).toBe(
      "erased by the registered eraser",
    );
  });
});

describe("the email and WhatsApp messages a person sent (E10)", () => {
  /** A task made from an email, logged under its owner as the pipeline does. */
  async function emailed(w: World, from: string, owner: Person, text: string) {
    const { workspaceId } = w.a.admin;
    const task = await db.task.create({
      data: {
        workspaceId,
        number: 900 + Math.floor(Math.random() * 900_000),
        title: `Emailed ${hex()}`,
        description: text,
        ownerId: owner.membershipId,
        assignedById: owner.membershipId,
        statusId: w.a.task.statusId,
      },
    });
    await db.activityEntry.create({
      data: {
        workspaceId,
        entityType: "task",
        entityId: task.id,
        actorId: owner.membershipId,
        field: "description",
        newValue: text,
        source: "EMAIL",
      },
    });
    const message = await db.inboundMessage.create({
      data: {
        workspaceId,
        channel: "EMAIL",
        dedupeKey: hex(),
        receivedAt: new Date(),
        senderHash: hashSender(from),
        outcome: "CREATED",
        taskId: task.id,
        subject: `Subject ${text}`,
        body: text,
        sender: `Someone <${from}>`,
        skippedFiles: ["type|private.exe"],
      },
    });
    return { task, message };
  }

  it("are emptied with the description they gave a task; other people's messages and rules stay", async () => {
    const w = await world();
    const { workspaceId } = w.a.admin;
    const text = `private words ${hex()}`;
    const theirs = await emailed(w, w.subject.email, w.manager, text);
    // The erased person owns this one, but a stranger wrote it.
    const stranger = await emailed(w, "stranger@example.test", w.subject, `stranger ${hex()}`);
    // A WhatsApp reply from a number they no longer have: found by the change it made.
    const whatsapp = await db.inboundMessage.create({
      data: {
        workspaceId,
        channel: "WHATSAPP",
        dedupeKey: hex(),
        receivedAt: new Date(),
        senderHash: hashSender("+910000000000"),
        outcome: "UPDATED",
        taskId: w.a.task.id,
        body: `on my way ${hex()}`,
        sender: `${w.subject.name} (WhatsApp, number not shown)`,
      },
    });
    await db.activityEntry.create({
      data: {
        workspaceId,
        entityType: "task",
        entityId: w.a.task.id,
        actorId: w.subject.membershipId,
        field: "dueDate",
        newValue: "2026-12-30",
        source: "WHATSAPP",
        sourceMessageId: whatsapp.id,
      },
    });
    const rule = { workspaceId, kind: "EMAIL" as const };
    await db.allowedSender.create({ data: { ...rule, value: w.subject.email } });
    await db.allowedSender.create({
      data: { ...rule, value: `${hex()}@example.test`, membershipId: w.subject.membershipId },
    });
    const kept = await db.allowedSender.create({ data: { ...rule, value: "stranger@example.test" } });

    // Their access copy has both messages, and not the stranger's.
    const tables = await gatherAccessTables(workspaceId, { kind: "member", id: w.subject.membershipId }, db);
    expect(tables?.find((t) => t.file === "messages")?.rows.map((r) => r.id).sort()).toEqual(
      [theirs.message.id, whatsapp.id].sort(),
    );

    const done = await erase(w.firstAdmin, w.subject);
    if (done.status !== "ok") throw new Error(JSON.stringify(done));
    for (const id of [theirs.message.id, whatsapp.id]) {
      const row = await db.inboundMessage.findUniqueOrThrow({ where: { id } });
      expect(row).toMatchObject({ subject: null, body: null, sender: null, skippedFiles: [] });
      expect([hashSender(w.subject.email), hashSender("+910000000000")]).not.toContain(row.senderHash);
    }
    expect((await db.task.findUniqueOrThrow({ where: { id: theirs.task.id } })).description).toBe("");
    const log = await db.activityEntry.findFirstOrThrow({
      where: { entityId: theirs.task.id, field: "description" },
    });
    expect(log.newValue).toBe(REDACTED_TEXT);
    // The link from the history to its (now empty) message is untouched.
    expect(await db.activityEntry.count({ where: { sourceMessageId: whatsapp.id } })).toBe(1);

    expect(await db.inboundMessage.findUniqueOrThrow({ where: { id: stranger.message.id } })).toEqual(stranger.message);
    expect((await db.task.findUniqueOrThrow({ where: { id: stranger.task.id } })).description).toBe(
      stranger.task.description,
    );
    expect(await db.allowedSender.findMany({ where: { workspaceId }, select: { id: true } })).toEqual([{ id: kept.id }]);
    const request = await db.dataRequest.findUniqueOrThrow({ where: { id: done.id } });
    expect(readSummary(request.summary).extra).toMatchObject([
      { key: "inbound-messages", count: 4 },
      { key: "sent-messages", count: 0 },
    ]);
  });

  it("leaves a description that someone has rewritten since", async () => {
    const w = await world();
    const { task } = await emailed(w, w.subject.email, w.manager, `private ${hex()}`);
    await db.task.update({ where: { id: task.id }, data: { description: "Rewritten by the manager" } });
    await db.activityEntry.create({
      data: {
        workspaceId: w.a.admin.workspaceId,
        entityType: "task",
        entityId: task.id,
        actorId: w.manager.membershipId,
        field: "description",
        oldValue: task.description,
        newValue: "Rewritten by the manager",
        source: "APP",
      },
    });
    const done = await erase(w.firstAdmin, w.subject);
    expect(done.status).toBe("ok");
    expect((await db.task.findUniqueOrThrow({ where: { id: task.id } })).description).toBe("Rewritten by the manager");
    // The log must not keep the erased text as the "before" of that edit either.
    expect(await db.activityEntry.count({ where: { entityId: task.id, oldValue: task.description } })).toBe(0);
  });
});

describe("the messages the app sent about a person (S141)", () => {
  /** "table: row" for every row of the database that holds one of these texts. */
  async function rowsWith(words: string[]) {
    const tables = await db.$queryRaw<{ name: string }[]>`
      SELECT table_name AS name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`;
    const found: string[] = [];
    for (const { name } of tables) {
      const rows = await db.$queryRawUnsafe<{ id: string | null }[]>(
        `SELECT to_jsonb(t)->>'id' AS id FROM "${name}" t
          WHERE EXISTS (SELECT 1 FROM unnest($1::text[]) AS w WHERE strpos(lower(to_jsonb(t)::text), lower(w)) > 0)`,
        words,
      );
      found.push(...rows.map((row) => `${name}: ${row.id}`));
    }
    return found.sort();
  }

  it("keep nothing of them, wherever it was, and the messages still make sense", async () => {
    const w = await world();
    const { workspaceId } = w.a.admin;
    const { subject, manager } = w;
    const secret = `call me at home ${hex()}`;
    const facts = {
      recipientName: manager.name,
      key: "T-1",
      title: "Homepage",
      client: "Acme",
      taskUrl: "https://tasks.example.test/tasks/T-1",
      settingsUrl: "https://tasks.example.test/profile",
      actorName: subject.name,
      due: null,
    };
    const mentioned = mentionedMessage({ ...facts, comment: secret, commentedAt: new Date() });
    const assigned = assignedMessage(facts);
    const mail = (status: "SENT" | "PENDING" | "FAILED", message: { subject: string; body: string }, inWorkspace = workspaceId) =>
      db.outboundEmail.create({ data: { workspaceId: inWorkspace, to: manager.email, ...message, status } });
    const chat = (status: "SENT" | "PENDING", params: Record<string, string>, userId = manager.userId, inWorkspace = workspaceId) =>
      db.outboundWhatsApp.create({ data: { workspaceId: inWorkspace, userId, template: "task_mentioned", params, status } });

    const sent = await mail("SENT", mentioned.email);
    const waiting = await mail("PENDING", assigned.email);
    const retried = await mail("FAILED", mentioned.email);
    const unrelated = await mail("SENT", { subject: "Homepage", body: `Hello ${manager.name}` });
    const elsewhere = await mail("SENT", mentioned.email, w.b.admin.workspaceId);
    const sentChat = await chat("SENT", mentioned.whatsapp.params);
    const waitingChat = await chat("PENDING", assigned.whatsapp.params);
    const ownChat = await chat("SENT", { name: subject.name.split(" ")[0], link: "https://tasks.example.test" }, subject.userId);
    await db.outboundWhatsApp.update({ where: { id: ownChat.id }, data: { lastError: `No such number ${subject.phone}` } });
    await db.outboundEmail.update({ where: { id: w.mine.email.id }, data: { lastError: `Unknown user ${subject.email}` } });
    const rule = await db.recurrenceRule.create({
      data: {
        workspaceId,
        title: "Weekly report",
        clientId: w.a.client.id,
        ownerId: subject.membershipId,
        createdById: w.firstAdmin.membershipId,
        freq: "WEEKLY",
        weekdays: [1],
        checklist: [],
        startDate: new Date("2026-12-07T00:00:00Z"),
      },
    });
    const run = await db.recurrenceRun.create({
      data: { workspaceId, ruleId: rule.id, runDay: new Date("2026-12-07T00:00:00Z"), kind: "SKIPPED", ownerName: subject.name },
    });
    const personal = [subject.name, subject.email, subject.phone!, secret];
    expect((await rowsWith(personal)).length).toBeGreaterThan(10);

    const done = await erase(w.firstAdmin, subject);
    if (done.status !== "ok") throw new Error(JSON.stringify(done));

    // Only what the page says is left as written: a comment by somebody else. And
    // the other workspace, where this person never was.
    expect(await rowsWith(personal)).toEqual(
      [`comments: ${w.mine.mention.id}`, `outbound_emails: ${elsewhere.id}`].sort(),
    );

    const email = (id: string) => db.outboundEmail.findUniqueOrThrow({ where: { id } });
    const whatsapp = (id: string) => db.outboundWhatsApp.findUniqueOrThrow({ where: { id } });
    expect((await email(sent.id)).body).toContain(`"${REDACTED_TEXT}"\n  ${ERASED_NAME}, `);
    // One that waits is still sent, to the same person and with the rest of its text.
    expect(await email(waiting.id)).toMatchObject({ status: "PENDING", to: manager.email });
    expect((await email(waiting.id)).body).toContain(`${ERASED_NAME} assigned you a task.`);
    expect((await email(waiting.id)).body).toContain(facts.taskUrl);
    expect((await email(retried.id)).status).toBe("FAILED");
    expect(await email(unrelated.id)).toEqual(unrelated);
    expect((await whatsapp(sentChat.id)).params).toEqual({ ...mentioned.whatsapp.params, actor: ERASED_NAME });
    expect(await whatsapp(waitingChat.id)).toMatchObject({
      status: "PENDING",
      params: { ...assigned.whatsapp.params, actor: ERASED_NAME },
    });
    expect(await whatsapp(ownChat.id)).toMatchObject({ params: {}, status: "SENT", lastError: null });
    expect((await db.recurrenceRun.findUniqueOrThrow({ where: { id: run.id } })).ownerName).toBe(ERASED_NAME);

    // 3 emails, 2 messages to a colleague, 1 of their own, 1 run.
    const request = await db.dataRequest.findUniqueOrThrow({ where: { id: done.id } });
    expect(readSummary(request.summary).extra).toContainEqual(expect.objectContaining({ key: "sent-messages", count: 7 }));
  });

  it("keep nothing of the name and address they had before, or of one they asked for (S142)", async () => {
    const w = await world();
    const { workspaceId } = w.a.admin;
    const { subject, manager } = w;
    const old = { name: `Priyanka ${hex()}`, email: `${hex()}@example.test` };
    const asked = `${hex()}@example.test`;
    // An old address that is a colleague's account today, and one that is invited.
    const given = `${hex()}@example.test`;
    const invited = `${hex()}@example.test`;
    await db.user.update({ where: { id: manager.userId }, data: { email: given } });
    await db.formerDetail.createMany({
      data: [
        { userId: subject.userId, name: old.name },
        ...[old.email, given, invited].map((email) => ({ userId: subject.userId, email })),
      ],
    });
    await db.emailChange.create({
      data: { userId: subject.userId, email: asked, tokenHash: hex(), expires: new Date(Date.now() + 86_400_000) },
    });
    const mail = (to: string, subjectLine: string, inWorkspace: string | null = workspaceId) =>
      db.outboundEmail.create({
        data: { workspaceId: inWorkspace, to, subject: subjectLine, body: `Hello ${old.name}`, status: "SENT" },
      });
    await mail(old.email, "Reminder");
    await mail(asked, "Confirm your new Open Task email address", null);
    await mail(manager.email, `${old.name} assigned you a task`);
    const notTheirs = await db.outboundEmail.create({
      data: { workspaceId, to: given, subject: "Reminder", body: "Please look", status: "SENT" },
    });
    await db.verificationToken.create({
      data: { identifier: old.email, token: hex(), expires: new Date(Date.now() + 86_400_000) },
    });
    const invite = (email: string, acceptedAt: Date | null) =>
      db.invitation.create({
        data: {
          workspaceId,
          email,
          role: "MEMBER",
          invitedById: w.secondAdmin.membershipId,
          tokenHash: hex(),
          expires: new Date(Date.now() + 86_400_000),
          acceptedAt,
        },
      });
    await invite(old.email, new Date());
    const waiting = await invite(invited, null);
    await db.importRow.update({ where: { id: w.mine.row.id }, data: { cells: ["Call", old.email, old.name, "unrelated"] } });
    const message = await db.inboundMessage.create({
      data: {
        workspaceId,
        channel: "EMAIL",
        dedupeKey: hex(),
        receivedAt: new Date(),
        senderHash: hashSender(old.email),
        outcome: "CREATED",
        subject: "Hello",
        body: "private",
        sender: `Priyanka <${old.email}>`,
        skippedFiles: [],
      },
    });

    // The access copy has them all, and finds what is stored under the old address.
    const tables = await gatherAccessTables(workspaceId, { kind: "member", id: subject.membershipId }, db);
    const rows = (file: string) => tables!.find((t) => t.file === file)!.rows;
    expect(rows("former-details").map((r) => r.name ?? r.email).sort()).toEqual(
      [old.name, old.email, given, invited].sort(),
    );
    expect(rows("email-changes")).toMatchObject([{ email: asked, consumedAt: null }]);
    expect(rows("messages").map((r) => r.id)).toEqual([message.id]);
    expect(rows("invitations").map((r) => r.email)).toEqual(expect.arrayContaining([subject.email, old.email]));
    expect(rows("invitations").map((r) => r.id)).not.toContain(waiting.id);

    expect((await rowsWith([old.name, old.email, asked])).length).toBeGreaterThan(8);
    const done = await erase(w.firstAdmin, subject);
    if (done.status !== "ok") throw new Error(JSON.stringify(done));
    expect(await rowsWith([old.name, old.email, asked])).toEqual([]);
    expect(await db.formerDetail.count({ where: { userId: subject.userId } })).toBe(0);
    expect(await db.inboundMessage.findUniqueOrThrow({ where: { id: message.id } })).toMatchObject({
      body: null,
      sender: null,
    });
    // What belongs to the two others is as it was.
    expect(await db.outboundEmail.findUniqueOrThrow({ where: { id: notTheirs.id } })).toEqual(notTheirs);
    expect(await db.invitation.findUniqueOrThrow({ where: { id: waiting.id } })).toEqual(waiting);
    expect((await db.user.findUniqueOrThrow({ where: { id: manager.userId } })).email).toBe(given);
  });

  it("are cleaned however many there are", async () => {
    const w = await world();
    const { workspaceId } = w.a.admin;
    await db.outboundEmail.createMany({
      data: Array.from({ length: 1201 }, (_, n) => ({
        workspaceId,
        to: w.manager.email,
        subject: `${n} from ${w.subject.name}`,
        body: "Hello",
        status: "SENT" as const,
      })),
    });
    const done = await erase(w.firstAdmin, w.subject);
    expect(done.status).toBe("ok");
    expect(await db.outboundEmail.count({ where: { workspaceId, subject: { contains: w.subject.name } } })).toBe(0);
    expect(await db.outboundEmail.count({ where: { workspaceId, subject: { endsWith: `from ${ERASED_NAME}` } } })).toBe(1201);
  });
});

describe("the activity log stays append-only", () => {
  it("refuses a change, a delete and a truncate outside an erasure", async () => {
    const w = await world();
    const entry = await db.activityEntry.findFirstOrThrow({ where: { workspaceId: w.a.admin.workspaceId } });
    await expect(
      db.activityEntry.updateMany({ where: { id: entry.id }, data: { newValue: REDACTED_TEXT } }),
    ).rejects.toThrow(/append-only/);
    await expect(db.activityEntry.deleteMany({ where: { id: entry.id } })).rejects.toThrow(/append-only/);
    await expect(db.$executeRawUnsafe("TRUNCATE activity_entries CASCADE")).rejects.toThrow(/append-only/);
  });

  it("allows, inside an erasure transaction, only the removal text in place of the text, and no delete", async () => {
    const w = await world();
    const entry = await db.activityEntry.create({
      data: {
        workspaceId: w.a.admin.workspaceId,
        entityType: "task",
        entityId: w.a.task.id,
        actorId: w.subject.membershipId,
        field: "description",
        oldValue: "before",
        newValue: "after",
        source: "APP",
      },
    });
    const inErasure = (run: (tx: Parameters<Parameters<typeof db.$transaction>[0]>[0]) => Promise<unknown>) =>
      db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('opentask.erasure', 'on', true)`;
        return run(tx);
      });
    // Anything but the marker, a different column, or a delete is still refused.
    await expect(
      inErasure((tx) => tx.activityEntry.updateMany({ where: { id: entry.id }, data: { newValue: "something else" } })),
    ).rejects.toThrow(/append-only/);
    await expect(
      inErasure((tx) => tx.activityEntry.updateMany({ where: { id: entry.id }, data: { field: "title", newValue: REDACTED_TEXT } })),
    ).rejects.toThrow(/append-only/);
    await expect(
      inErasure((tx) => tx.activityEntry.updateMany({ where: { id: entry.id }, data: { actorId: w.firstAdmin.membershipId } })),
    ).rejects.toThrow(/append-only/);
    await expect(inErasure((tx) => tx.activityEntry.deleteMany({ where: { id: entry.id } }))).rejects.toThrow(/append-only/);
    // A null value cannot be turned into text.
    const nulls = await db.activityEntry.create({
      data: {
        workspaceId: w.a.admin.workspaceId,
        entityType: "task",
        entityId: w.a.task.id,
        actorId: w.subject.membershipId,
        field: "description",
        oldValue: null,
        newValue: "x",
        source: "APP",
      },
    });
    await expect(
      inErasure((tx) => tx.activityEntry.updateMany({ where: { id: nulls.id }, data: { oldValue: REDACTED_TEXT } })),
    ).rejects.toThrow(/append-only/);
    // The redaction itself works, and ends with the transaction.
    await inErasure((tx) =>
      tx.activityEntry.updateMany({ where: { id: entry.id }, data: { oldValue: REDACTED_TEXT, newValue: REDACTED_TEXT } }),
    );
    expect(await db.activityEntry.findUniqueOrThrow({ where: { id: entry.id } })).toMatchObject({
      oldValue: REDACTED_TEXT,
      newValue: REDACTED_TEXT,
    });
    await expect(
      db.activityEntry.updateMany({ where: { id: nulls.id }, data: { newValue: REDACTED_TEXT } }),
    ).rejects.toThrow(/append-only/);
  });
});

describe("a client user and an invited person", () => {
  it("is erased by the same flow, including the note they left on an approval", async () => {
    const w = await world();
    const { workspaceId } = w.a.admin;
    const deliverable = await db.deliverable.create({
      data: {
        workspaceId,
        taskId: w.a.task.id,
        kind: "LINK",
        url: "https://example.test/doc",
        version: 7,
        addedById: w.firstAdmin.membershipId,
      },
    });
    const approval = await db.approval.create({
      data: {
        workspaceId,
        taskId: w.a.task.id,
        deliverableId: deliverable.id,
        status: "CHANGES_REQUESTED",
        requestedById: w.firstAdmin.membershipId,
        decidedById: w.client.membershipId,
        decidedAt: new Date(),
        decidedVia: "PORTAL",
        note: `Please call ${w.client.name} back`,
      },
    });
    const read = await openStartRequest(w.firstAdmin, "Alpha", db);
    if (read.status !== "ok") throw new Error("denied");
    expect(read.view.choices.find((c) => c.email === w.client.email)?.erasable).toBeNull();
    const done = await erase(w.firstAdmin, w.client);
    if (done.status !== "ok") throw new Error(JSON.stringify(done));
    expect((await db.approval.findUniqueOrThrow({ where: { id: approval.id } })).note).toBe(REDACTED_TEXT);
    const request = await db.dataRequest.findUniqueOrThrow({ where: { id: done.id } });
    expect(request.subjectRole).toBe("CLIENT");
    expect(readSummary(request.summary).removed.approvalNotes).toBe(1);
    expect(await findActiveActor({ userId: w.client.userId }, db)).toBeNull();
  });

  it("deletes the invitation of someone who never joined, and the address in sent email", async () => {
    const w = await world();
    const email = `invited-${hex()}@example.test`;
    const invitation = await db.invitation.create({
      data: {
        workspaceId: w.a.admin.workspaceId,
        email,
        role: "MANAGER",
        invitedById: w.firstAdmin.membershipId,
        tokenHash: hex(),
        expires: new Date(Date.now() + 86_400_000),
      },
    });
    const sent = await db.outboundEmail.create({
      data: { workspaceId: w.a.admin.workspaceId, to: email, subject: "You are invited", body: "Join us", status: "SENT" },
    });
    const chosen = { kind: "invited", id: invitation.id } as const;
    expect((await eraseSubject(w.firstAdmin, chosen, "nobody@example.test", db)).status).toBe("email-mismatch");
    const done = await eraseSubject(w.firstAdmin, chosen, email, db);
    if (done.status !== "ok") throw new Error(JSON.stringify(done));
    expect(await db.invitation.count({ where: { id: invitation.id } })).toBe(0);
    expect((await db.outboundEmail.findUniqueOrThrow({ where: { id: sent.id } })).to).toMatch(/@erased\.invalid$/);
    const request = await db.dataRequest.findUniqueOrThrow({ where: { id: done.id } });
    expect(request).toMatchObject({ status: "DONE", subjectMembershipId: null, subjectRole: "MANAGER" });
    expect(JSON.stringify(request)).not.toContain(email);
    const detail = await openDataRequest(w.firstAdmin, done.id, db);
    if (detail.status !== "ok") throw new Error("not ok");
    expect(detail.view.person).toBe(ERASED_NAME);
  });
});

/**
 * Every column that says who somebody is, and the file of the access copy that
 * holds its rows (S143). `null`: left out, for the reason beside it. A new column
 * fails the test below until it is here.
 */
const COPY_OF: Record<string, string | null> = {
  "activity_entries.actor_id": "activity",
  "allowed_senders.membership_id": "sender-rules",
  "approval_link_tokens.membership_id": "approval-links",
  "approval_messages.membership_id": null, // How a message went; the message itself is in.
  "approvals.decided_by_id": "approvals",
  "approvals.requested_by_id": "approval-requests",
  "client_managers.membership_id": "assigned-clients",
  "comment_mentions.membership_id": "mentions",
  "comments.author_id": "comments",
  "consent_records.user_id": "consent-records",
  "custom_fields.archived_by_id": null, // A setting of the workspace.
  "data_requests.requested_by_id": "data-requests",
  "data_requests.subject_membership_id": "data-requests",
  "deliverables.added_by_id": "deliverables",
  "email_changes.user_id": "email-changes",
  "former_details.user_id": "former-details",
  "import_batches.created_by_id": "imports",
  "import_batches.mapped_by_id": "imports",
  "import_batches.started_by_id": "imports",
  "invitations.invited_by_id": "invitations-they-sent",
  "memberships.user_id": "profile",
  "mode_notices.membership_id": "setup-notices",
  "notification_preferences.membership_id": "notification-settings",
  "notifications.actor_id": null, // Other people's notifications; the change is in activity.
  "notifications.recipient_id": "notifications",
  "outbound_whatsapp.user_id": "whatsapp-sent-to-them",
  "recurrence_rules.created_by_id": "repeating-tasks",
  "recurrence_rules.owner_id": "repeating-tasks",
  "recurrence_rules.stopped_by_id": "repeating-tasks",
  "saved_views.owner_id": "saved-views",
  "sessions.user_id": "sessions",
  "task_watchers.membership_id": "watched-tasks",
  "tasks.assigned_by_id": "tasks",
  "tasks.owner_id": "tasks",
  "tasks.reported_done_by_id": "tasks",
  "workspace_deletions.planned_by_id": "workspace-deletion",
  "workspace_exports.requested_by_id": "workspace-exports",
};
/** With the three that are found by an address or a number, not by such a column. */
const COPY_FILES = [
  ...new Set(Object.values(COPY_OF).filter((file) => file !== null)),
  "messages",
  "invitations",
  "emails-sent-to-them",
];

describe("an access copy", () => {
  async function ask(w: World, asker: WorkActor, subject: Person, now = new Date()) {
    const started = await startAccessRequest(asker, { kind: "member", id: subject.membershipId }, db, now);
    if (started.status !== "ok") throw new Error(JSON.stringify(started));
    const run = await runDueJobs({
      now: new Date(now.getTime() + MINUTE),
      handlers: handlers(),
      db,
      dedupePrefix: accessJobPrefix(started.id),
    });
    expect(run.errors).toEqual([]);
    void w;
    return started.id;
  }

  const zipOf = async (actor: WorkActor, id: string, now = new Date()) => {
    const opened = await openDataRequestDownload(actor, id, db, now, storage());
    if (opened.status !== "ok") throw new Error("not available");
    const chunks: Buffer[] = [];
    for await (const chunk of opened.content) chunks.push(chunk as Buffer);
    return { zip: Buffer.concat(chunks), size: opened.size, fileName: opened.fileName };
  };

  it("holds the person's records and no one else's, and nothing of another workspace", async () => {
    const w = await world();
    const id = await ask(w, w.firstAdmin, w.subject);
    const { zip, size, fileName } = await zipOf(w.firstAdmin, id);
    expect(size).toBe(zip.length);
    expect(fileName).toMatch(/^priya-[0-9a-f]{16}-access-\d{4}-\d{2}-\d{2}\.zip$/);
    const entries = unzipText(zip);
    expect(Object.keys(entries).sort()).toEqual(
      [
        "README.txt",
        "data.json",
        ...COPY_FILES.map((name) => `csv/${name}.csv`),
      ].sort(),
    );
    expect(entries["csv/profile.csv"]).toContain(w.subject.name);
    expect(entries["csv/profile.csv"]).toContain(w.subject.email);
    expect(entries["csv/profile.csv"]).toContain(w.subject.phone!);
    expect(entries["csv/comments.csv"]).toContain(w.mine.secretComment);
    expect(entries["csv/consent-records.csv"]).toContain("WHATSAPP");
    expect(entries["csv/deliverables.csv"]).toContain(w.mine.fileName);
    expect(entries["csv/activity.csv"]).toContain("checklist");
    expect(entries["README.txt"]).toContain("Access copy for");
    const data = JSON.parse(entries["data.json"]) as { tables: Record<string, Record<string, unknown>[]> };
    expect(data.tables.comments).toHaveLength(2);
    expect(data.tables.notifications).toHaveLength(1);
    // Other people's phone numbers and email, and the other workspace, are absent.
    const all = Object.values(entries).join("\n");
    for (const foreign of [
      w.secondAdmin.phone ?? "no-phone",
      w.bravo.name,
      w.bravo.email,
      w.bravo.phone!,
      w.theirs.secretComment,
      w.b.title,
      w.b.admin.workspaceId,
      w.mine.mention.body,
    ]) {
      expect(all, foreign).not.toContain(foreign);
    }
    const row = await db.dataRequest.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ status: "READY", kind: "ACCESS", tableCount: COPY_FILES.length, size });
    expect(row.expiresAt!.getTime() - row.finishedAt!.getTime()).toBe(DATA_LINK_MS);
    // Making a copy changes nothing about the person.
    expect((await db.user.findUniqueOrThrow({ where: { id: w.subject.userId } })).email).toBe(w.subject.email);
    expect(JSON.stringify(row)).not.toContain(w.subject.email);
  });

  it("knows every column of the database that says who somebody is (S143)", async () => {
    const columns = await db.$queryRaw<{ name: string }[]>`
      SELECT table_name || '.' || column_name AS name FROM information_schema.columns
       WHERE table_schema = 'public'
         AND column_name ~ '(^|_)(user|membership|by|owner|author|recipient|actor)_id$'
       ORDER BY 1`;
    expect(columns.map(({ name }) => name).sort()).toEqual(Object.keys(COPY_OF).sort());
  });

  it("holds what was sent to them, their settings and the rest, without their personal links (S143)", async () => {
    const w = await world();
    const { workspaceId } = w.a.admin;
    const { subject, manager } = w;
    const theirs = { workspaceId, membershipId: subject.membershipId };
    const link = `https://tasks.example.test/approve/${hex()}`;
    const taskUrl = "https://tasks.example.test/tasks/T-1";
    const mail = (to: string, body: string, inWorkspace: string | null = workspaceId) =>
      db.outboundEmail.create({ data: { workspaceId: inWorkspace, to, subject: "Please approve", body, status: "SENT" } });
    const email = await mail(subject.email, `Hello\n\n${link}\n\n${taskUrl}`);
    const others = `not theirs ${hex()}`;
    await mail(manager.email, others);
    await mail(subject.email, others, w.b.admin.workspaceId);
    await mail(subject.email, `sign in: ${others}`, null);
    const chat = (userId: string, inWorkspace: string, params: Record<string, string>) =>
      db.outboundWhatsApp.create({ data: { workspaceId: inWorkspace, userId, template: "approval_request", params, status: "SENT" } });
    const whatsapp = await chat(subject.userId, workspaceId, { task: "Homepage", link });
    await chat(manager.userId, workspaceId, { task: others });
    await db.notificationPreference.create({ data: { ...theirs, event: "MENTIONED", channel: "EMAIL", enabled: false } });
    await db.notificationPreference.create({
      data: { workspaceId, membershipId: manager.membershipId, event: "ASSIGNED", channel: "EMAIL", enabled: false },
    });
    const view = (ownerId: string, name: string) =>
      db.savedView.create({ data: { workspaceId, ownerId, surface: "TASKS", name, nameKey: name.toLowerCase(), query: "status=1" } });
    await view(subject.membershipId, "My late tasks");
    await view(manager.membershipId, others);
    await db.taskWatcher.create({ data: { ...theirs, taskId: w.a.task.id } });
    await db.clientManager.create({ data: { ...theirs, clientId: w.a.client.id } });
    await db.allowedSender.create({ data: { workspaceId, kind: "EMAIL", value: subject.email, membershipId: subject.membershipId } });
    await db.recurrenceRule.create({
      data: {
        workspaceId,
        title: "Weekly report",
        clientId: w.a.client.id,
        ownerId: manager.membershipId,
        createdById: subject.membershipId,
        freq: "WEEKLY",
        weekdays: [1],
        checklist: [],
        startDate: new Date("2026-12-07T00:00:00Z"),
      },
    });
    const deliverable = await db.deliverable.findFirstOrThrow({ where: { workspaceId, addedById: subject.membershipId } });
    const approval = await db.approval.create({
      data: { workspaceId, taskId: w.a.task.id, deliverableId: deliverable.id, requestedById: subject.membershipId },
    });
    const secret = randomBytes(32).toString("hex");
    await db.approvalLinkToken.create({
      data: { ...theirs, approvalId: approval.id, tokenHash: secret, expiresAt: new Date(Date.now() + MINUTE) },
    });
    const guestEmail = `${hex()}@example.test`;
    const invitation = await db.invitation.create({
      data: {
        workspaceId,
        email: guestEmail,
        role: "GUEST",
        invitedById: subject.membershipId,
        tokenHash: secret,
        expires: new Date(Date.now() + MINUTE),
      },
    });
    await db.importBatch.updateMany({ where: { workspaceId }, data: { startedById: subject.membershipId } });
    await db.workspaceExport.create({ data: { workspaceId, requestedById: subject.membershipId, status: "FAILED", failure: "other" } });
    await db.workspaceDeletion.create({
      data: { workspaceId, plannedById: subject.membershipId, plannedAt: new Date(), dueAt: new Date() },
    });
    await db.modeNotice.create({ data: { ...theirs, templateId: "agency", templateName: "Agency", fieldCount: 2 } });
    await db.task.update({
      where: { id: w.a.task.id },
      data: { reportedDoneAt: new Date(), reportedDoneById: subject.membershipId },
    });

    const id = await ask(w, w.firstAdmin, subject);
    const entries = unzipText((await zipOf(w.firstAdmin, id)).zip);
    const { tables } = JSON.parse(entries["data.json"]) as { tables: Record<string, Record<string, unknown>[]> };
    expect(tables["emails-sent-to-them"].map((row) => row.id)).toEqual(
      expect.arrayContaining([email.id, w.mine.email.id, w.mine.pendingEmail.id]),
    );
    expect(tables["emails-sent-to-them"]).toHaveLength(3);
    expect(tables["emails-sent-to-them"].find((row) => row.id === email.id)!.body).toBe(
      `Hello\n\n${LINK_REMOVED}\n\n${taskUrl}`,
    );
    expect(tables["whatsapp-sent-to-them"]).toHaveLength(3);
    expect(tables["whatsapp-sent-to-them"].find((row) => row.id === whatsapp.id)!.params).toEqual({
      task: "Homepage",
      link: LINK_REMOVED,
    });
    expect(tables["notification-settings"]).toEqual([{ event: "MENTIONED", channel: "EMAIL", enabled: false }]);
    expect(tables["saved-views"]).toMatchObject([{ name: "My late tasks", query: "status=1" }]);
    expect(tables["watched-tasks"]).toMatchObject([{ taskId: w.a.task.id }]);
    expect(tables.mentions).toMatchObject([{ commentId: w.mine.mention.id, taskId: w.a.task.id }]);
    expect(tables["assigned-clients"]).toMatchObject([{ clientId: w.a.client.id, name: w.a.client.name }]);
    expect(tables["sender-rules"]).toMatchObject([{ value: subject.email }]);
    expect(tables["repeating-tasks"]).toMatchObject([{ title: "Weekly report" }]);
    expect(tables["approval-requests"]).toMatchObject([{ id: approval.id, status: "PENDING" }]);
    expect(tables["approval-links"]).toMatchObject([{ approvalId: approval.id }]);
    expect(tables["invitations-they-sent"]).toMatchObject([{ id: invitation.id, role: "GUEST" }]);
    expect(tables.imports).toMatchObject([{ fileName: "people.csv" }]);
    expect(tables["workspace-exports"]).toHaveLength(1);
    expect(tables["setup-notices"]).toMatchObject([{ templateName: "Agency" }]);
    expect(tables["data-requests"]).toMatchObject([{ id, kind: "ACCESS" }]);
    expect(tables.sessions).toHaveLength(1);
    expect(tables.tasks.map((row) => row.id)).toContain(w.a.task.id);
    // Every column with a file has something in it, so none is only promised.
    const seeded = [...COPY_FILES].filter((file) => !["former-details", "email-changes", "messages", "approvals"].includes(file));
    expect(seeded.filter((file) => tables[file].length === 0)).toEqual([]);
    // No key to anything, and nobody else's.
    const all = Object.values(entries).join("\n");
    for (const absent of [link, secret, w.mine.session.sessionToken, others, guestEmail, w.mine.mention.body]) {
      expect(all, absent).not.toContain(absent);
    }
  });

  it("of an invited person holds the emails that were sent to them, without the link to join (S143)", async () => {
    const w = await world();
    const { workspaceId } = w.a.admin;
    const email = `${hex()}@example.test`;
    const invitation = await db.invitation.create({
      data: {
        workspaceId,
        email,
        role: "GUEST",
        invitedById: w.firstAdmin.membershipId,
        tokenHash: hex(),
        expires: new Date(Date.now() + MINUTE),
      },
    });
    const link = `https://tasks.example.test/invite?token=${hex()}`;
    await db.outboundEmail.create({ data: { workspaceId, to: email, subject: "Join us", body: `Join: ${link}`, status: "SENT" } });
    const tables = await gatherAccessTables(workspaceId, { kind: "invited", id: invitation.id }, db);
    expect(tables!.map((t) => [t.file, t.rows.length])).toEqual([["invitations", 1], ["emails-sent-to-them", 1]]);
    expect(tables![1].rows[0]).toMatchObject({ subject: "Join us", body: `Join: ${LINK_REMOVED}` });
  });

  it("is for an Admin of this workspace only, and for 24 hours", async () => {
    const w = await world();
    const id = await ask(w, w.firstAdmin, w.subject);
    const now = new Date();
    for (const who of [w.manager, w.guest, w.client, w.subject, w.b.admin] as WorkActor[]) {
      expect((await openDataRequestDownload(who, id, db, now, storage())).status, who.role).toBe("unavailable");
    }
    // Another Admin of the workspace can download it.
    const second = await openDataRequestDownload(w.secondAdmin, id, db, now, storage());
    expect(second.status).toBe("ok");
    if (second.status === "ok") second.content.destroy();
    // Past the 24 hours the route says no, whatever the status says.
    const late = new Date(now.getTime() + DATA_LINK_MS + MINUTE);
    expect((await openDataRequestDownload(w.firstAdmin, id, db, late, storage())).status).toBe("unavailable");
    // An erasure has no file to download.
    const erased = await erase(w.firstAdmin, w.client);
    if (erased.status !== "ok") throw new Error("not ok");
    expect((await openDataRequestDownload(w.firstAdmin, erased.id, db, now, storage())).status).toBe("unavailable");
  });

  it("is removed by the expiry job, and the page then says it expired", async () => {
    const w = await world();
    const now = new Date();
    const id = await ask(w, w.firstAdmin, w.subject, now);
    const ready = await db.dataRequest.findUniqueOrThrow({ where: { id } });
    expect(await files()).toContain(ready.storageKey!);
    const run = await runDueJobs({
      now: new Date(ready.expiresAt!.getTime() + MINUTE),
      handlers: handlers(),
      db,
      dedupePrefix: `${DATA_EXPIRE_JOB}:${id}`,
    });
    expect(run.errors).toEqual([]);
    expect(await files()).not.toContain(ready.storageKey!);
    expect((await db.dataRequest.findUniqueOrThrow({ where: { id } })).status).toBe("EXPIRED");
    const view = await openDataRequest(w.firstAdmin, id, db, new Date(ready.expiresAt!.getTime() + 2 * MINUTE));
    if (view.status !== "ok") throw new Error("not ok");
    expect(view.view.phase).toBe("expired");
    expect(view.view.fileName).toBe(ready.fileName);
  });

  it("fails cleanly when the person is gone, keeps no file, and Try again makes a new job", async () => {
    const w = await world();
    const before = await files();
    const now = new Date();
    const started = await startAccessRequest(w.firstAdmin, { kind: "member", id: w.subject.membershipId }, db, now);
    if (started.status !== "ok") throw new Error("not ok");
    // The person is erased by another Admin before the job runs.
    await erase(w.secondAdmin, w.subject);
    const run = await runDueJobs({
      now: new Date(now.getTime() + MINUTE),
      handlers: handlers(),
      db,
      dedupePrefix: accessJobPrefix(started.id),
    });
    expect(run.errors).toEqual([]);
    const failed = await db.dataRequest.findUniqueOrThrow({ where: { id: started.id } });
    expect(failed).toMatchObject({ status: "FAILED", failure: "other", storageKey: null });
    expect(await files()).toEqual(before);
    const view = await openDataRequest(w.firstAdmin, started.id, db, new Date(now.getTime() + 2 * MINUTE));
    if (view.status !== "ok") throw new Error("not ok");
    expect(view.view).toMatchObject({ phase: "failed", person: ERASED_NAME });
    // Try again: back to PREPARING with a job of its own.
    const again = await reopenRequest(w.firstAdmin, started.id, db, new Date(now.getTime() + 3 * MINUTE));
    expect(again.status).toBe("ok");
    expect(await db.scheduledJob.count({ where: { dedupeKey: { startsWith: accessJobPrefix(started.id) } } })).toBe(2);
    expect((await reopenRequest(w.firstAdmin, started.id, db)).status).toBe("not-failed");
  });

  it("shows a request whose job never came as stopped, after the grace period", async () => {
    const w = await world();
    const long = new Date(Date.now() - 10 * MINUTE);
    const request = await forWorkspace(w.firstAdmin, db).dataRequests.begin({
      kind: "ACCESS",
      requestedById: w.firstAdmin.membershipId,
      subject: { kind: "member", id: w.subject.membershipId, role: "MEMBER" },
    });
    await db.dataRequest.update({ where: { id: request.id }, data: { updatedAt: long } });
    const view = await openDataRequest(w.firstAdmin, request.id, db);
    if (view.status !== "ok") throw new Error("not ok");
    expect(view.view).toMatchObject({ phase: "failed", failure: "other" });
  });
});

describe("the list", () => {
  it("is newest first, with the person and who ran it, and counts what is running and what failed", async () => {
    const w = await world();
    const t0 = new Date("2026-12-21T09:00:00Z");
    const first = await startAccessRequest(w.firstAdmin, { kind: "member", id: w.manager.membershipId }, db, t0);
    const second = await startAccessRequest(w.secondAdmin, { kind: "member", id: w.guest.membershipId }, db, t0);
    if (first.status !== "ok" || second.status !== "ok") throw new Error("not ok");
    await db.dataRequest.update({ where: { id: first.id }, data: { status: "FAILED", failure: "other", finishedAt: t0 } });
    const list = await openDataRequests(w.firstAdmin, "Alpha", db, new Date(t0.getTime() + MINUTE));
    if (list.status !== "ok") throw new Error("denied");
    expect(list.view.rows.map((r) => r.id)).toEqual([second.id, first.id]);
    expect(list.view.rows[0]).toMatchObject({ person: w.guest.name, detail: "Guest", runBy: w.secondAdmin.name, phase: "preparing" });
    expect(list.view.rows[1]).toMatchObject({ person: w.manager.name, detail: "Manager", runBy: "You", phase: "failed" });
    expect(list.view).toMatchObject({ preparing: 1, failed: 1 });
    expect(list.view.rows.map((r) => r.reference)).toEqual(["DR-0002", "DR-0001"]);
  });
});
