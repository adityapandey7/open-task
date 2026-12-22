// E10 S85: a reply to a notification email is applied to its task through
// ingest(), against a real database. Each test makes its own workspace(s) and
// asserts on rows of those, never on whole tables.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { newCaptureToken } from "../../src/lib/capture";
import { localFullDay } from "../../src/lib/dates";
import { INBOUND_PRUNE_JOB, type InboundMessage } from "../../src/lib/inbound";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { notificationThreadTask } from "../../src/server/email";
import { ingest } from "../../src/server/inbound/ingest";
import { inboundPruneHandler } from "../../src/server/inbound/prune";
import { replyAddressFor } from "../../src/server/inbound/reply-address";
import { localStorage } from "../../src/server/storage";
import type { WorkActor } from "../../src/server/work/actor";
import { getHistory } from "../../src/server/work/history";
import { getReply, getReplyNote } from "../../src/server/work/email-reply";
import { workspaceStatuses } from "../../src/server/work/statuses";
import { setStatus } from "../../src/server/work/task-status";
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
const folder = mkdtempSync(join(tmpdir(), "s85-"));
beforeAll(async () => {
  process.env.REPLY_TOKEN_SECRET = `unit-secret-${randomBytes(16).toString("hex")}`;
  process.env.INBOUND_EMAIL_DOMAIN = "in.example.test";
  await createMigratedDatabase(url, configured);
});
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
  rmSync(folder, { recursive: true, force: true });
});

const hex = () => randomBytes(8).toString("hex");
const NOW = new Date("2026-12-21T09:00:00Z");
const DUE = new Date("2026-12-23T00:00:00Z");

type Person = WorkActor & { email: string; userId: string };

async function person(workspaceId: string, role: WorkActor["role"]): Promise<Person> {
  const email = `${hex()}@example.test`;
  const user = await db.user.create({ data: { email, name: `P ${role} ${hex()}` } });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId: await companyFor(db, workspaceId, role) },
  });
  return { workspaceId, membershipId: id, role, email, userId: user.id };
}

/** A workspace with an Admin, a Manager owner, a Member owner, outsiders and a client user. */
async function world() {
  // A workspace id is a UUID, which a reply address carries.
  const id = randomUUID();
  await db.workspace.create({ data: { id, name: `W ${hex()}` } });
  const admin = await person(id, "ADMIN");
  // A Member edits only the tasks they own; a Manager only those of their clients.
  const owner = await person(id, "MEMBER");
  const other = await person(id, "MEMBER");
  const client = await person(id, "CLIENT");
  const token = newCaptureToken();
  await db.captureAddress.create({ data: { workspaceId: id, token } });
  const statuses = await workspaceStatuses(forWorkspace(admin, db));
  const status = (name: string) => statuses.find((s) => s.name === name)!;
  return { id, admin, owner, other, client, token, status };
}
type World = Awaited<ReturnType<typeof world>>;

let counter = 1000;
async function task(
  w: World,
  over: { owner?: Person; due?: Date | null; status?: string } = {},
) {
  const number = ++counter;
  const owner = over.owner ?? w.owner;
  const row = await db.task.create({
    data: {
      workspaceId: w.id,
      number,
      title: `Task ${hex()}`,
      ownerId: owner.membershipId,
      assignedById: w.admin.membershipId,
      statusId: w.status(over.status ?? "In progress").id,
      dueDate: over.due === undefined ? DUE : over.due,
      visibility: "INTERNAL",
    },
  });
  return { row, key: `T-${number}`, number };
}
type Made = Awaited<ReturnType<typeof task>>;

const reply = (
  w: World,
  t: Made,
  from: Person,
  text: string,
  over: Partial<InboundMessage> = {},
): InboundMessage => ({
  channel: "EMAIL",
  externalId: `r-${hex()}`,
  to: replyAddressFor({ workspaceId: w.id, number: t.number })!,
  from: from.email,
  fromName: null,
  subject: `Re: [#${t.key}] Banner`,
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

const run = (message: InboundMessage, now = NOW) =>
  ingest(message, { db, now, storage: () => localStorage(folder) });

const stored = (id: string) => db.task.findUniqueOrThrow({ where: { id } });
const activity = (taskId: string) =>
  db.activityEntry.findMany({ where: { entityType: "task", entityId: taskId }, orderBy: { createdAt: "asc" } });
const comments = (taskId: string) => db.comment.findMany({ where: { taskId } });
const mailsOf = (w: World) => db.outboundEmail.count({ where: { workspaceId: w.id } });
const pdf = () => new Uint8Array(Buffer.from(`%PDF-1.4\n% ${hex()} ${"x".repeat(32)}\n`));

describe("S85: N more days", () => {
  it("moves the due date by calendar days from the current due date, as the owner", async () => {
    const w = await world();
    const t = await task(w);
    const result = await run(reply(w, t, w.owner, "Need 2 more days\n\nThanks"));
    expect(result).toMatchObject({ outcome: "UPDATED", reason: "reply_due:2", taskKey: t.key });
    expect((await stored(t.row.id)).dueDate).toEqual(new Date("2026-12-25T00:00:00Z"));
    const entries = await activity(t.row.id);
    const change = entries.find((e) => e.field === "dueDate");
    expect(change).toMatchObject({ source: "EMAIL", actorId: w.owner.membershipId });
    expect(change?.sourceMessageId).toBe((result as { id: string }).id);
    // The same source link is on the stored message, which is matched to the task.
    expect(await db.inboundMessage.findUniqueOrThrow({ where: { id: (result as { id: string }).id } }))
      .toMatchObject({ taskId: t.row.id, outcome: "UPDATED", body: "Need 2 more days\n\nThanks" });
  });

  it("works for staff with edit rights who are not the owner (an Admin)", async () => {
    const w = await world();
    const t = await task(w);
    await run(reply(w, t, w.admin, "Need another week"));
    expect((await stored(t.row.id)).dueDate).toEqual(new Date("2026-12-30T00:00:00Z"));
  });

  it("is unclear on a task with no due date: an Internal comment, no date set", async () => {
    const w = await world();
    const t = await task(w, { due: null });
    const result = await run(reply(w, t, w.owner, "Need 2 more days"));
    expect(result).toMatchObject({ outcome: "UPDATED", reason: "reply_comment" });
    expect((await stored(t.row.id)).dueDate).toBeNull();
    expect(await comments(t.row.id)).toHaveLength(1);
  });

  it("is refused for staff who may not edit the task, with a History note and no mail", async () => {
    const w = await world();
    const t = await task(w);
    const mails = await mailsOf(w);
    const result = await run(reply(w, t, w.other, "Need 2 more days"));
    expect(result).toMatchObject({ outcome: "UNMATCHED", reason: "reply_no_rights", taskKey: t.key });
    expect((await stored(t.row.id)).dueDate).toEqual(DUE);
    expect(await comments(t.row.id)).toHaveLength(0);
    expect((await activity(t.row.id)).map((e) => [e.field, e.newValue])).toContainEqual([
      "emailReply",
      "no_rights",
    ]);
    // The text of a reply from someone with no rights is not kept.
    expect(await db.inboundMessage.findUniqueOrThrow({ where: { id: (result as { id: string }).id } }))
      .toMatchObject({ taskId: t.row.id, subject: null, body: null });
    // Nobody is emailed back.
    expect(await mailsOf(w)).toBe(mails);
  });
});

describe("S85: Done", () => {
  it("raises Reported done, never closes, and a second Done writes no second entry", async () => {
    const w = await world();
    const t = await task(w);
    const before = await stored(t.row.id);
    const first = await run(reply(w, t, w.owner, "Done"));
    expect(first).toMatchObject({ outcome: "REPORTED", reason: "reply_done" });
    const after = await stored(t.row.id);
    expect(after.reportedDoneAt).not.toBeNull();
    expect(after.reportedDoneById).toBe(w.owner.membershipId);
    // Not closed: status, owner and due date are as they were.
    expect(after).toMatchObject({
      statusId: before.statusId,
      ownerId: before.ownerId,
      dueDate: before.dueDate,
    });
    const again = await run(reply(w, t, w.admin, "Done!"));
    expect(again).toMatchObject({ outcome: "REPORTED", reason: "reply_done_again" });
    expect((await stored(t.row.id)).reportedDoneById).toBe(w.owner.membershipId);
    expect((await activity(t.row.id)).filter((e) => e.field === "reportedDone")).toHaveLength(1);
  });

  it("a Done from someone who may not edit raises nothing", async () => {
    const w = await world();
    const t = await task(w);
    const result = await run(reply(w, t, w.other, "Done"));
    expect(result).toMatchObject({ outcome: "UNMATCHED", reason: "reply_no_rights" });
    expect((await stored(t.row.id)).reportedDoneAt).toBeNull();
  });
});

describe("S85: anything else", () => {
  it.each([
    ["Please reassign this to someone else", "reassign"],
    ["Delete this task", "delete"],
    ["Close the task, it is complete", "close"],
    ["Can we talk about the banner tomorrow?", "question"],
  ])("%j becomes an Internal comment and changes nothing else (%s)", async (text) => {
    const w = await world();
    const t = await task(w);
    const before = await stored(t.row.id);
    const result = await run(reply(w, t, w.owner, text));
    expect(result).toMatchObject({ outcome: "UPDATED", reason: "reply_comment" });
    const found = await comments(t.row.id);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ visibility: "INTERNAL", body: text, authorId: w.owner.membershipId });
    expect((await activity(t.row.id)).find((e) => e.field === "comment")).toMatchObject({
      source: "EMAIL",
    });
    const after = await stored(t.row.id);
    expect(after).toMatchObject({
      statusId: before.statusId,
      ownerId: before.ownerId,
      dueDate: before.dueDate,
      reportedDoneAt: null,
    });
    expect(await db.task.count({ where: { id: t.row.id } })).toBe(1);
  });
});

describe("S85: a finished task", () => {
  it("is not changed by a reply, and the owner is told in History", async () => {
    const w = await world();
    const t = await task(w, { status: "Completed" });
    const mails = await mailsOf(w);
    const result = await run(reply(w, t, w.owner, "Need 2 more days"));
    expect(result).toMatchObject({ outcome: "UNMATCHED", reason: "reply_closed" });
    const after = await stored(t.row.id);
    expect(after.dueDate).toEqual(DUE);
    expect(after.reportedDoneAt).toBeNull();
    expect(await mailsOf(w)).toBe(mails);
    // The text of a reply from someone allowed to write is kept for the owner.
    expect(await db.inboundMessage.findUniqueOrThrow({ where: { id: (result as { id: string }).id } }))
      .toMatchObject({ taskId: t.row.id, body: "Need 2 more days" });
    const note = await getReplyNote(w.owner, t.key, NOW, db);
    // It was made completed, so nothing says when.
    expect(note).toMatchObject({ reason: "closed", you: true, completedOn: null });
    // The line under the entry says what was asked for.
    const history = await getHistory(w.owner, t.key, undefined, db);
    expect(history!.entries[0]).toMatchObject({
      icon: "warn",
      tone: "warn",
      email: { note: expect.stringContaining('"Need 2 more days" ignored') },
    });
  });

  it("says the day it was completed when a status change did it (S130)", async () => {
    const w = await world();
    const t = await task(w);
    const done = w.status("Completed").id;
    const version = (await stored(t.row.id)).version;
    expect(await setStatus(w.admin, t.key, done, version, db)).toMatchObject({ status: "ok" });
    await run(reply(w, t, w.owner, "Need 2 more days"));
    expect(await getReplyNote(w.owner, t.key, new Date(), db)).toMatchObject({
      reason: "closed",
      completedOn: localFullDay(new Date()),
    });
  });
});

describe("S85: who sends", () => {
  it("a client user's reply changes nothing and says nothing to the client", async () => {
    const w = await world();
    const t = await task(w);
    const result = await run(reply(w, t, w.client, "Need 5 more days"));
    expect(result).toMatchObject({ outcome: "UNMATCHED", reason: "reply_no_rights" });
    expect((await stored(t.row.id)).dueDate).toEqual(DUE);
    expect(await comments(t.row.id)).toHaveLength(0);
  });

  it("an address that is not a member's login, or an unverified sender, is rejected", async () => {
    const w = await world();
    const t = await task(w);
    const stranger = reply(w, t, { ...w.owner, email: `${hex()}@example.test` }, "Need 2 more days");
    expect(await run(stranger)).toMatchObject({ outcome: "REJECTED_SENDER", reason: "not_allowed" });
    const forged = reply(w, t, w.owner, "Need 2 more days", { authenticated: false });
    expect(await run(forged)).toMatchObject({ outcome: "REJECTED_SENDER", reason: "unverified" });
    expect((await stored(t.row.id)).dueDate).toEqual(DUE);
  });

  it("a deactivated person's reply is rejected", async () => {
    const w = await world();
    const gone = await person(w.id, "MEMBER");
    await db.membership.update({ where: { id: gone.membershipId }, data: { deactivatedAt: NOW } });
    const t = await task(w, { owner: gone });
    expect(await run(reply(w, t, gone, "Need 2 more days"))).toMatchObject({
      outcome: "REJECTED_SENDER",
    });
    expect((await stored(t.row.id)).dueDate).toEqual(DUE);
  });
});

describe("S85: the signed address", () => {
  it("an address with a changed task number or signature is not ours", async () => {
    const w = await world();
    const t = await task(w);
    const address = replyAddressFor({ workspaceId: w.id, number: t.number })!;
    const other = await task(w);
    const swapped = address.replace(`+${t.number}.`, `+${other.number}.`);
    expect(await run(reply(w, t, w.owner, "Need 2 more days", { to: swapped }))).toEqual({
      status: "ignored",
    });
    // The last character of the signature, made another one.
    const altered = address.replace(/(.)@/, (_, last: string) => `${last === "0" ? "1" : "0"}@`);
    expect(altered).not.toBe(address);
    await run(reply(w, t, w.owner, "Need 2 more days", { to: altered }));
    expect((await stored(t.row.id)).dueDate).toEqual(DUE);
    expect((await stored(other.row.id)).dueDate).toEqual(DUE);
  });

  it("another workspace's address cannot be used by a member of this one", async () => {
    const a = await world();
    const b = await world();
    const t = await task(a);
    const theirs = await task(b);
    // B's valid address for B's task, sent by A's owner: not a member of B.
    const message = reply(b, theirs, a.owner, "Need 2 more days");
    expect(await run(message)).toMatchObject({ outcome: "REJECTED_SENDER" });
    expect((await stored(t.row.id)).dueDate).toEqual(DUE);
    expect((await stored(theirs.row.id)).dueDate).toEqual(DUE);
  });

  it("a task number that does not exist changes nothing", async () => {
    const w = await world();
    const t = await task(w);
    const ghost = { ...t, number: t.number + 5000, key: `T-${t.number + 5000}` };
    const result = await run(reply(w, ghost, w.owner, "Need 2 more days"));
    expect(result).toMatchObject({ outcome: "UNMATCHED", reason: "match_failed" });
    expect((await stored(t.row.id)).dueDate).toEqual(DUE);
  });
});

describe("S85: one delivery, once", () => {
  it("a second delivery of the same message moves nothing more", async () => {
    const w = await world();
    const t = await task(w);
    const message = reply(w, t, w.owner, "Need 2 more days");
    expect(await run(message)).toMatchObject({ outcome: "UPDATED" });
    expect(await run(message)).toEqual({ status: "duplicate" });
    expect((await stored(t.row.id)).dueDate).toEqual(new Date("2026-12-25T00:00:00Z"));
    expect((await activity(t.row.id)).filter((e) => e.field === "dueDate")).toHaveLength(1);
  });

  it("two deliveries at once move it once", async () => {
    const w = await world();
    const t = await task(w);
    const message = reply(w, t, w.owner, "Need 2 more days");
    const results = await Promise.all([run(message), run(message)]);
    expect(results.filter((r) => r.status === "recorded")).toHaveLength(1);
    expect((await stored(t.row.id)).dueDate).toEqual(new Date("2026-12-25T00:00:00Z"));
  });
});

describe("S85: files", () => {
  it("are stored on the task for a sender who may add them", async () => {
    const w = await world();
    const t = await task(w);
    const result = await run(
      reply(w, t, w.owner, "Here is the proof", {
        attachments: [{ name: "proof.pdf", size: 0, content: pdf() }],
      }),
    );
    expect(result).toMatchObject({ outcome: "UPDATED", reason: "reply_comment" });
    const files = await db.deliverable.findMany({ where: { taskId: t.row.id } });
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ fileName: "proof.pdf", kind: "FILE" });
  });

  it("are not stored when the reply is refused", async () => {
    const w = await world();
    const t = await task(w);
    await run(
      reply(w, t, w.other, "Here is the proof", {
        attachments: [{ name: "proof.pdf", size: 0, content: pdf() }],
      }),
    );
    expect(await db.deliverable.count({ where: { taskId: t.row.id } })).toBe(0);
  });
});

describe("S85: matching a reply to the capture address", () => {
  it("applies a reply that names the task in its subject, as the mapped person", async () => {
    const w = await world();
    const t = await task(w);
    await db.allowedSender.create({
      data: { workspaceId: w.id, kind: "EMAIL", value: `s${hex()}@x.example`, membershipId: w.owner.membershipId },
    });
    const sender = (await db.allowedSender.findFirstOrThrow({ where: { workspaceId: w.id } })).value;
    const message: InboundMessage = {
      ...reply(w, t, w.owner, "Need 3 more days"),
      to: `capture+${w.token}@in.example.test`,
      from: sender,
    };
    expect(await run(message)).toMatchObject({ outcome: "UPDATED", reason: "reply_due:3", taskKey: t.key });
    expect((await stored(t.row.id)).dueDate).toEqual(new Date("2026-12-26T00:00:00Z"));
  });

  it("finds the task from the Message-ID of a notification that was sent", async () => {
    const w = await world();
    const t = await task(w);
    // Stored without angle brackets; looked up with or without.
    const messageId = `n-${t.number}-${hex()}@in.example.test`;
    await db.outboundEmail.create({
      data: {
        workspaceId: w.id,
        to: w.owner.email,
        subject: `[#${t.key}] x`,
        body: "x",
        status: "SENT",
        messageId,
        taskId: t.row.id,
      },
    });
    expect(await notificationThreadTask(w.id, [`<${messageId}>`], { db })).toBe(t.row.id);
    // Another workspace's thread, and a message that never left, are not found.
    const other = await world();
    expect(await notificationThreadTask(other.id, [messageId], { db })).toBeNull();
    const unsent = `n-${t.number}-${hex()}@in.example.test`;
    await db.outboundEmail.create({
      data: { workspaceId: w.id, to: w.owner.email, subject: "x", body: "x", messageId: unsent, taskId: t.row.id },
    });
    expect(await notificationThreadTask(w.id, [unsent], { db })).toBeNull();
    // And a reply that quotes it is applied to the task, as the mapped person.
    const sender = `s${hex()}@x.example`;
    await db.allowedSender.create({
      data: { workspaceId: w.id, kind: "EMAIL", value: sender, membershipId: w.owner.membershipId },
    });
    const threaded: InboundMessage = {
      ...reply(w, t, w.owner, "Done"),
      to: `capture+${w.token}@in.example.test`,
      from: sender,
      subject: "Re: your task",
      threadRef: `<${messageId}>`,
    };
    expect(await run(threaded)).toMatchObject({ outcome: "REPORTED", taskKey: t.key });
  });
});

describe("S85: History and the original reply", () => {
  it("shows an Email entry with View reply to the owner, and the reply text on request", async () => {
    const w = await world();
    const t = await task(w);
    const result = (await run(reply(w, t, w.owner, "Need 2 more days"))) as { id: string };
    const page = await getHistory(w.owner, t.key, undefined, db);
    const entry = page?.entries.find((e) => e.email);
    expect(entry?.source).toBe("Email");
    expect(entry?.email).toMatchObject({ messageId: result.id, reply: "view" });
    const found = await getReply(w.owner, t.key, result.id, db);
    expect(found.status).toBe("ok");
    expect(found.status === "ok" && found.reply.text).toContain("Need 2 more days");
  });

  it("does not offer the reply to a person who is neither owner nor Admin", async () => {
    const w = await world();
    const t = await task(w);
    const result = (await run(reply(w, t, w.owner, "Need 2 more days"))) as { id: string };
    expect((await getReply(w.other, t.key, result.id, db)).status).not.toBe("ok");
  });

  it("removes the text after 30 days and says so; the entry stays", async () => {
    const w = await world();
    const t = await task(w);
    const result = (await run(reply(w, t, w.owner, "Need 2 more days"))) as { id: string };
    const old = new Date(NOW.getTime() - 31 * 86_400_000);
    await db.inboundMessage.update({ where: { id: result.id }, data: { receivedAt: old, createdAt: old } });
    await inboundPruneHandler(
      { workspaceId: w.id, kind: INBOUND_PRUNE_JOB, dedupeKey: hex(), attempts: 1, payload: null } as never,
      { now: NOW, db } as never,
    );
    const row = await db.inboundMessage.findUniqueOrThrow({ where: { id: result.id } });
    expect(row).toMatchObject({ taskId: t.row.id, subject: null, body: null });
    expect((await getReply(w.owner, t.key, result.id, db)).status).toBe("removed");
    expect((await activity(t.row.id)).some((e) => e.sourceMessageId === result.id)).toBe(true);
  });
});
