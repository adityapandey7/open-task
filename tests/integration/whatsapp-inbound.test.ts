// E10 S88: a WhatsApp message is read through ingest() against a real database.
// Each test makes its own workspace(s) and asserts on rows of those, never on
// whole tables. Phone numbers are random per test and are never asserted to be
// stored: a message row keeps a hash of the number only.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { hashSender, type InboundMessage } from "../../src/lib/inbound";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { saveOwnProfile } from "../../src/server/auth/profile";
import { ingest } from "../../src/server/inbound/ingest";
import { ingestWhatsApp } from "../../src/server/inbound/whatsapp";
import { FakeWhatsAppProvider } from "../../src/server/whatsapp";
import type { WorkActor } from "../../src/server/work/actor";
import { getCaptureSettings } from "../../src/server/work/capture";
import { getReply, getReplyNote } from "../../src/server/work/email-reply";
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
beforeAll(() => createMigratedDatabase(url, configured));
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
});

const hex = () => randomBytes(8).toString("hex");
const NOW = new Date("2026-12-22T09:00:00Z");
const DUE = new Date("2026-12-22T00:00:00Z");
const number = () => `+9190${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

type Person = WorkActor & { userId: string; phone: string; name: string };

/** A person with a number; `registered` also opts in and has reviewed the replies text. */
async function person(
  workspaceId: string,
  role: WorkActor["role"],
  mode: "registered" | "old-consent" | "whatsapp-off" | "no-number" = "registered",
): Promise<Person> {
  const phone = number();
  const name = `P ${role} ${hex()}`;
  const user = await db.user.create({
    data: {
      email: `${hex()}@example.test`,
      name,
      ...(mode === "no-number"
        ? {}
        : {
            phone,
            ...(mode === "whatsapp-off"
              ? {}
              : {
                  whatsappOptInAt: new Date("2026-12-14T10:00:00Z"),
                  ...(mode === "registered"
                    ? { whatsappRepliesReviewedAt: new Date("2026-12-21T10:00:00Z") }
                    : {}),
                }),
          }),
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
  const other = await person(id, "MEMBER");
  const watcher = await person(id, "MEMBER");
  const client = await person(id, "CLIENT");
  const statuses = await workspaceStatuses(forWorkspace(admin, db));
  const status = (name: string) => statuses.find((s) => s.name === name)!;
  return { id, admin, owner, other, watcher, client, status };
}
type World = Awaited<ReturnType<typeof world>>;

let counter = 5000;
async function task(
  w: World,
  over: { owner?: Person; due?: Date | null; status?: string } = {},
) {
  const num = ++counter;
  const owner = over.owner ?? w.owner;
  const row = await db.task.create({
    data: {
      workspaceId: w.id,
      number: num,
      title: `Task ${hex()}`,
      ownerId: owner.membershipId,
      assignedById: w.admin.membershipId,
      statusId: w.status(over.status ?? "In progress").id,
      dueDate: over.due === undefined ? DUE : over.due,
      visibility: "INTERNAL",
    },
  });
  return { row, key: `T-${num}`, number: num };
}
type Made = Awaited<ReturnType<typeof task>>;

/** A reminder we sent to `to` about the task, which a reply can quote. */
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

const msg = (from: Person | string, text: string, over: Partial<InboundMessage> = {}): InboundMessage => ({
  channel: "WHATSAPP",
  externalId: `wamid.in-${hex()}`,
  to: "",
  from: typeof from === "string" ? from : from.phone,
  fromName: null,
  subject: "",
  text,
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

function setup() {
  const whatsapp = new FakeWhatsAppProvider();
  return {
    whatsapp,
    // The real clock by default: the hourly limit on the ask reads the time the
    // ask row was written, which is the database's.
    run: (message: InboundMessage, now: Date = new Date()) =>
      ingestWhatsApp(message, { db, now, whatsapp: { provider: whatsapp } }),
  };
}

const stored = (id: string) => db.task.findUniqueOrThrow({ where: { id } });
const activity = (taskId: string) =>
  db.activityEntry.findMany({ where: { entityType: "task", entityId: taskId }, orderBy: { createdAt: "asc" } });
const comments = (taskId: string) => db.comment.findMany({ where: { taskId } });
const asks = (who: Person) =>
  db.outboundWhatsApp.findMany({ where: { userId: who.userId, template: "task_id_request" } });
const rowsOf = (w: World) => db.inboundMessage.findMany({ where: { workspaceId: w.id } });

describe("S88: Done", () => {
  it("a reply that quotes the reminder raises Reported done, never closes, and sends nothing back", async () => {
    const w = await world();
    const t = await task(w);
    const { run, whatsapp } = setup();
    const quoted = await reminder(w, t, w.owner);
    const before = await stored(t.row.id);

    const result = await run(msg(w.owner, "Done", { threadRef: quoted }));
    expect(result).toMatchObject({ outcome: "REPORTED", reason: "reply_done", taskKey: t.key });
    const after = await stored(t.row.id);
    expect(after.reportedDoneAt).not.toBeNull();
    expect(after.reportedDoneById).toBe(w.owner.membershipId);
    expect(after.reportedDoneVia).toBe("WHATSAPP");
    // Open, and nothing else touched: status, owner and due date are as they were.
    expect(after).toMatchObject({
      statusId: before.statusId,
      ownerId: before.ownerId,
      dueDate: before.dueDate,
    });
    const entry = (await activity(t.row.id)).find((e) => e.field === "reportedDone");
    expect(entry).toMatchObject({ source: "WHATSAPP", actorId: w.owner.membershipId });
    expect(entry?.sourceMessageId).toBe((result as { id: string }).id);
    // The Admin is told in the app, and the notice says WhatsApp.
    const notes = await db.notification.findMany({
      where: { workspaceId: w.id, event: "REPORT_ARRIVED" },
    });
    expect(notes.map((n) => n.recipientId)).toEqual([w.admin.membershipId]);
    expect(notes[0].dedupeKey.endsWith(":wa")).toBe(true);
    // No reply of any kind.
    expect(whatsapp.sent).toEqual([]);
    expect(await asks(w.owner)).toEqual([]);
  });

  it("'T-322 Done' names the task by its ID, and a second Done writes no second entry", async () => {
    const w = await world();
    const t = await task(w);
    const { run } = setup();
    expect(await run(msg(w.owner, `${t.key} Done`))).toMatchObject({
      outcome: "REPORTED",
      reason: "reply_done",
    });
    expect(await run(msg(w.owner, `done ${t.key.toLowerCase()}`))).toMatchObject({
      reason: "reply_done_again",
    });
    expect((await activity(t.row.id)).filter((e) => e.field === "reportedDone")).toHaveLength(1);
    expect((await stored(t.row.id)).reportedDoneById).toBe(w.owner.membershipId);
  });

  it("shows in History with a WhatsApp source, and the message is readable by the owner and an Admin", async () => {
    const w = await world();
    const t = await task(w);
    const { run } = setup();
    const result = (await run(msg(w.owner, `${t.key} Done`))) as { id: string };
    const history = await getHistory(w.admin, t.key, undefined, db);
    const line = history!.entries.find((entry) => entry.source === "WhatsApp");
    expect(line).toMatchObject({ what: ["reported this done"], icon: "flag" });
    expect(line?.email).toMatchObject({
      channel: "WHATSAPP",
      messageId: result.id,
      reply: "view",
      note: "status unchanged, waiting for confirmation",
    });
    // Exactly what was received, the sender by name and never by number.
    const read = await getReply(w.owner, t.key, result.id, db);
    expect(read).toMatchObject({
      status: "ok",
      reply: { channel: "WHATSAPP", text: `${t.key} Done`, from: w.owner.name, readAs: "Reported done" },
    });
    expect(JSON.stringify(read)).not.toContain(w.owner.phone);
    // Not anyone else's to read.
    expect(await getReply(w.other, t.key, result.id, db)).toEqual({ status: "denied" });
  });
});

describe("S88: N more days", () => {
  it("moves the due date at once for the owner and logs it as WhatsApp", async () => {
    const w = await world();
    const t = await task(w);
    const { run, whatsapp } = setup();
    const quoted = await reminder(w, t, w.owner);
    const result = await run(msg(w.owner, "Need 2 more days", { threadRef: quoted }));
    expect(result).toMatchObject({ outcome: "UPDATED", reason: "reply_due:2", taskKey: t.key });
    expect((await stored(t.row.id)).dueDate).toEqual(new Date("2026-12-24T00:00:00Z"));
    const change = (await activity(t.row.id)).find((e) => e.field === "dueDate");
    expect(change).toMatchObject({ source: "WHATSAPP", actorId: w.owner.membershipId });
    expect(change?.sourceMessageId).toBe((result as { id: string }).id);
    const history = await getHistory(w.admin, t.key, undefined, db);
    expect(history!.entries.find((entry) => entry.source === "WhatsApp")?.what).toEqual([
      "moved the due date ",
      { strong: "Tue 22 Dec 2026", old: true },
      " to ",
      { strong: "Thu 24 Dec 2026" },
    ]);
    // What it answered is kept with the message; a message that names the task has none.
    expect(await getReply(w.owner, t.key, (result as { id: string }).id, db)).toMatchObject({
      status: "ok",
      reply: { subject: `reminder for ${t.key}`, attached: [] },
    });
    const named = await run(msg(w.owner, `${t.key} Need 1 more day`));
    expect(await getReply(w.owner, t.key, (named as { id: string }).id, db)).toMatchObject({
      reply: { subject: "" },
    });
    expect(whatsapp.sent).toEqual([]);
  });

  it("moves it from the current due date, by the ID, and from an Admin who may edit", async () => {
    const w = await world();
    const t = await task(w, { due: new Date("2026-12-30T00:00:00Z") });
    const { run } = setup();
    await run(msg(w.admin, `${t.key}: need another week`));
    expect((await stored(t.row.id)).dueDate).toEqual(new Date("2027-01-06T00:00:00Z"));
  });

  it("is unclear on a task with no due date: an Internal comment, no date set", async () => {
    const w = await world();
    const t = await task(w, { due: null });
    const { run } = setup();
    expect(await run(msg(w.owner, `${t.key} Need 2 more days`))).toMatchObject({
      reason: "reply_comment",
    });
    expect((await stored(t.row.id)).dueDate).toBeNull();
  });
});

describe("S88: anything else on a known task", () => {
  it.each([
    ["Please reassign this to someone else", "reassign"],
    ["Delete this task", "delete"],
    ["Close the task, it is complete", "close"],
    ["Waiting for Dana to confirm the copy, will do after lunch", "note"],
  ])("%j becomes an Internal comment and changes nothing else (%s)", async (text) => {
    const w = await world();
    const t = await task(w);
    const { run, whatsapp } = setup();
    const quoted = await reminder(w, t, w.owner);
    const before = await stored(t.row.id);
    expect(await run(msg(w.owner, text, { threadRef: quoted }))).toMatchObject({
      outcome: "UPDATED",
      reason: "reply_comment",
    });
    const found = await comments(t.row.id);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ visibility: "INTERNAL", body: text, authorId: w.owner.membershipId });
    expect((await activity(t.row.id)).find((e) => e.field === "comment")).toMatchObject({
      source: "WHATSAPP",
    });
    // It never closes, deletes or reassigns.
    expect(await stored(t.row.id)).toMatchObject({
      statusId: before.statusId,
      ownerId: before.ownerId,
      dueDate: before.dueDate,
      reportedDoneAt: null,
    });
    expect(await db.task.count({ where: { id: t.row.id } })).toBe(1);
    expect(whatsapp.sent).toEqual([]);
  });
});

describe("S88: no rights, or a finished task", () => {
  it("a watcher who may not edit changes nothing, gets no reply, and the owner is told in History", async () => {
    const w = await world();
    const t = await task(w);
    await db.taskWatcher.create({
      data: { workspaceId: w.id, taskId: t.row.id, membershipId: w.watcher.membershipId },
    });
    const { run, whatsapp } = setup();
    const result = await run(msg(w.watcher, `${t.key} Need 2 more days`));
    expect(result).toMatchObject({ outcome: "UNMATCHED", reason: "reply_no_rights", taskKey: t.key });
    expect((await stored(t.row.id)).dueDate).toEqual(DUE);
    expect(await comments(t.row.id)).toHaveLength(0);
    expect(whatsapp.sent).toEqual([]);
    expect(await asks(w.watcher)).toEqual([]);
    expect(await db.inboundMessage.findUniqueOrThrow({ where: { id: (result as { id: string }).id } }))
      .toMatchObject({ taskId: t.row.id, body: null, subject: null });
    const history = await getHistory(w.owner, t.key, undefined, db);
    const line = history!.entries.find((entry) => entry.source === "WhatsApp");
    expect(line?.what).toEqual(["WhatsApp message not applied: sender cannot edit this task"]);
    expect(line).toMatchObject({ icon: "warn", tone: "warn" });
    expect(line?.email?.note).toContain(w.watcher.name);
    expect(line?.email?.note).toContain("no change made, no reply sent");
    expect(await getReplyNote(w.owner, t.key, NOW, db)).toMatchObject({
      reason: "no_rights",
      channel: "WHATSAPP",
    });
  });

  it("a completed task is not changed, and nobody is answered", async () => {
    const w = await world();
    const t = await task(w, { status: "Completed" });
    const { run, whatsapp } = setup();
    expect(await run(msg(w.owner, `${t.key} Need 2 more days`))).toMatchObject({
      outcome: "UNMATCHED",
      reason: "reply_closed",
    });
    expect(await stored(t.row.id)).toMatchObject({ dueDate: DUE, reportedDoneAt: null });
    expect(whatsapp.sent).toEqual([]);
    const history = await getHistory(w.admin, t.key, undefined, db);
    expect(history!.entries.some((entry) =>
      entry.what.includes("WhatsApp message not applied: task already completed"),
    )).toBe(true);
  });
});

describe("S88: an unknown number", () => {
  it("is not read: nothing changes, nothing is stored of the message, no reply", async () => {
    const w = await world();
    const t = await task(w);
    const { run, whatsapp } = setup();
    const stranger = number();
    const rows = (await rowsOf(w)).length;
    expect(await run(msg(stranger, `${t.key} Done`))).toEqual({ status: "ignored" });
    expect(await stored(t.row.id)).toMatchObject({ reportedDoneAt: null, dueDate: DUE });
    expect(await comments(t.row.id)).toHaveLength(0);
    expect((await rowsOf(w)).length).toBe(rows);
    expect(
      await db.inboundMessage.count({ where: { senderHash: hashSender(stranger) } }),
    ).toBe(0);
    expect(whatsapp.sent).toEqual([]);
    expect(await db.outboundWhatsApp.count({ where: { template: "task_id_request", workspaceId: w.id } })).toBe(0);
  });

  it.each([
    ["opted in under the old text and not reviewed", "old-consent" as const],
    ["WhatsApp turned off", "whatsapp-off" as const],
  ])("a staff number with %s is treated like an unknown number", async (_label, mode) => {
    const w = await world();
    const t = await task(w);
    const who = await person(w.id, "MEMBER", mode);
    await db.task.update({ where: { id: t.row.id }, data: { ownerId: who.membershipId } });
    const { run, whatsapp } = setup();
    const result = await run(msg(who, `${t.key} Done`));
    expect(result).toMatchObject({
      outcome: "REJECTED_SENDER",
      reason: "wa_not_registered",
    });
    expect(await stored(t.row.id)).toMatchObject({ reportedDoneAt: null });
    // Metadata only: a hash, a time and the reason.
    const row = await db.inboundMessage.findUniqueOrThrow({ where: { id: (result as { id: string }).id } });
    expect(row).toMatchObject({ channel: "WHATSAPP", senderHash: hashSender(who.phone), taskId: null, body: null });
    expect(JSON.stringify(row)).not.toContain(who.phone.slice(3));
    expect(whatsapp.sent).toEqual([]);
    expect(await asks(who)).toEqual([]);
  });

  it("a Client user's number is never registered, even with WhatsApp on and reviewed", async () => {
    const w = await world();
    const t = await task(w);
    const { run, whatsapp } = setup();
    expect(await run(msg(w.client, `${t.key} Done`))).toMatchObject({
      outcome: "REJECTED_SENDER",
      reason: "wa_not_registered",
    });
    expect(await stored(t.row.id)).toMatchObject({ reportedDoneAt: null });
    expect(whatsapp.sent).toEqual([]);
  });

  it("a deactivated person's number is not registered", async () => {
    const w = await world();
    const gone = await person(w.id, "MEMBER");
    await db.membership.update({ where: { id: gone.membershipId }, data: { deactivatedAt: NOW } });
    const t = await task(w, { owner: gone });
    const { run } = setup();
    // Still a known number, so the message is recorded as metadata only.
    expect(await run(msg(gone, `${t.key} Done`))).toMatchObject({
      outcome: "REJECTED_SENDER",
      reason: "wa_not_registered",
    });
    expect(await stored(t.row.id)).toMatchObject({ reportedDoneAt: null });
  });
});

describe("S88: the task cannot be determined", () => {
  it("asks for the task ID once, with the same words whatever the reason, and at most once an hour", async () => {
    const w = await world();
    const { run, whatsapp } = setup();
    const t0 = new Date();
    const first = await run(msg(w.owner, "Done"), t0);
    expect(first).toMatchObject({
      outcome: "UNMATCHED",
      reason: "wa_id_requested",
    });
    expect(whatsapp.sent).toEqual([
      { to: w.owner.phone, template: "task_id_request", params: {} },
    ]);
    expect(await asks(w.owner)).toHaveLength(1);

    // A second unclear message in the hour: recorded, nobody answered.
    const second = await run(msg(w.owner, "T-99999 Done"), new Date(t0.getTime() + 14 * 60_000));
    expect(second).toMatchObject({ outcome: "UNMATCHED", reason: "wa_id_no_reply" });
    expect(whatsapp.sent).toHaveLength(1);

    // An hour later the ask may go again, with the identical message.
    const later = await run(msg(w.owner, "done please"), new Date(t0.getTime() + 61 * 60_000 + 1000));
    expect(later).toMatchObject({ outcome: "UNMATCHED", reason: "wa_id_requested" });
    expect(whatsapp.sent).toHaveLength(2);
    expect(whatsapp.sent[1]).toEqual(whatsapp.sent[0]);
    // Nothing was stored of any of the three.
    for (const result of [first, second, later]) {
      const row = await db.inboundMessage.findUniqueOrThrow({
        where: { id: (result as { id: string }).id },
      });
      expect(row).toMatchObject({ taskId: null, body: null, subject: null });
    }
  });

  it("does not tell a missing task from one the person cannot see", async () => {
    const w = await world();
    const b = await world();
    const mine = await task(w);
    const theirs = await task(w, { owner: w.other });
    const foreign = await task(b);
    const { run, whatsapp } = setup();
    // No such task, a task of another owner (a Member cannot see it), a task of another workspace.
    for (const key of ["T-999999", theirs.key, foreign.key]) {
      const sender = await person(w.id, "MEMBER");
      const result = await run(msg(sender, `${key} Done`));
      expect(result).toMatchObject({ outcome: "UNMATCHED", reason: "wa_id_requested" });
    }
    expect(whatsapp.sent).toHaveLength(3);
    expect(new Set(whatsapp.sent.map((m) => `${m.template}|${JSON.stringify(m.params)}`)).size).toBe(1);
    for (const t of [mine, theirs, foreign]) {
      expect(await stored(t.row.id)).toMatchObject({ reportedDoneAt: null, dueDate: DUE });
    }
  });

  it("an empty message is recorded and ignored without an ask", async () => {
    const w = await world();
    const { run, whatsapp } = setup();
    expect(await run(msg(w.owner, "   "))).toMatchObject({ outcome: "UNMATCHED", reason: "empty" });
    expect(whatsapp.sent).toEqual([]);
  });

  it("a quote of someone else's reminder does not name the task", async () => {
    const w = await world();
    const t = await task(w);
    const { run } = setup();
    // The reminder went to the other member; a reply quoting it from the owner is not theirs to use.
    const quoted = await reminder(w, t, w.other);
    expect(await run(msg(w.owner, "Done", { threadRef: quoted }))).toMatchObject({
      reason: "wa_id_requested",
    });
    // Nor does a message id of anything but a reminder.
    await db.outboundWhatsApp.create({
      data: {
        workspaceId: w.id,
        userId: w.owner.userId,
        template: "daily_digest",
        params: {},
        status: "SENT",
        taskId: t.row.id,
        providerMessageId: "wamid.digest-1",
      },
    });
    expect(await run(msg(w.owner, "Done", { threadRef: "wamid.digest-1" }))).toMatchObject({
      reason: "wa_id_no_reply",
    });
    expect(await stored(t.row.id)).toMatchObject({ reportedDoneAt: null });
  });
});

describe("S88: duplicates, limits and isolation", () => {
  it("applies a message delivered twice, also at the same moment, once", async () => {
    const w = await world();
    const t = await task(w);
    const { run } = setup();
    const message = msg(w.owner, `${t.key} Need 2 more days`);
    const results = await Promise.all([run(message), run(message), run({ ...message })]);
    expect(results.filter((r) => r.status === "duplicate")).toHaveLength(2);
    expect((await stored(t.row.id)).dueDate).toEqual(new Date("2026-12-24T00:00:00Z"));
    expect((await activity(t.row.id)).filter((e) => e.field === "dueDate")).toHaveLength(1);
    // And once more later: still nothing.
    expect(await run(message)).toEqual({ status: "duplicate" });
  });

  it("stops after 20 messages an hour from one number, and processes nothing more", async () => {
    const w = await world();
    const t = await task(w);
    const { run } = setup();
    for (let i = 0; i < 20; i++) await run(msg(w.owner, `${t.key} thinking about it ${i}`));
    const over = await run(msg(w.owner, `${t.key} Done`));
    expect(over).toMatchObject({ outcome: "REJECTED_SENDER", reason: "rate_sender" });
    expect((await stored(t.row.id)).reportedDoneAt).toBeNull();
  });

  it("one workspace's person cannot reach another's task by ID, and ingest() routes WhatsApp the same way", async () => {
    const a = await world();
    const b = await world();
    const mine = await task(a);
    const theirs = await task(b);
    const whatsapp = new FakeWhatsAppProvider();
    // Through ingest(), the channel-agnostic entry.
    const result = await ingest(msg(a.owner, `${theirs.key} Done`), { db, now: NOW });
    expect(result).toMatchObject({ status: "recorded", outcome: "UNMATCHED" });
    expect(await stored(theirs.row.id)).toMatchObject({ reportedDoneAt: null });
    expect(await stored(mine.row.id)).toMatchObject({ reportedDoneAt: null });
    expect(whatsapp.sent).toEqual([]);
    // The message row is in the sender's own workspace only.
    expect(await db.inboundMessage.count({ where: { workspaceId: b.id } })).toBe(0);
  });

  it("never stores the number: a message row has a hash only", async () => {
    const w = await world();
    const t = await task(w);
    const { run } = setup();
    await run(msg(w.owner, `${t.key} Done`));
    await run(msg(w.owner, "Done"));
    await run(msg(await person(w.id, "MEMBER", "old-consent"), "Done"));
    const digits = w.owner.phone.slice(3);
    expect(JSON.stringify(await rowsOf(w))).not.toContain(digits);
    expect(JSON.stringify(await db.activityEntry.findMany({ where: { entityId: t.row.id } }))).not.toContain(digits);
  });
});

describe("S88: the S80 list and the registered numbers", () => {
  it("lists the WhatsApp messages that became no work, with channel and the new reasons, and no number", async () => {
    const w = await world();
    const { run } = setup();
    const old = await person(w.id, "MEMBER", "old-consent");
    await run(msg(old, "Done"));
    await run(msg(w.owner, "Done"));
    await run(msg(w.owner, "Done again"));
    const read = await getCaptureSettings(w.admin, NOW, db);
    expect(read.status).toBe("ok");
    if (read.status !== "ok") return;
    const rows = read.settings.unmatched.rows.filter((row) => row.channel === "WHATSAPP");
    expect(rows.map((row) => row.reason).sort()).toEqual(
      ["wa_id_no_reply", "wa_id_requested", "wa_not_registered"].sort(),
    );
    expect(rows.every((row) => row.sentTo === "Business number" && row.senderHash.length === 8)).toBe(true);
    expect(JSON.stringify(read.settings)).not.toContain(w.owner.phone);
    expect(JSON.stringify(read.settings)).not.toContain(w.owner.phone.slice(3));
  });

  it("lists each registered number masked and read only, and who has not reviewed", async () => {
    const w = await world();
    const old = await person(w.id, "MEMBER", "old-consent");
    const off = await person(w.id, "MEMBER", "whatsapp-off");
    const read = await getCaptureSettings(w.admin, NOW, db);
    if (read.status !== "ok") throw new Error("denied");
    const phones = read.settings.senders.filter((sender) => sender.kind === "PHONE");
    const owner = phones.find((sender) => sender.value.endsWith(w.owner.phone.slice(-4)));
    expect(owner).toMatchObject({ readOnly: true, notReviewed: false, mappedTo: `Person: ${w.owner.name}` });
    expect(owner?.value).toMatch(/^\+91 \u2022{5} \u2022\d{4}$/);
    expect(phones.find((s) => s.mappedTo === `Person: ${old.name}`)).toMatchObject({ notReviewed: true });
    // WhatsApp off, a Client user: not listed.
    expect(phones.some((s) => s.mappedTo === `Person: ${off.name}`)).toBe(false);
    expect(phones.some((s) => s.mappedTo === `Person: ${w.client.name}`)).toBe(false);
    expect(JSON.stringify(read.settings)).not.toContain(w.owner.phone);
  });
});

describe("S88: reviewing the new text", () => {
  it("Save with WhatsApp on is the review; until then replies are ignored, reminders are not affected", async () => {
    const w = await world();
    const old = await person(w.id, "MEMBER", "old-consent");
    const t = await task(w, { owner: old });
    const { run } = setup();
    expect(await run(msg(old, `${t.key} Done`))).toMatchObject({ reason: "wa_not_registered" });

    const saved = await saveOwnProfile(
      { userId: old.userId },
      { phone: old.phone, whatsapp: true, staff: true },
      db,
      new Date("2026-12-22T08:00:00Z"),
    );
    expect(saved).toMatchObject({ status: "ok", profile: { whatsappOn: true, needsReview: false } });
    expect(await run(msg(old, `${t.key} Done`, { receivedAt: NOW }))).toMatchObject({
      outcome: "REPORTED",
    });
  });

  it("a client's Save reviews nothing, and a profile that is off needs no review", async () => {
    const w = await world();
    const client = await person(w.id, "CLIENT", "old-consent");
    const saved = await saveOwnProfile(
      { userId: client.userId },
      { phone: client.phone, whatsapp: true, staff: false },
      db,
    );
    expect(saved).toMatchObject({ status: "ok", profile: { needsReview: true } });
    const off = await person(w.id, "MEMBER", "whatsapp-off");
    expect(await saveOwnProfile({ userId: off.userId }, { phone: off.phone, whatsapp: false, staff: true }, db))
      .toMatchObject({ status: "ok", profile: { whatsappOn: false, needsReview: false } });
  });
});
