// E10 S83: an inbound email is matched to an existing task through ingest(),
// against a real database. Each test makes its own workspace(s) and asserts on
// rows of those, never on whole tables.
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { newCaptureToken } from "../../src/lib/capture";
import type { InboundMessage } from "../../src/lib/inbound";
import { createDbClient } from "../../src/server/db";
import { ingest } from "../../src/server/inbound/ingest";
import { localStorage } from "../../src/server/storage";
import type { WorkActor } from "../../src/server/work/actor";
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
const folder = mkdtempSync(join(tmpdir(), "s83-"));
beforeAll(() => createMigratedDatabase(url, configured));
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
  rmSync(folder, { recursive: true, force: true });
});

const hex = () => randomBytes(8).toString("hex");
const NOW = new Date("2026-12-21T09:00:00Z");

async function person(workspaceId: string, role: WorkActor["role"]) {
  const user = await db.user.create({
    data: { email: `${hex()}@example.test`, name: `P ${role} ${hex()}` },
  });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId: await companyFor(db, workspaceId, role) },
  });
  return id;
}

async function allow(workspaceId: string, over: { membershipId?: string; clientId?: string }) {
  const value = `s${hex()}@${hex()}.example`;
  await db.allowedSender.create({
    data: { workspaceId, kind: "EMAIL", value, ...over },
  });
  return value;
}

/** A workspace with staff, a client, a forwarding address and mapped senders. */
async function world() {
  const id = `ws-${hex()}`;
  await db.workspace.create({ data: { id, name: `W ${hex()}` } });
  const admin = await person(id, "ADMIN");
  const manager = await person(id, "MANAGER");
  const member = await person(id, "MEMBER");
  const client = await db.clientCompany.create({ data: { workspaceId: id, name: `Northwind ${hex()}` } });
  const token = newCaptureToken();
  await db.captureAddress.create({ data: { workspaceId: id, token } });
  const domain = `${hex()}.example`;
  await db.allowedSender.create({ data: { workspaceId: id, kind: "DOMAIN", value: domain } });
  return {
    id, token, domain, client,
    adminMail: await allow(id, { membershipId: admin }),
    memberMail: await allow(id, { membershipId: member }),
    clientMail: await allow(id, { clientId: client.id }),
    admin, manager, member,
  };
}
type World = Awaited<ReturnType<typeof world>>;

const mail = (token: string, from: string, over: Partial<InboundMessage> = {}): InboundMessage => ({
  channel: "EMAIL",
  externalId: `m-${hex()}`,
  to: `capture+${token}@in.example.test`,
  from,
  fromName: null,
  subject: `Hello ${hex()}`,
  text: `Body ${hex()}`,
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

const run = (message: InboundMessage) =>
  ingest(message, { db, now: NOW, storage: () => localStorage(folder) });

/** Makes a task from a forwarded email (S82) and returns its row and the message id. */
async function aTask(w: World, over: Partial<InboundMessage> = {}) {
  const m = mail(w.token, `dana@${w.domain}`, over);
  const result = await run(m);
  if (result.status !== "recorded" || result.outcome !== "CREATED") {
    throw new Error(`no task: ${JSON.stringify(result)}`);
  }
  const task = await db.task.findFirstOrThrow({
    where: { workspaceId: w.id, number: Number(result.taskKey!.slice(2)) },
  });
  return { task, key: result.taskKey!, message: m };
}

const taskCount = (w: World) => db.task.count({ where: { workspaceId: w.id } });
const matchedTo = (w: World, taskId: string) =>
  db.inboundMessage.findMany({ where: { workspaceId: w.id, taskId, outcome: "UPDATED" } });

// The owner S82 picks is the Manager or Admin; the Admin sees every task, the
// Member only what they own or watch (the app's own rule, reused).
describe("S83: the task ID in the subject", () => {
  it("matches [#T-n], stores subject and text on the task, and creates no new task", async () => {
    const w = await world();
    const { task, key } = await aTask(w);
    const before = await taskCount(w);
    const m = mail(w.token, w.adminMail, {
      subject: `Re: [#${key}] Banner`,
      text: `Done by Friday ${hex()}`,
      attachments: [{ name: "a.pdf", size: 3 }],
    });
    const result = await run(m);
    expect(result).toMatchObject({ status: "recorded", outcome: "UPDATED", reason: "reply_comment", taskKey: key });
    expect(await taskCount(w)).toBe(before);
    const rows = await matchedTo(w, task.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      reason: "reply_comment",
      subject: m.subject,
      body: m.text,
      attachmentCount: 1,
    });
    // An unclear reply (S85) only adds an Internal comment: the task's fields are as they were.
    expect(await db.task.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({
      version: task.version,
      dueDate: task.dueDate,
      ownerId: task.ownerId,
      statusId: task.statusId,
    });
  });

  it("the subject ID wins over the thread", async () => {
    const w = await world();
    const a = await aTask(w);
    const b = await aTask(w);
    const result = await run(
      mail(w.token, w.adminMail, { subject: `[#${a.key}] x`, threadRef: `<${b.message.externalId}>` }),
    );
    expect(result).toMatchObject({ outcome: "UPDATED", taskKey: a.key });
  });
});

describe("S83: the thread", () => {
  it("matches a reply whose In-Reply-To is a message already filed on a task", async () => {
    const w = await world();
    const { task, key, message } = await aTask(w);
    const result = await run(
      mail(w.token, w.adminMail, { threadRef: `<${message.externalId}>`, subject: "Re: Banner" }),
    );
    expect(result).toMatchObject({ outcome: "UPDATED", taskKey: key });
    expect(await matchedTo(w, task.id)).toHaveLength(1);
  });

  it("finds the task from the last id of a References list, with or without brackets", async () => {
    const w = await world();
    const { key, message } = await aTask(w);
    const refs = `<old-${hex()}@x.example> <${message.externalId}>`;
    expect(await run(mail(w.token, w.adminMail, { threadRef: refs }))).toMatchObject({ taskKey: key });
    expect(
      await run(mail(w.token, w.adminMail, { threadRef: message.externalId })),
    ).toMatchObject({ taskKey: key });
  });

  it("a thread the workspace has never seen matches nothing", async () => {
    const w = await world();
    await aTask(w);
    const before = await taskCount(w);
    const result = await run(mail(w.token, w.adminMail, { threadRef: `<nope-${hex()}@x.example>` }));
    expect(result).toMatchObject({ outcome: "CREATED" });
    expect(await taskCount(w)).toBe(before + 1);
  });
});

describe("S83: neither an ID nor a thread", () => {
  it("updates no existing task; the sender mapping only suggests the client for the new task", async () => {
    const w = await world();
    const { task } = await aTask(w);
    const result = await run(mail(w.token, w.clientMail, { subject: "Something new" }));
    expect(result).toMatchObject({ outcome: "CREATED" });
    expect(await matchedTo(w, task.id)).toHaveLength(0);
    const created = await db.task.findFirstOrThrow({
      where: { workspaceId: w.id, number: Number(result.status === "recorded" ? result.taskKey!.slice(2) : 0) },
    });
    expect(created.clientId).toBe(w.client.id);
  });
});

describe("S83: refusals", () => {
  it("a sender mapped only to a client never updates an existing task, even with its ID", async () => {
    const w = await world();
    const { task, key } = await aTask(w);
    const before = await taskCount(w);
    const result = await run(mail(w.token, w.clientMail, { subject: `[#${key}] please change` }));
    expect(result).toMatchObject({ outcome: "CREATED" });
    expect(await taskCount(w)).toBe(before + 1);
    expect(await matchedTo(w, task.id)).toHaveLength(0);
  });

  it("an allowed domain with no person never updates an existing task", async () => {
    const w = await world();
    const { task, key, message } = await aTask(w);
    await run(mail(w.token, `lee@${w.domain}`, { subject: `[#${key}]`, threadRef: `<${message.externalId}>` }));
    expect(await matchedTo(w, task.id)).toHaveLength(0);
  });

  it("a Member who may not see the task does not match it", async () => {
    const w = await world();
    const { task, key } = await aTask(w);
    await run(mail(w.token, w.memberMail, { subject: `[#${key}] hi` }));
    expect(await matchedTo(w, task.id)).toHaveLength(0);
  });

  it("a Member who owns the task does match it", async () => {
    const w = await world();
    const { task, key } = await aTask(w);
    await db.task.update({ where: { id: task.id }, data: { ownerId: w.member } });
    expect(await run(mail(w.token, w.memberMail, { subject: `[#${key}] hi` }))).toMatchObject({
      outcome: "UPDATED",
    });
    expect(await matchedTo(w, task.id)).toHaveLength(1);
  });

  it("a deactivated person matches nothing", async () => {
    const w = await world();
    const { task, key } = await aTask(w);
    await db.membership.update({ where: { id: w.admin }, data: { deactivatedAt: NOW } });
    await run(mail(w.token, w.adminMail, { subject: `[#${key}] hi` }));
    expect(await matchedTo(w, task.id)).toHaveLength(0);
  });

  it("a task ID or thread from another workspace does not match", async () => {
    const a = await world();
    const b = await world();
    // Give b more tasks than a has, so that the number exists only in b.
    await aTask(a);
    await aTask(b);
    await aTask(b);
    const other = await aTask(b);
    expect(Number(other.key.slice(2))).toBeGreaterThan(1);
    const beforeA = await taskCount(a);
    const bySubject = await run(mail(a.token, a.adminMail, { subject: `[#${other.key}] hi` }));
    const byThread = await run(
      mail(a.token, a.adminMail, { threadRef: `<${other.message.externalId}>` }),
    );
    expect(bySubject).toMatchObject({ outcome: "CREATED" });
    expect(byThread).toMatchObject({ outcome: "CREATED" });
    expect(await taskCount(a)).toBe(beforeA + 2);
    expect(await matchedTo(b, other.task.id)).toHaveLength(0);
    expect(await db.inboundMessage.count({ where: { workspaceId: a.id, taskId: other.task.id } })).toBe(0);
  });

  it("a rejected sender is not matched and keeps metadata only", async () => {
    const w = await world();
    const { task, key } = await aTask(w);
    const m = mail(w.token, `x${hex()}@stranger.example`, { subject: `[#${key}] hi` });
    expect(await run(m)).toMatchObject({ outcome: "REJECTED_SENDER" });
    expect(await matchedTo(w, task.id)).toHaveLength(0);
    const row = await db.inboundMessage.findFirstOrThrow({
      where: { workspaceId: w.id, externalId: m.externalId },
    });
    expect(row).toMatchObject({ taskId: null, subject: null, body: null });
  });

  it("an automatic reply is never matched", async () => {
    const w = await world();
    const { task, key } = await aTask(w);
    const result = await run(mail(w.token, w.adminMail, { subject: `[#${key}] away`, autoSubmitted: true }));
    expect(result).toMatchObject({ outcome: "UNMATCHED", reason: "auto_mail" });
    expect(await matchedTo(w, task.id)).toHaveLength(0);
  });
});

describe("S83: duplicate delivery", () => {
  it("the same message twice is matched once", async () => {
    const w = await world();
    const { task, key } = await aTask(w);
    const m = mail(w.token, w.adminMail, { subject: `[#${key}] once` });
    expect(await run(m)).toMatchObject({ outcome: "UPDATED" });
    expect(await run(m)).toEqual({ status: "duplicate" });
    expect(await matchedTo(w, task.id)).toHaveLength(1);
  });

  it("two at once are matched once", async () => {
    const w = await world();
    const { task, key } = await aTask(w);
    const m = mail(w.token, w.adminMail, { subject: `[#${key}] race` });
    const results = await Promise.all([run(m), run(m)]);
    expect(results.filter((r) => r.status === "duplicate")).toHaveLength(1);
    expect(await matchedTo(w, task.id)).toHaveLength(1);
  });
});
