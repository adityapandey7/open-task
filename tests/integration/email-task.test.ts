// E10 S82: a forwarded email becomes an Internal task, against a real database
// and a temporary storage folder. Each test makes its own workspace and asserts
// on rows of it, never on whole tables.
import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { newCaptureToken } from "../../src/lib/capture";
import { MAX_FILE_BYTES } from "../../src/lib/deliverable";
import type { InboundMessage } from "../../src/lib/inbound";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { ingest } from "../../src/server/inbound/ingest";
import { localStorage } from "../../src/server/storage";
import type { FileStorage } from "../../src/server/storage";
import type { WorkActor } from "../../src/server/work/actor";
import {
  getEmailSource,
  getOriginal,
  getTriageForm,
  setTriageClient,
} from "../../src/server/work/email-source";
import { emailCounts } from "../../src/server/work/task-query";
import { getTask, listTasks } from "../../src/server/work/tasks";
import { companyFor } from "../support/client-user";
import {
  createMigratedDatabase,
  databaseUrl,
  dropDatabase,
  randomDatabaseName,
} from "../support/test-database";

const configured = inject("configuredDatabaseUrl");
const url = databaseUrl(configured, randomDatabaseName("test"));
const db = createDbClient(url);
const folder = mkdtempSync(join(tmpdir(), "s82-"));
const storage = () => localStorage(folder);
beforeAll(() => createMigratedDatabase(url, configured));
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
  rmSync(folder, { recursive: true, force: true });
});

const hex = () => randomBytes(8).toString("hex");
const NOW = new Date("2026-12-21T09:00:00Z");
const pdf = (text = "hello") =>
  new Uint8Array(Buffer.from(`%PDF-1.4\n% ${text} ${"x".repeat(32)}\n`));

async function person(workspaceId: string, role: WorkActor["role"]) {
  const user = await db.user.create({
    data: { email: `${hex()}@example.test`, name: `P ${role} ${hex()}` },
  });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId: await companyFor(db, workspaceId, role) },
  });
  const actor: WorkActor = { workspaceId, membershipId: id, role };
  if (role === "CLIENT") {
    actor.clientId = (await db.membership.findUniqueOrThrow({ where: { id } })).clientId!;
  }
  return actor;
}

/** A workspace with an Admin, a client with a Manager, a project and both addresses. */
async function world(opts: { manager?: boolean } = {}) {
  const id = `ws-${hex()}`;
  await db.workspace.create({ data: { id, name: `W ${hex()}` } });
  const admin = await person(id, "ADMIN");
  const manager = await person(id, "MANAGER");
  const member = await person(id, "MEMBER");
  const client = await db.clientCompany.create({ data: { workspaceId: id, name: `Northwind ${hex()}` } });
  const other = await db.clientCompany.create({ data: { workspaceId: id, name: `Harbor ${hex()}` } });
  const project = await db.project.create({
    data: { workspaceId: id, clientId: client.id, name: `Website ${hex()}` },
  });
  if (opts.manager !== false) {
    await db.clientManager.create({
      data: { workspaceId: id, clientId: client.id, membershipId: manager.membershipId },
    });
  }
  const projectToken = newCaptureToken();
  const workspaceToken = newCaptureToken();
  await db.captureAddress.create({ data: { workspaceId: id, projectId: project.id, token: projectToken } });
  await db.captureAddress.create({ data: { workspaceId: id, token: workspaceToken } });
  const domain = `${hex()}.example`;
  await db.allowedSender.create({ data: { workspaceId: id, kind: "DOMAIN", value: domain } });
  const mapped = `m${hex()}@${hex()}.example`;
  await db.allowedSender.create({
    data: { workspaceId: id, kind: "EMAIL", value: mapped, clientId: other.id },
  });
  const personMapped = `p${hex()}@${hex()}.example`;
  await db.allowedSender.create({
    data: { workspaceId: id, kind: "EMAIL", value: personMapped, membershipId: member.membershipId },
  });
  return {
    id, admin, manager, member, client, other, project, projectToken, workspaceToken,
    domain, mapped, personMapped,
    data: forWorkspace({ workspaceId: id }, db),
  };
}

type World = Awaited<ReturnType<typeof world>>;

const mail = (token: string, from: string, over: Partial<InboundMessage> = {}): InboundMessage => ({
  channel: "EMAIL",
  externalId: `m-${hex()}`,
  to: `capture+${token}@in.example.test`,
  from,
  fromName: "Dana Whitfield",
  subject: `Banner is wrong ${hex()}`,
  text: `Hi team,\n\nThe banner is wrong ${hex()}.\n\nDana`,
  threadRef: null,
  attachments: [],
  authenticated: true,
  messageIdHeader: null,
  autoSubmitted: false,
  bulk: false,
  emptyReturnPath: false,
  ownNotification: false,
  receivedAt: NOW,
  ...over,
});

const run = (message: InboundMessage, s: FileStorage | (() => FileStorage) = storage) =>
  ingest(message, { db, now: NOW, storage: typeof s === "function" ? s : () => s });

const fromDomain = (w: World) => `dana@${w.domain}`;
const taskOf = (w: World, key: string) =>
  db.task.findFirstOrThrow({ where: { workspaceId: w.id, number: Number(key.slice(2)) } });
const filesOnDisk = () => readdirSync(folder).filter((name) => !name.endsWith(".part"));

describe("S82: a project address", () => {
  it("creates an Internal task in that project with the subject, the body and the files", async () => {
    const w = await world();
    const before = filesOnDisk().length;
    const m = mail(w.projectToken, fromDomain(w), {
      attachments: [
        { name: "shot.pdf", size: 0, content: pdf("one") },
        { name: "plan.pdf", size: 0, content: pdf("two") },
      ],
    });
    const result = await run(m);
    expect(result).toMatchObject({ status: "recorded", outcome: "CREATED" });
    const key = (result as { taskKey: string }).taskKey;
    const task = await taskOf(w, key);
    expect(task).toMatchObject({
      title: m.subject,
      description: m.text,
      visibility: "INTERNAL",
      clientId: w.client.id,
      projectId: w.project.id,
      ownerId: w.manager.membershipId,
      assignedById: w.manager.membershipId,
      priority: "MEDIUM",
    });
    const files = await db.deliverable.findMany({ where: { workspaceId: w.id, taskId: task.id }, orderBy: { version: "asc" } });
    expect(files.map((f) => [f.version, f.kind, f.fileName])).toEqual([
      [1, "FILE", "shot.pdf"],
      [2, "FILE", "plan.pdf"],
    ]);
    expect(filesOnDisk().length).toBe(before + 2);
    const row = await db.inboundMessage.findFirstOrThrow({ where: { workspaceId: w.id } });
    expect(row).toMatchObject({
      outcome: "CREATED",
      taskId: task.id,
      subject: m.subject,
      body: m.text,
      sender: `Dana Whitfield <${m.from}>`,
      attachmentCount: 2,
      skippedFiles: [],
    });
    const entries = await db.activityEntry.findMany({ where: { workspaceId: w.id, entityId: task.id } });
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((e) => e.source === "EMAIL" && e.actorId === w.manager.membershipId)).toBe(true);
    // The page's view of it.
    const view = await getTask(w.admin, key, db);
    expect(view).toMatchObject({ fromEmail: true, triage: false, assignedBy: "Email capture", visibility: "INTERNAL" });
  });

  it("the owner is the Admin when the client has no Manager, or only a deactivated one", async () => {
    const w = await world({ manager: false });
    const a = await run(mail(w.projectToken, fromDomain(w)));
    expect((await taskOf(w, (a as { taskKey: string }).taskKey)).ownerId).toBe(w.admin.membershipId);
    await db.clientManager.create({ data: { workspaceId: w.id, clientId: w.client.id, membershipId: w.manager.membershipId } });
    await db.membership.update({ where: { id: w.manager.membershipId }, data: { deactivatedAt: new Date() } });
    const b = await run(mail(w.projectToken, fromDomain(w)));
    expect((await taskOf(w, (b as { taskKey: string }).taskKey)).ownerId).toBe(w.admin.membershipId);
  });

  it("the project's client wins over what the sender is mapped to", async () => {
    const w = await world();
    const r = await run(mail(w.projectToken, w.mapped));
    expect((await taskOf(w, (r as { taskKey: string }).taskKey)).clientId).toBe(w.client.id);
  });

  it("records the files that broke an upload rule with the reason, and still makes the task", async () => {
    const w = await world();
    const r = await run(
      mail(w.projectToken, fromDomain(w), {
        attachments: [
          { name: "ok.pdf", size: 0, content: pdf() },
          { name: "setup.exe", size: 10, content: new Uint8Array(10).fill(65) },
          { name: "raw.pdf", size: MAX_FILE_BYTES + 1 },
          { name: "later.pdf", size: 500 },
          { name: "fake.png", size: 0, content: new Uint8Array(Buffer.from("not really a png at all, just text")) },
        ],
      }),
    );
    const task = await taskOf(w, (r as { taskKey: string }).taskKey);
    const files = await db.deliverable.findMany({ where: { workspaceId: w.id, taskId: task.id } });
    expect(files.map((f) => f.fileName)).toEqual(["ok.pdf"]);
    const row = await db.inboundMessage.findFirstOrThrow({ where: { workspaceId: w.id, taskId: task.id } });
    expect(row.attachmentCount).toBe(5);
    expect(row.skippedFiles).toEqual([
      "type|setup.exe",
      "too_large|raw.pdf",
      "no_content|later.pdf",
      "type|fake.png",
    ]);
  });

  it("cuts a long subject at 200 characters and names an empty one", async () => {
    const w = await world();
    const long = await run(mail(w.projectToken, fromDomain(w), { subject: "S".repeat(450) }));
    const t = await taskOf(w, (long as { taskKey: string }).taskKey);
    expect([...t.title]).toHaveLength(200);
    const row = await db.inboundMessage.findFirstOrThrow({ where: { workspaceId: w.id, taskId: t.id } });
    expect(row.subject).toHaveLength(450);
    const none = await run(mail(w.projectToken, fromDomain(w), { subject: "", text: "Only a body" }));
    expect((await taskOf(w, (none as { taskKey: string }).taskKey)).title).toBe("(no subject)");
  });

  it("the same email twice, also at once, makes one task", async () => {
    const w = await world();
    const m = mail(w.projectToken, fromDomain(w), { attachments: [{ name: "a.pdf", size: 0, content: pdf() }] });
    const results = await Promise.all(Array.from({ length: 5 }, () => run({ ...m })));
    expect(results.filter((r) => r.status === "recorded")).toHaveLength(1);
    expect(await db.task.count({ where: { workspaceId: w.id } })).toBe(1);
    expect(await db.deliverable.count({ where: { workspaceId: w.id } })).toBe(1);
  });

  it("a sender that is not allowed, not verified or automatic creates no task", async () => {
    const w = await world();
    await run(mail(w.projectToken, "stranger@nowhere.example"));
    await run(mail(w.projectToken, fromDomain(w), { authenticated: false }));
    await run(mail(w.projectToken, fromDomain(w), { autoSubmitted: true }));
    expect(await db.task.count({ where: { workspaceId: w.id } })).toBe(0);
    for (const row of await db.inboundMessage.findMany({ where: { workspaceId: w.id } })) {
      expect(row).toMatchObject({ body: null, subject: null, sender: null, taskId: null });
    }
  });

  it("never touches an existing task, whatever the subject says", async () => {
    const w = await world();
    const first = await run(mail(w.projectToken, fromDomain(w), { subject: "First" }));
    const key = (first as { taskKey: string }).taskKey;
    const before = await taskOf(w, key);
    const entries = await db.activityEntry.count({ where: { workspaceId: w.id, entityId: before.id } });
    const second = await run(
      mail(w.projectToken, fromDomain(w), { subject: `Re: [#${key}] Done please close`, text: "Done", threadRef: "<x@y>" }),
    );
    expect(second).toMatchObject({ outcome: "CREATED" });
    expect((second as { taskKey: string }).taskKey).not.toBe(key);
    const after = await taskOf(w, key);
    expect(after).toMatchObject({ title: "First", version: before.version, statusId: before.statusId, ownerId: before.ownerId });
    expect(await db.activityEntry.count({ where: { workspaceId: w.id, entityId: before.id } })).toBe(entries);
  });

  it("with no one to own it, or when storage fails, no task and no file is left", async () => {
    const lonely = `ws-${hex()}`;
    await db.workspace.create({ data: { id: lonely, name: `L ${hex()}` } });
    const token = newCaptureToken();
    await db.captureAddress.create({ data: { workspaceId: lonely, token } });
    await db.allowedSender.create({ data: { workspaceId: lonely, kind: "DOMAIN", value: "client.example" } });
    const before = filesOnDisk().length;
    const r = await run(mail(token, "a@client.example", { attachments: [{ name: "a.pdf", size: 0, content: pdf() }] }));
    expect(r).toMatchObject({ outcome: "UNMATCHED", reason: "no_owner" });
    expect(await db.task.count({ where: { workspaceId: lonely } })).toBe(0);
    expect(filesOnDisk().length).toBe(before);

    const w = await world();
    const broken: FileStorage = {
      write: async () => {
        throw new Error("disk full");
      },
      read: async () => {
        throw new Error("no");
      },
      delete: async () => {},
      list: async function* () {},
    };
    const f = await run(mail(w.projectToken, fromDomain(w), { attachments: [{ name: "a.pdf", size: 0, content: pdf() }] }), broken);
    expect(f).toMatchObject({ outcome: "UNMATCHED", reason: "create_failed" });
    expect(await db.task.count({ where: { workspaceId: w.id } })).toBe(0);
    const row = await db.inboundMessage.findFirstOrThrow({ where: { workspaceId: w.id } });
    expect(row).toMatchObject({ outcome: "UNMATCHED", reason: "create_failed", body: null, subject: null, taskId: null });
  });
});

describe("S82: the workspace address", () => {
  it("sets the client when the sender maps to exactly one", async () => {
    const w = await world();
    const r = await run(mail(w.workspaceToken, w.mapped));
    const task = await taskOf(w, (r as { taskKey: string }).taskKey);
    expect(task).toMatchObject({ clientId: w.other.id, projectId: null, visibility: "INTERNAL", ownerId: w.admin.membershipId });
    expect(await getTask(w.admin, (r as { taskKey: string }).taskKey, db)).toMatchObject({ triage: false, fromEmail: true });
  });

  it("leaves the client blank and marks it Needs triage otherwise", async () => {
    const w = await world();
    const keys: string[] = [];
    // An allowed domain with no mapping, and a sender mapped to a person only.
    for (const from of [fromDomain(w), w.personMapped]) {
      const r = await run(mail(w.workspaceToken, from));
      expect(r).toMatchObject({ outcome: "CREATED" });
      keys.push((r as { taskKey: string }).taskKey);
    }
    for (const key of keys) {
      expect((await taskOf(w, key)).clientId).toBeNull();
      expect(await getTask(w.admin, key, db)).toMatchObject({ triage: true, fromEmail: true, client: null, canSetClient: true });
    }
    expect(await w.data.tasks.count({ needsTriage: true })).toBe(2);
    expect(await w.data.tasks.count({ fromEmail: true })).toBe(2);
    expect(await emailCounts(w.admin, db)).toEqual({ email: 2, triage: 2, confirm: 0 });
  });

  it("a task with no client that no email made is not Needs triage", async () => {
    const w = await world();
    await run(mail(w.workspaceToken, fromDomain(w)));
    const status = await db.taskStatus.findFirstOrThrow({ where: { workspaceId: w.id } });
    await db.task.create({
      data: { workspaceId: w.id, number: 9000, title: "Plain", ownerId: w.admin.membershipId, assignedById: w.admin.membershipId, statusId: status.id },
    });
    expect(await w.data.tasks.count({ needsTriage: true })).toBe(1);
    const page = await listTasks(w.admin, {}, db);
    const plain = page!.rows.find((row) => row.title === "Plain")!;
    expect(plain.email).toBeUndefined();
    expect(page!.rows.filter((row) => row.email?.triage === true)).toHaveLength(1);
  });

  it("a Manager or Member sees a triage task only when they own it", async () => {
    const w = await world();
    await run(mail(w.workspaceToken, fromDomain(w)));
    expect(await emailCounts(w.manager, db)).toEqual({ email: 0, triage: 0, confirm: 0 });
    expect((await listTasks(w.member, {}, db))!.total).toBe(0);
    await db.task.updateMany({ where: { workspaceId: w.id }, data: { ownerId: w.member.membershipId } });
    expect(await emailCounts(w.member, db)).toEqual({ email: 1, triage: 1, confirm: 0 });
    expect((await listTasks(w.manager, {}, db))!.total).toBe(0);
  });
});

describe("S82: the Source and the original message", () => {
  async function made(w: World) {
    const r = await run(
      mail(w.projectToken, fromDomain(w), {
        attachments: [{ name: "a.pdf", size: 0, content: pdf() }, { name: "b.exe", size: 5, content: new Uint8Array(5).fill(65) }],
      }),
    );
    return (r as { taskKey: string }).taskKey;
  }

  it("shows the source to an Admin, the client's Manager and the owner, and hides the text from others", async () => {
    const w = await world();
    const key = await made(w);
    const second = await person(w.id, "MANAGER");
    await db.clientManager.create({ data: { workspaceId: w.id, clientId: w.client.id, membershipId: second.membershipId } });
    const watcher = await person(w.id, "MEMBER");
    const task = await taskOf(w, key);
    await db.taskWatcher.create({ data: { workspaceId: w.id, taskId: task.id, membershipId: watcher.membershipId } });

    for (const reader of [w.admin, w.manager, second]) {
      const read = await getEmailSource(reader, key, db);
      expect(read).toMatchObject({
        status: "ok",
        source: {
          original: "available",
          files: { count: 2, skipped: [{ name: "b.exe", reason: "type" }] },
          sentTo: expect.stringContaining("address (project)"),
        },
      });
      const original = await getOriginal(reader, key, db);
      expect(original).toMatchObject({ status: "ok", original: { text: expect.stringContaining("banner") } });
    }
    const hidden = await getEmailSource(watcher, key, db);
    expect(hidden).toMatchObject({ status: "ok", source: { original: "no-access", from: null, subject: null } });
    expect(JSON.stringify(hidden)).not.toContain("Dana");
    expect(await getOriginal(watcher, key, db)).toEqual({ status: "denied" });
  });

  it("lists the files the email brought with the task's own file ids", async () => {
    const w = await world();
    const key = await made(w);
    const original = await getOriginal(w.admin, key, db);
    expect(original.status).toBe("ok");
    if (original.status !== "ok") return;
    const files = await db.deliverable.findMany({ where: { workspaceId: w.id } });
    expect(original.original.files).toEqual([
      { id: files[0].id, name: "a.pdf", detail: expect.stringContaining("PDF") },
    ]);
    expect(original.original.skipped).toEqual([expect.objectContaining({ name: "b.exe", reason: "type" })]);
  });

  it("says the original is removed once its text is gone, and keeps the rest", async () => {
    const w = await world();
    const key = await made(w);
    await db.inboundMessage.updateMany({ where: { workspaceId: w.id }, data: { body: null } });
    expect(await getOriginal(w.admin, key, db)).toEqual({ status: "removed" });
    expect(await getEmailSource(w.admin, key, db)).toMatchObject({
      status: "ok",
      source: { original: "removed", subject: expect.any(String), from: expect.any(String) },
    });
  });

  it("is nothing for a task no email made, a client user, and another workspace's Admin", async () => {
    const w = await world();
    const other = await world();
    const key = await made(w);
    const status = await db.taskStatus.findFirstOrThrow({ where: { workspaceId: w.id } });
    await db.task.create({
      data: { workspaceId: w.id, number: 9100, title: "Plain", ownerId: w.admin.membershipId, assignedById: w.admin.membershipId, statusId: status.id },
    });
    expect(await getEmailSource(w.admin, "T-9100", db)).toEqual({ status: "none" });
    expect(await getOriginal(w.admin, "T-9100", db)).toEqual({ status: "denied" });
    const clientUser = await person(w.id, "CLIENT");
    expect(await getEmailSource(clientUser, key, db)).toEqual({ status: "denied" });
    expect(await getOriginal(clientUser, key, db)).toEqual({ status: "denied" });
    expect(await getTask(clientUser, key, db)).toBeNull();
    expect(await getEmailSource(other.admin, key, db)).toEqual({ status: "denied" });
    expect(await getOriginal(other.admin, key, db)).toEqual({ status: "denied" });
    expect((await listTasks(clientUser, {}, db)) ?? null).toBeNull();
  });
});

describe("S82: two workspaces stay apart", () => {
  it("another workspace's data layer cannot read, mark or file what is not its own", async () => {
    const a = await world();
    const b = await world();
    const created = await run(mail(a.workspaceToken, fromDomain(a)));
    const task = await taskOf(a, (created as { taskKey: string }).taskKey);
    expect(await b.data.inboundMessages.createdTask(task.id)).toBeNull();
    expect(await a.data.inboundMessages.createdTask(task.id)).not.toBeNull();
    expect(await b.data.tasks.setClient(task.id, task.version, b.client.id)).toBe(false);
    expect((await taskOf(a, (created as { taskKey: string }).taskKey)).clientId).toBeNull();
    // A message that was recorded but not handled cannot be taken over by another workspace.
    const row = await db.inboundMessage.create({
      data: {
        workspaceId: a.id, channel: "EMAIL", dedupeKey: hex() + hex(), receivedAt: NOW,
        senderHash: hex(), outcome: "UNMATCHED", reason: "no_match",
      },
    });
    const taken = await b.data.inboundMessages.markCreated(row.id, {
      taskId: task.id, subject: "s", body: "b", sender: "x@y.example", attachmentCount: 0, skippedFiles: [],
    });
    expect(taken).toBe(false);
    expect(await db.inboundMessage.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ outcome: "UNMATCHED", body: null, taskId: null });
    // A task is made from one message at most.
    await expect(
      db.inboundMessage.create({
        data: {
          workspaceId: a.id, channel: "EMAIL", dedupeKey: hex() + hex(), receivedAt: NOW,
          senderHash: hex(), outcome: "CREATED", taskId: task.id,
        },
      }),
    ).rejects.toThrow();
  });
});

describe("S82: setting the client of a task that needs triage", () => {
  async function triage(w: World) {
    const r = await run(mail(w.workspaceToken, fromDomain(w)));
    const key = (r as { taskKey: string }).taskKey;
    return { key, task: await taskOf(w, key) };
  }

  it("files it under the client, hands it to the client's Manager, and records both in History", async () => {
    const w = await world();
    const { key, task } = await triage(w);
    const form = await getTriageForm(w.admin, key, db);
    expect(form).toMatchObject({
      status: "ok",
      version: task.version,
      clients: expect.arrayContaining([
        expect.objectContaining({ id: w.client.id, manager: expect.objectContaining({ id: w.manager.membershipId }) }),
        expect.objectContaining({ id: w.other.id, manager: null }),
      ]),
    });
    const done = await setTriageClient(w.admin, key, { clientId: w.client.id, version: task.version, handOver: true }, db);
    expect(done).toMatchObject({ status: "ok", client: w.client.name });
    const after = await taskOf(w, key);
    expect(after).toMatchObject({
      clientId: w.client.id,
      ownerId: w.manager.membershipId,
      assignedById: w.admin.membershipId,
      version: task.version + 1,
      visibility: "INTERNAL",
    });
    const entries = await db.activityEntry.findMany({
      where: { workspaceId: w.id, entityId: task.id, field: { in: ["client", "owner"] }, source: "APP" },
    });
    expect(entries.map((e) => [e.field, e.oldValue, e.newValue]).sort()).toEqual(
      [
        ["client", null, w.client.name],
        ["owner", w.admin.membershipId, w.manager.membershipId],
      ].sort(),
    );
    expect(await getTask(w.admin, key, db)).toMatchObject({ triage: false, fromEmail: true, client: { id: w.client.id } });
    expect((await emailCounts(w.admin, db))!.triage).toBe(0);
    expect(await getTriageForm(w.admin, key, db)).toEqual({ status: "filed" });
  });

  it("keeps the owner when the hand-over is not chosen, and only sets the client", async () => {
    const w = await world();
    const { key, task } = await triage(w);
    const done = await setTriageClient(w.admin, key, { clientId: w.client.id, version: task.version, handOver: false }, db);
    expect(done).toMatchObject({ status: "ok", owner: null });
    expect(await taskOf(w, key)).toMatchObject({ clientId: w.client.id, ownerId: w.admin.membershipId });
    const owners = await db.activityEntry.count({ where: { workspaceId: w.id, entityId: task.id, field: "owner", source: "APP" } });
    expect(owners).toBe(0);
  });

  it("refuses a second setting, a stale version and a missing or unusable client, changing nothing", async () => {
    const w = await world();
    const { key, task } = await triage(w);
    expect(await setTriageClient(w.admin, key, { clientId: "", version: task.version, handOver: false }, db)).toMatchObject({
      status: "invalid",
      error: "Choose a client to clear Needs triage.",
    });
    expect(await setTriageClient(w.admin, key, { clientId: "nope", version: task.version, handOver: false }, db)).toMatchObject({ status: "invalid" });
    expect(await setTriageClient(w.admin, key, { clientId: w.client.id, version: task.version + 5, handOver: false }, db)).toMatchObject({ status: "conflict" });
    expect((await taskOf(w, key)).clientId).toBeNull();
    // Two people at once: one wins, the other is told.
    const results = await Promise.all([
      setTriageClient(w.admin, key, { clientId: w.client.id, version: task.version, handOver: false }, db),
      setTriageClient(w.admin, key, { clientId: w.other.id, version: task.version, handOver: false }, db),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["conflict", "ok"]);
    const again = await setTriageClient(w.admin, key, { clientId: w.other.id, version: task.version + 1, handOver: false }, db);
    // And told who set which client, and when.
    const { user } = await db.membership.findUniqueOrThrow({
      where: { id: w.admin.membershipId },
      include: { user: true },
    });
    expect(again).toMatchObject({
      status: "conflict",
      client: expect.any(String),
      by: user.name,
      at: expect.stringMatching(/^\d{1,2} \w{3} \d{4}, \d{1,2}:\d{2}/),
    });
  });

  it("is Admin or the owner only, and never for a task no email made or another workspace", async () => {
    const w = await world();
    const other = await world();
    const { key, task } = await triage(w);
    const input = { clientId: w.client.id, version: task.version, handOver: false };
    // Cannot even see it: denied.
    expect(await setTriageClient(w.manager, key, input, db)).toEqual({ status: "denied" });
    expect(await setTriageClient(w.member, key, input, db)).toEqual({ status: "denied" });
    expect(await setTriageClient(other.admin, key, { ...input, clientId: other.client.id }, db)).toEqual({ status: "denied" });
    expect(await getTriageForm(w.member, key, db)).toEqual({ status: "denied" });
    // A watcher sees the task but is neither Admin nor owner.
    await db.taskWatcher.create({ data: { workspaceId: w.id, taskId: task.id, membershipId: w.member.membershipId } });
    expect(await setTriageClient(w.member, key, input, db)).toEqual({ status: "denied" });
    // A task with no email source.
    const status = await db.taskStatus.findFirstOrThrow({ where: { workspaceId: w.id } });
    await db.task.create({
      data: { workspaceId: w.id, number: 9200, title: "Plain", ownerId: w.admin.membershipId, assignedById: w.admin.membershipId, statusId: status.id },
    });
    expect(await setTriageClient(w.admin, "T-9200", { clientId: w.client.id, version: 0, handOver: false }, db)).toEqual({ status: "denied" });
    expect((await taskOf(w, key)).clientId).toBeNull();
    // The owner may, within the clients they are offered (a Member is offered none).
    await db.task.update({ where: { id: task.id }, data: { ownerId: w.member.membershipId } });
    const fresh = await taskOf(w, key);
    expect(await getTriageForm(w.member, key, db)).toMatchObject({ status: "ok", clients: [] });
    expect(await setTriageClient(w.member, key, { ...input, version: fresh.version }, db)).toMatchObject({ status: "invalid" });
  });
});
