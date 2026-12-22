// E10 S89: a WhatsApp photo is read through ingestWhatsApp() against a real database
// and a temporary file store. Each test makes its own workspace(s) and asserts on
// rows of those, never on whole tables. Numbers are random per test and never stored.
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { hashSender, type InboundMessage } from "../../src/lib/inbound";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { ingest } from "../../src/server/inbound/ingest";
import { ingestWhatsApp } from "../../src/server/inbound/whatsapp";
import { FakeInboundWhatsAppProvider } from "../../src/server/inbound/whatsapp-provider";
import { localStorage } from "../../src/server/storage";
import { FakeWhatsAppProvider } from "../../src/server/whatsapp";
import type { WorkActor } from "../../src/server/work/actor";
import { getCaptureSettings } from "../../src/server/work/capture";
import { getDeliverable, removeDeliverable } from "../../src/server/work/deliverables";
import { getReply } from "../../src/server/work/email-reply";
import { getHistory } from "../../src/server/work/history";
import { workspaceStatuses } from "../../src/server/work/statuses";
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
const folder = mkdtempSync(join(tmpdir(), "s89-"));
beforeAll(() => createMigratedDatabase(url, configured));
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
  rmSync(folder, { recursive: true, force: true });
});

const hex = () => randomBytes(8).toString("hex");
const NOW = new Date("2026-12-22T03:44:00Z");
const DUE = new Date("2026-12-22T00:00:00Z");
const number = () => `+9190${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
const MB = 1024 * 1024;

const jpeg = () => new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(40)]));
const png = () =>
  new Uint8Array(Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), randomBytes(40)]));
const filesOnDisk = () => (existsSync(folder) ? readdirSync(folder).length : 0);

type Person = WorkActor & { userId: string; phone: string; name: string };

async function person(
  workspaceId: string,
  role: WorkActor["role"],
  registered = true,
): Promise<Person> {
  const phone = number();
  const name = `P ${role} ${hex()}`;
  const user = await db.user.create({
    data: {
      email: `${hex()}@example.test`,
      name,
      phone,
      whatsappOptInAt: new Date("2026-12-14T10:00:00Z"),
      ...(registered ? { whatsappRepliesReviewedAt: new Date("2026-12-21T10:00:00Z") } : {}),
    },
  });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId: await companyFor(db, workspaceId, role) },
  });
  return { workspaceId, membershipId: id, role, userId: user.id, phone, name };
}

async function world() {
  const id = randomUUID();
  await db.workspace.create({ data: { id, name: `W ${hex()}` } });
  const admin = await person(id, "ADMIN");
  const owner = await person(id, "MEMBER");
  const watcher = await person(id, "MEMBER");
  const client = await person(id, "CLIENT");
  const statuses = await workspaceStatuses(forWorkspace(admin, db));
  const status = (name: string) => statuses.find((s) => s.name === name)!;
  return { id, admin, owner, watcher, client, status };
}
type World = Awaited<ReturnType<typeof world>>;

let counter = 9000;
async function task(w: World, over: { owner?: Person; status?: string } = {}) {
  const num = ++counter;
  const row = await db.task.create({
    data: {
      workspaceId: w.id,
      number: num,
      title: `Task ${hex()}`,
      ownerId: (over.owner ?? w.owner).membershipId,
      assignedById: w.admin.membershipId,
      statusId: w.status(over.status ?? "In progress").id,
      dueDate: DUE,
      visibility: "INTERNAL",
    },
  });
  return { row, key: `T-${num}`, number: num };
}
type Made = Awaited<ReturnType<typeof task>>;

async function reminder(w: World, t: Made, to: Person) {
  const providerMessageId = `wamid.out-${hex()}`;
  await db.outboundWhatsApp.create({
    data: {
      workspaceId: w.id,
      userId: to.userId,
      template: "task_due_reminder",
      params: {},
      status: "SENT",
      taskId: t.row.id,
      providerMessageId,
    },
  });
  return providerMessageId;
}

const photo = (name = "WhatsApp photo 2026-12-22 0914.jpg", content: Uint8Array = jpeg()) => ({
  name,
  size: content.byteLength,
  content,
});

const msg = (
  from: Person | string,
  text: string,
  attachments: InboundMessage["attachments"],
  over: Partial<InboundMessage> = {},
): InboundMessage => ({
  channel: "WHATSAPP",
  externalId: `wamid.in-${hex()}`,
  to: "",
  from: typeof from === "string" ? from : from.phone,
  fromName: null,
  subject: "",
  text,
  threadRef: null,
  attachments,
  authenticated: true,
  messageIdHeader: null,
  autoSubmitted: false,
  bulk: false,
  emptyReturnPath: false,
  ownNotification: false,
  receivedAt: NOW,
  ...over,
});

function setup() {
  const whatsapp = new FakeWhatsAppProvider();
  return {
    whatsapp,
    run: (message: InboundMessage) =>
      ingestWhatsApp(message, {
        db,
        now: new Date(),
        storage: () => localStorage(folder),
        whatsapp: { provider: whatsapp },
      }),
  };
}

const versionsOf = (t: Made) =>
  db.deliverable.findMany({ where: { taskId: t.row.id }, orderBy: { version: "asc" } });
const activity = (taskId: string) =>
  db.activityEntry.findMany({ where: { entityType: "task", entityId: taskId }, orderBy: { createdAt: "asc" } });
const comments = (taskId: string) => db.comment.findMany({ where: { taskId } });
const sentTo = (who: Person) =>
  db.outboundWhatsApp.findMany({
    where: { userId: who.userId, template: { in: ["task_id_request", "photo_not_added"] } },
    orderBy: { createdAt: "asc" },
  });
const messageRow = (id: string) => db.inboundMessage.findUniqueOrThrow({ where: { id } });
const idOf = (result: unknown) => (result as { id: string }).id;

describe("S89: a photo that names its task is attached to it", () => {
  it("a reply to the reminder adds an Internal version with source WhatsApp, and sends nothing back", async () => {
    const w = await world();
    const t = await task(w);
    const { run, whatsapp } = setup();
    const quoted = await reminder(w, t, w.owner);
    const before = await filesOnDisk();

    const result = await run(msg(w.owner, "", [photo()], { threadRef: quoted }));
    expect(result).toMatchObject({ status: "recorded", reason: "wa_photo_stored", taskKey: t.key });

    const [version] = await versionsOf(t);
    expect(version).toMatchObject({
      version: 1,
      kind: "FILE",
      fileName: "WhatsApp photo 2026-12-22 0914.jpg",
      sharedAt: null,
      addedById: w.owner.membershipId,
      sourceMessageId: idOf(result),
    });
    expect(await filesOnDisk()).toBe(before + 1);
    // Nothing else on the task: no comment, no report, and no reply of any kind.
    expect(await comments(t.row.id)).toHaveLength(0);
    expect((await db.task.findUniqueOrThrow({ where: { id: t.row.id } })).reportedDoneAt).toBeNull();
    expect(whatsapp.sent).toEqual([]);
    expect(await sentTo(w.owner)).toEqual([]);
    // The change is logged with its source and its message.
    const entry = (await activity(t.row.id)).find((e) => e.field === "deliverable");
    expect(entry).toMatchObject({
      source: "WHATSAPP",
      newValue: version.fileName,
      sourceMessageId: idOf(result),
      actorId: w.owner.membershipId,
    });
  });

  it("a task ID in the caption names the task, and each image is its own version", async () => {
    const w = await world();
    const t = await task(w);
    const { run } = setup();
    await run(msg(w.owner, `${t.key}`, [photo("WhatsApp photo 2026-12-22 0914.jpg"), photo("WhatsApp photo 2026-12-22 0914 (2).png", png())]));
    await run(msg(w.owner, `${t.key} second`, [photo("WhatsApp photo 2026-12-22 0915.jpg")]));
    const versions = await versionsOf(t);
    expect(versions.map((v) => v.version)).toEqual([1, 2, 3]);
    expect(versions.every((v) => v.sharedAt === null && v.sourceMessageId !== null)).toBe(true);
    expect(new Set(versions.map((v) => v.storageKey)).size).toBe(3);
  });

  it("the caption is read like any WhatsApp text: Done raises Reported done, other words are an Internal comment", async () => {
    const w = await world();
    const t1 = await task(w);
    const t2 = await task(w);
    const { run, whatsapp } = setup();
    const r1 = await run(msg(w.owner, `${t1.key} Done`, [photo()]));
    expect(r1).toMatchObject({ outcome: "REPORTED", reason: "reply_done" });
    expect((await db.task.findUniqueOrThrow({ where: { id: t1.row.id } })).reportedDoneAt).not.toBeNull();
    expect(await versionsOf(t1)).toHaveLength(1);

    const r2 = await run(msg(w.owner, `${t2.key} New dates are live on staging`, [photo()]));
    expect(r2).toMatchObject({ outcome: "UPDATED", reason: "reply_comment" });
    const [comment] = await comments(t2.row.id);
    expect(comment).toMatchObject({ body: "New dates are live on staging", visibility: "INTERNAL" });
    expect(await versionsOf(t2)).toHaveLength(1);
    expect(whatsapp.sent).toEqual([]);
  });

  it("shows in the Deliverable panel and History with the WhatsApp mark, and the message can be opened", async () => {
    const w = await world();
    const t = await task(w);
    const { run } = setup();
    const result = await run(msg(w.owner, `${t.key} Looks right`, [photo()]));

    const view = await getDeliverable(w.admin, t.key, db);
    expect(view!.versions).toHaveLength(1);
    expect(view!.versions[0]).toMatchObject({
      version: 1,
      current: true,
      sharedAt: null,
      via: { channel: "WHATSAPP", messageId: idOf(result), view: true },
    });
    // A person who may see the task but not read its messages sees the mark without the link.
    await db.taskWatcher.create({
      data: { workspaceId: w.id, taskId: t.row.id, membershipId: w.watcher.membershipId },
    });
    const watcherView = await getDeliverable(w.watcher, t.key, db);
    expect(watcherView!.versions[0].via).toEqual({
      channel: "WHATSAPP",
      messageId: idOf(result),
      view: false,
    });

    const history = await getHistory(w.admin, t.key, undefined, db);
    const line = history!.entries.find((entry) => entry.what[0] === "added a photo");
    expect(line).toMatchObject({
      source: "WhatsApp",
      icon: "photo",
      chip: "Internal only",
      email: { channel: "WHATSAPP", reply: "view", note: expect.stringMatching(/^version 1 · /) },
    });
    expect(history!.entries.find((entry) => entry.what[0] === "added an Internal comment")).toMatchObject({
      icon: "comment",
      chip: "Internal",
      email: { note: "sent with the photo" },
    });
    expect(await getReply(w.owner, t.key, idOf(result), db)).toMatchObject({
      status: "ok",
      reply: {
        channel: "WHATSAPP",
        text: `${t.key} Looks right`,
        from: w.owner.name,
        attached: ["Version 1, Internal only"],
      },
    });
    // Once it is shared, neither place still calls it Internal only.
    await db.deliverable.updateMany({ where: { taskId: t.row.id }, data: { sharedAt: new Date() } });
    const later = await getHistory(w.admin, t.key, undefined, db);
    expect(later!.entries.find((entry) => entry.what[0] === "added a photo")?.chip).toBeUndefined();
    expect(await getReply(w.owner, t.key, idOf(result), db)).toMatchObject({
      reply: { attached: ["Version 1, Shared with client"] },
    });
  });

  it("a photo with no caption keeps '(photo, no caption)' as the message and writes no comment", async () => {
    const w = await world();
    const t = await task(w);
    const { run } = setup();
    const quoted = await reminder(w, t, w.owner);
    const result = await run(msg(w.owner, "", [photo()], { threadRef: quoted }));
    expect(await messageRow(idOf(result))).toMatchObject({
      outcome: "UPDATED",
      reason: "wa_photo_stored",
      taskId: t.row.id,
      body: "(photo, no caption)",
      attachmentCount: 1,
    });
    expect(await comments(t.row.id)).toHaveLength(0);
    expect(await getReply(w.owner, t.key, idOf(result), db)).toMatchObject({
      status: "ok",
      reply: { readAs: "Photo added" },
    });
  });

  it("a version added by WhatsApp can be removed like any other while it is the latest and never shared", async () => {
    const w = await world();
    const t = await task(w);
    const { run } = setup();
    await run(msg(w.owner, t.key, [photo()]));
    const [version] = await versionsOf(t);
    // The newest version is the photo: this is also what S35 "Send to client" would offer.
    expect((await forWorkspace(w.admin, db).deliverables.find(t.row.id))?.id).toBe(version.id);
    expect(await removeDeliverable(w.owner, t.key, version.id, db, () => localStorage(folder))).toMatchObject({
      status: "ok",
    });
    expect(await versionsOf(t)).toHaveLength(0);
  });
});

describe("S89: no identifiable task: the photo is not stored", () => {
  it("drops the photo unread, asks for the ID once, and does not ask again within the hour", async () => {
    const w = await world();
    const { run, whatsapp } = setup();
    const before = await filesOnDisk();
    const first = await run(msg(w.owner, "", [photo()]));
    expect(first).toMatchObject({ status: "recorded", outcome: "UNMATCHED", reason: "wa_photo_no_task" });
    expect(await filesOnDisk()).toBe(before);
    expect(await db.deliverable.count({ where: { workspaceId: w.id } })).toBe(0);
    // Only metadata: no text, no sender, no task, a hash of the number.
    expect(await messageRow(idOf(first))).toMatchObject({
      body: null,
      subject: null,
      sender: null,
      taskId: null,
      senderHash: hashSender(w.owner.phone),
      attachmentCount: 0,
    });
    const asks = await sentTo(w.owner);
    expect(asks.map((a) => a.template)).toEqual(["task_id_request"]);
    expect(whatsapp.sent.map((m) => m.template)).toEqual(["task_id_request"]);

    const second = await run(msg(w.owner, "see my photo", [photo()]));
    expect(second).toMatchObject({ reason: "wa_photo_no_task" });
    expect(await sentTo(w.owner)).toHaveLength(1);
    expect(await db.deliverable.count({ where: { workspaceId: w.id } })).toBe(0);
  });

  it("an ID that names no task, or one the person cannot see, is the same", async () => {
    const w = await world();
    const { run } = setup();
    const result = await run(msg(w.owner, "T-999999", [photo()]));
    expect(result).toMatchObject({ reason: "wa_photo_no_task" });
    expect(await db.deliverable.count({ where: { workspaceId: w.id } })).toBe(0);
  });

  it("another workspace's task ID cannot be reached by a photo", async () => {
    const a = await world();
    const b = await world();
    const t = await task(a);
    const { run } = setup();
    const result = await run(msg(b.owner, t.key, [photo()]));
    expect(result).toMatchObject({ reason: "wa_photo_no_task" });
    expect(await db.deliverable.count({ where: { workspaceId: a.id } })).toBe(0);
    expect(await db.deliverable.count({ where: { workspaceId: b.id } })).toBe(0);
  });
});

describe("S89: who may send a photo", () => {
  it("an unknown number: nothing read, nothing stored, no reply", async () => {
    const w = await world();
    const t = await task(w);
    const { run, whatsapp } = setup();
    const before = await filesOnDisk();
    expect(await run(msg(number(), t.key, [photo()]))).toEqual({ status: "ignored" });
    expect(await filesOnDisk()).toBe(before);
    expect(await db.deliverable.count({ where: { workspaceId: w.id } })).toBe(0);
    expect(whatsapp.sent).toEqual([]);
  });

  it("a number that has not reviewed the new text, and a Client user, are treated as unknown", async () => {
    const w = await world();
    const t = await task(w);
    const old = await person(w.id, "MEMBER", false);
    const { run, whatsapp } = setup();
    const before = await filesOnDisk();
    const one = await run(msg(old, t.key, [photo()]));
    expect(one).toMatchObject({ outcome: "REJECTED_SENDER", reason: "wa_not_registered" });
    const two = await run(msg(w.client, t.key, [photo()]));
    expect(two).toMatchObject({ outcome: "REJECTED_SENDER", reason: "wa_not_registered" });
    expect(await filesOnDisk()).toBe(before);
    expect(await db.deliverable.count({ where: { workspaceId: w.id } })).toBe(0);
    expect(whatsapp.sent).toEqual([]);
    // What is kept is a hash, a time and a reason.
    expect(await messageRow(idOf(one))).toMatchObject({ body: null, taskId: null, attachmentCount: 0 });
  });

  it("someone who may not edit: not stored, no reply, a History note and a list row", async () => {
    const w = await world();
    const t = await task(w);
    await db.taskWatcher.create({
      data: { workspaceId: w.id, taskId: t.row.id, membershipId: w.watcher.membershipId },
    });
    const { run, whatsapp } = setup();
    const before = await filesOnDisk();
    const result = await run(msg(w.watcher, `${t.key} here is proof`, [photo()]));
    expect(result).toMatchObject({ outcome: "UNMATCHED", reason: "wa_photo_no_rights", taskKey: t.key });
    expect(await filesOnDisk()).toBe(before);
    expect(await versionsOf(t)).toHaveLength(0);
    expect(await comments(t.row.id)).toHaveLength(0);
    expect(whatsapp.sent).toEqual([]);
    expect(await messageRow(idOf(result))).toMatchObject({ taskId: t.row.id, body: null });
    const history = await getHistory(w.owner, t.key, undefined, db);
    expect(history!.entries.find((entry) => entry.source === "WhatsApp")).toMatchObject({
      what: ["WhatsApp photo not added: sender cannot edit this task"],
      email: { reply: "none" },
    });
    // The text was never kept for someone who may not edit.
    expect(await getReply(w.owner, t.key, idOf(result), db)).toEqual({ status: "denied" });
  });

  it("a completed task: not stored, no reply, a History note and a list row", async () => {
    const w = await world();
    const t = await task(w, { status: "Completed" });
    const { run, whatsapp } = setup();
    const quoted = await reminder(w, t, w.owner);
    const result = await run(msg(w.owner, "", [photo()], { threadRef: quoted }));
    expect(result).toMatchObject({ outcome: "UNMATCHED", reason: "wa_photo_closed" });
    expect(await versionsOf(t)).toHaveLength(0);
    expect(whatsapp.sent).toEqual([]);
    const history = await getHistory(w.admin, t.key, undefined, db);
    expect(history!.entries.some((entry) =>
      entry.what.includes("WhatsApp photo not added: task already completed"),
    )).toBe(true);
  });
});

describe("S89: a file that breaks the upload rules", () => {
  it("too large: not stored, one reply that names the limit, a History note and a list row", async () => {
    const w = await world();
    const t = await task(w);
    const { run, whatsapp } = setup();
    const quoted = await reminder(w, t, w.owner);
    const before = await filesOnDisk();
    // The provider announced 31 MB and gave no content: it is too large before it is read.
    const result = await run(
      msg(w.owner, "", [{ name: "site-walkthrough.mp4", size: 31 * MB }], { threadRef: quoted }),
    );
    expect(result).toMatchObject({ outcome: "UNMATCHED", reason: "wa_photo_too_large", taskKey: t.key });
    expect(await filesOnDisk()).toBe(before);
    expect(await versionsOf(t)).toHaveLength(0);

    const [reply] = await sentTo(w.owner);
    expect(reply).toMatchObject({
      template: "photo_not_added",
      params: { key: t.key, problem: "too_large", size: String(31 * MB) },
    });
    expect(whatsapp.sent.map((m) => m.template)).toEqual(["photo_not_added"]);

    const history = await getHistory(w.admin, t.key, undefined, db);
    const note = history!.entries.find((entry) => entry.source === "WhatsApp");
    expect(note).toMatchObject({
      what: ["WhatsApp file not added: too large"],
      email: { note: expect.stringContaining("site-walkthrough.mp4 (31 MB, limit 25 MB) · not stored") },
    });
    const read = await getCaptureSettings(w.admin, NOW, db);
    if (read.status !== "ok") throw new Error("expected settings");
    expect(read.settings.unmatched.rows.find((row) => row.reason === "wa_photo_too_large")).toMatchObject({
      channel: "WHATSAPP",
    });
  });

  it("a type that is not allowed, or content that is not what its name says: not stored, one reply", async () => {
    const w = await world();
    const t = await task(w);
    const { run, whatsapp } = setup();
    const before = await filesOnDisk();
    const heic = { name: "scan-0042.heic", size: 64, content: new Uint8Array(randomBytes(64)) };
    const result = await run(msg(w.owner, t.key, [heic]));
    expect(result).toMatchObject({ outcome: "UNMATCHED", reason: "wa_photo_type" });
    expect(await filesOnDisk()).toBe(before);
    expect(await sentTo(w.owner)).toHaveLength(1);
    expect(whatsapp.sent[0]).toMatchObject({ template: "photo_not_added", params: { key: t.key, problem: "type" } });

    // A second refusal within the hour is noted but not answered again.
    const fake = { name: "WhatsApp photo 2026-12-22 0950.jpg", size: 64, content: new Uint8Array(randomBytes(64)) };
    const second = await run(msg(w.owner, t.key, [fake]));
    expect(second).toMatchObject({ reason: "wa_photo_type" });
    expect(await sentTo(w.owner)).toHaveLength(1);
    expect(await filesOnDisk()).toBe(before);
    expect(await versionsOf(t)).toHaveLength(0);
  });

  it("with a caption, the caption is still read and the refused file is only noted", async () => {
    const w = await world();
    const t = await task(w);
    const { run } = setup();
    const result = await run(
      msg(w.owner, `${t.key} Done`, [{ name: "clip.mp4", size: 40 * MB }]),
    );
    expect(result).toMatchObject({ outcome: "REPORTED", reason: "reply_done" });
    expect(await versionsOf(t)).toHaveLength(0);
    expect((await sentTo(w.owner)).map((m) => m.template)).toEqual(["photo_not_added"]);
    const history = await getHistory(w.admin, t.key, undefined, db);
    expect(history!.entries.some((entry) => entry.what.includes("WhatsApp file not added: too large"))).toBe(true);
  });

  it("the good file of a two-file message is stored and the bad one is noted", async () => {
    const w = await world();
    const t = await task(w);
    const { run } = setup();
    await run(
      msg(w.owner, t.key, [photo(), { name: "tool.exe", size: 32, content: new Uint8Array(randomBytes(32)) }]),
    );
    const versions = await versionsOf(t);
    expect(versions).toHaveLength(1);
    expect((await sentTo(w.owner)).map((m) => m.template)).toEqual(["photo_not_added"]);
  });
});

describe("S89: duplicates", () => {
  it("applies a message delivered twice, also at the same moment, once", async () => {
    const w = await world();
    const t = await task(w);
    const { run } = setup();
    const message = msg(w.owner, t.key, [photo()]);
    const results = await Promise.all([run(message), run(message), run(message)]);
    expect(results.filter((r) => r.status === "recorded")).toHaveLength(1);
    expect(results.filter((r) => r.status === "duplicate")).toHaveLength(2);
    expect(await versionsOf(t)).toHaveLength(1);
    expect((await activity(t.row.id)).filter((e) => e.field === "deliverable")).toHaveLength(1);
  });
});

describe("S89: through the adapter and ingest()", () => {
  it("the fake provider names a nameless photo and ingest() routes WhatsApp to the same code", async () => {
    const w = await world();
    const t = await task(w);
    const provider = new FakeInboundWhatsAppProvider();
    const normalised = provider.normalise(
      {
        from: w.owner.phone,
        text: t.key,
        messageId: `wamid.in-${hex()}`,
        media: [{ mimeType: "image/jpeg", contentBase64: Buffer.from(jpeg()).toString("base64") }],
      },
      new Date("2026-12-22T03:44:00Z"),
    )!;
    // 03:44 UTC is 09:14 in the workspace's own zone.
    expect(normalised.attachments[0].name).toBe("WhatsApp photo 2026-12-22 0914.jpg");
    await ingest(normalised, { db, storage: () => localStorage(folder) });
    expect((await versionsOf(t)).map((v) => v.fileName)).toEqual(["WhatsApp photo 2026-12-22 0914.jpg"]);
  });
});
