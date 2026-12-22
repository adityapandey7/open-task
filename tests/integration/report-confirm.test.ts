// E10 S86: confirming or dismissing a reported "Done", against a real database.
// A "Done" arrives through ingest() as in S85; the decision goes through the same
// functions the task page calls. Each test makes its own workspace and asserts on
// rows of its own, never on whole tables.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { newCaptureToken } from "../../src/lib/capture";
import type { InboundMessage } from "../../src/lib/inbound";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { ingest } from "../../src/server/inbound/ingest";
import { replyAddressFor } from "../../src/server/inbound/reply-address";
import { localStorage } from "../../src/server/storage";
import type { WorkActor } from "../../src/server/work/actor";
import { getHistory } from "../../src/server/work/history";
import { getWorkSection } from "../../src/server/work/my-work";
import { getPanel } from "../../src/server/work/notifications";
import {
  confirmReport,
  dismissReport,
  getReportOutcome,
  getReportState,
  getReportView,
} from "../../src/server/work/report";
import { getStatusSettings, removeStatus } from "../../src/server/work/status-settings";
import { workspaceStatuses } from "../../src/server/work/statuses";
import { decideReview, setStatus } from "../../src/server/work/task-status";
import { emailCounts } from "../../src/server/work/task-query";
import { getTask, updateTask } from "../../src/server/work/tasks";
import {
  createMigratedDatabase,
  databaseUrl,
  dropDatabase,
  randomDatabaseName,
} from "../support/test-database";

const configured = inject("configuredDatabaseUrl");
const url = databaseUrl(configured, randomDatabaseName("test"));
const db = createDbClient(url);
const folder = mkdtempSync(join(tmpdir(), "s86-"));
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
const NOW = new Date("2026-12-22T09:00:00Z");
const DUE = new Date("2026-12-30T00:00:00Z");

type Person = WorkActor & { email: string; userId: string };

async function person(
  workspaceId: string,
  role: WorkActor["role"],
  clientId: string | null = null,
): Promise<Person> {
  const email = `${hex()}@example.test`;
  const user = await db.user.create({ data: { email, name: `P ${role} ${hex()}` } });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId },
  });
  return { workspaceId, membershipId: id, role, email, userId: user.id, clientId };
}

/**
 * A workspace with two clients: A (a Manager, a Member who owns tasks, a client
 * user) and B (its own Manager), two Admins, another Member and a deactivated Admin.
 */
async function world() {
  const id = randomUUID();
  await db.workspace.create({ data: { id, name: `W ${hex()}` } });
  const a = await db.clientCompany.create({ data: { workspaceId: id, name: `A ${hex()}` } });
  const b = await db.clientCompany.create({ data: { workspaceId: id, name: `B ${hex()}` } });
  const admin = await person(id, "ADMIN");
  const admin2 = await person(id, "ADMIN");
  const gone = await person(id, "ADMIN");
  await db.membership.update({ where: { id: gone.membershipId }, data: { deactivatedAt: NOW } });
  const manager = await person(id, "MANAGER");
  const managerB = await person(id, "MANAGER");
  await db.clientManager.create({
    data: { workspaceId: id, clientId: a.id, membershipId: manager.membershipId },
  });
  await db.clientManager.create({
    data: { workspaceId: id, clientId: b.id, membershipId: managerB.membershipId },
  });
  const owner = await person(id, "MEMBER");
  const other = await person(id, "MEMBER");
  const client = await person(id, "CLIENT", a.id);
  await db.captureAddress.create({ data: { workspaceId: id, token: newCaptureToken() } });
  const statuses = await workspaceStatuses(forWorkspace(admin, db));
  const status = (name: string) => statuses.find((s) => s.name === name)!;
  return { id, a, b, admin, admin2, gone, manager, managerB, owner, other, client, status };
}
type World = Awaited<ReturnType<typeof world>>;

let counter = 5000;
async function task(
  w: World,
  over: { owner?: Person; status?: string; client?: "a" | "b" | null } = {},
) {
  const number = ++counter;
  const owner = over.owner ?? w.owner;
  const clientId = over.client === null ? null : (over.client === "b" ? w.b : w.a).id;
  const row = await db.task.create({
    data: {
      workspaceId: w.id,
      number,
      title: `Task ${hex()}`,
      ownerId: owner.membershipId,
      assignedById: w.admin.membershipId,
      statusId: w.status(over.status ?? "In progress").id,
      clientId,
      dueDate: DUE,
      visibility: "INTERNAL",
    },
  });
  return { row, key: `T-${number}`, number };
}
type Made = Awaited<ReturnType<typeof task>>;

const message = (w: World, t: Made, from: Person, text: string): InboundMessage => ({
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
});

/** The sender replies "Done": the flag goes up. Returns the stored message's id. */
async function reportDone(w: World, t: Made, by: Person): Promise<string> {
  const result = await ingest(message(w, t, by, "Done"), {
    db,
    now: NOW,
    storage: () => localStorage(folder),
  });
  expect(result).toMatchObject({ outcome: "REPORTED" });
  return (result as { id: string }).id;
}

const stored = (id: string) => db.task.findUniqueOrThrow({ where: { id } });
const entries = (taskId: string, field?: string) =>
  db.activityEntry.findMany({
    where: { entityType: "task", entityId: taskId, ...(field ? { field } : {}) },
    orderBy: [{ createdAt: "asc" }, { sequence: "asc" }],
  });
const told = (taskId: string, event: "REPORT_ARRIVED" | "REPORT_DECIDED") =>
  db.notification.findMany({ where: { taskId, event } });
const comments = (taskId: string) => db.comment.findMany({ where: { taskId } });
const completed = (w: World) => w.status("Completed").id;

describe("S86: a reported Done", () => {
  it("leaves the task open, and tells the Admins and the client's Manager once, not the reporter", async () => {
    const w = await world();
    const t = await task(w);
    await reportDone(w, t, w.owner);
    const after = await stored(t.row.id);
    expect(after.statusId).toBe(w.status("In progress").id);
    expect(after.reportedDoneById).toBe(w.owner.membershipId);
    const rows = await told(t.row.id, "REPORT_ARRIVED");
    expect(rows.map((row) => row.recipientId).sort()).toEqual(
      [w.admin, w.admin2, w.manager].map((one) => one.membershipId).sort(),
    );
    expect(rows.every((row) => row.actorId === w.owner.membershipId && row.inApp)).toBe(true);
    // A repeat Done while the flag is up tells nobody twice.
    await reportDone(w, t, w.admin);
    expect(await told(t.row.id, "REPORT_ARRIVED")).toHaveLength(3);
    // In the app only: no email or WhatsApp message is queued for it.
    expect(await db.outboundEmail.count({ where: { workspaceId: w.id } })).toBe(0);
    expect(await db.outboundWhatsApp.count({ where: { workspaceId: w.id } })).toBe(0);
  });

  it("appears in the confirmer's My Work and the list count, not in a stranger's", async () => {
    const w = await world();
    const t = await task(w);
    await reportDone(w, t, w.owner);
    const keys = async (actor: Person) =>
      ((await getWorkSection(actor, "confirm", NOW, db))?.rows ?? []).map((row) => row.key);
    expect(await keys(w.admin)).toContain(t.key);
    expect(await keys(w.manager)).toContain(t.key);
    // Another client's Manager does not see it; a Member has no such section; a Client none.
    expect(await keys(w.managerB)).not.toContain(t.key);
    expect(await getWorkSection(w.owner, "confirm", NOW, db)).toBeNull();
    expect(await getWorkSection(w.client, "confirm", NOW, db)).toBeNull();
    const row = (await getWorkSection(w.admin, "confirm", NOW, db))!.rows.find((one) => one.key === t.key);
    expect(row?.reported?.by).toBeTruthy();
    expect((await emailCounts(w.admin, db))!.confirm).toBeGreaterThanOrEqual(1);
    expect((await emailCounts(w.managerB, db))!.confirm).toBe(0);
    expect((await emailCounts(w.owner, db))!.confirm).toBe(0);
  });

  it("is not in the reporter's own To confirm (an Admin who reported it)", async () => {
    const w = await world();
    const t = await task(w, { owner: w.manager });
    await reportDone(w, t, w.admin);
    const mine = (await getWorkSection(w.admin, "confirm", NOW, db))!.rows.map((row) => row.key);
    expect(mine).not.toContain(t.key);
    const theirs = (await getWorkSection(w.admin2, "confirm", NOW, db))!.rows.map((row) => row.key);
    expect(theirs).toContain(t.key);
  });
});

describe("S86: Confirm", () => {
  it("completes the task through the status flow and logs both the reporter and the confirmer", async () => {
    const w = await world();
    const t = await task(w);
    const reportMessage = await reportDone(w, t, w.owner);
    const version = (await stored(t.row.id)).version;
    const result = await confirmReport(w.admin, t.key, version, "Checked on the live site", {}, db);
    expect(result).toMatchObject({ status: "ok", result: "confirmed", key: t.key });
    const after = await stored(t.row.id);
    expect(after.statusId).toBe(completed(w));
    expect(after.reportedDoneAt).toBeNull();
    expect(after.reportedDoneById).toBeNull();
    expect(after.version).toBe(version + 1);
    const log = await entries(t.row.id);
    expect(log.map((entry) => [entry.field, entry.newValue])).toEqual(
      expect.arrayContaining([
        ["status", "Completed"],
        ["reportDecision", "confirmed:Checked on the live site"],
      ]),
    );
    const decision = log.find((entry) => entry.field === "reportDecision")!;
    expect(decision.actorId).toBe(w.admin.membershipId);
    expect(decision.oldValue?.startsWith(`${w.owner.membershipId}|`)).toBe(true);
    // It points at the emailed report: "View reply".
    expect(decision.sourceMessageId).toBe(reportMessage);
    // The note is not also a comment.
    expect(await comments(t.row.id)).toHaveLength(0);
    // The reporter is told once; the confirmer is not.
    const rows = await told(t.row.id, "REPORT_DECIDED");
    expect(rows.map((row) => row.recipientId)).toEqual([w.owner.membershipId]);
    expect(rows[0].actorId).toBe(w.admin.membershipId);
  });

  it("is open to the client's Manager, never to another client's Manager, a Member, another Member or a Client", async () => {
    const w = await world();
    const t = await task(w);
    await reportDone(w, t, w.owner);
    const version = (await stored(t.row.id)).version;
    for (const denied of [w.managerB, w.other, w.client, w.owner]) {
      expect(await confirmReport(denied, t.key, version, null, {}, db)).toEqual({ status: "denied" });
      expect(await dismissReport(denied, t.key, null, db)).toEqual({ status: "denied" });
    }
    // Nothing changed.
    const kept = await stored(t.row.id);
    expect(kept.reportedDoneAt).not.toBeNull();
    expect(kept.version).toBe(version);
    expect(await confirmReport(w.manager, t.key, version, null, {}, db)).toMatchObject({ status: "ok" });
    expect((await stored(t.row.id)).statusId).toBe(completed(w));
  });

  it("is never open to the one who reported it, even an Admin or the client's Manager", async () => {
    const w = await world();
    const byAdmin = await task(w, { owner: w.manager });
    await reportDone(w, byAdmin, w.admin);
    const v1 = (await stored(byAdmin.row.id)).version;
    expect(await confirmReport(w.admin, byAdmin.key, v1, null, {}, db)).toEqual({ status: "denied" });
    expect(await dismissReport(w.admin, byAdmin.key, null, db)).toEqual({ status: "denied" });
    // The Manager who owns the task reports it; they cannot confirm their own report.
    const byManager = await task(w, { owner: w.manager });
    await reportDone(w, byManager, w.manager);
    const v2 = (await stored(byManager.row.id)).version;
    expect(await confirmReport(w.manager, byManager.key, v2, null, {}, db)).toEqual({ status: "denied" });
    expect((await stored(byManager.row.id)).reportedDoneAt).not.toBeNull();
    // Someone else can.
    expect(await confirmReport(w.admin2, byManager.key, v2, null, {}, db)).toMatchObject({ status: "ok" });
  });

  it("when two confirmers race, one wins and the other is told who", async () => {
    const w = await world();
    const t = await task(w);
    await reportDone(w, t, w.owner);
    const version = (await stored(t.row.id)).version;
    const [one, two] = await Promise.all([
      confirmReport(w.admin, t.key, version, null, {}, db),
      confirmReport(w.manager, t.key, version, null, {}, db),
    ]);
    const outcomes = [one.status, two.status].sort();
    expect(outcomes).toEqual(["decided", "ok"]);
    const loser = (one.status === "decided" ? one : two) as Extract<typeof one, { status: "decided" }>;
    expect(loser.result).toBe("confirmed");
    expect(loser.statusName).toBe("Completed");
    const winner = one.status === "ok" ? w.admin : w.manager;
    expect(loser.by).not.toBe("Someone");
    expect(loser.you).toBe(false);
    // Written once.
    expect(await entries(t.row.id, "reportDecision")).toHaveLength(1);
    expect((await entries(t.row.id, "status")).filter((entry) => entry.newValue === "Completed")).toHaveLength(1);
    expect((await entries(t.row.id, "reportDecision"))[0].actorId).toBe(winner.membershipId);
    expect(await told(t.row.id, "REPORT_DECIDED")).toHaveLength(1);
  });

  it("when someone dismissed it first, says so and changes nothing", async () => {
    const w = await world();
    const t = await task(w);
    await reportDone(w, t, w.owner);
    const version = (await stored(t.row.id)).version;
    expect(await dismissReport(w.manager, t.key, "Still missing the footer", db)).toMatchObject({
      status: "ok",
      result: "dismissed",
    });
    const result = await confirmReport(w.admin, t.key, version, null, {}, db);
    expect(result).toMatchObject({
      status: "decided",
      result: "dismissed",
      note: "Still missing the footer",
      statusName: "In progress",
      you: false,
    });
    expect((await stored(t.row.id)).statusId).toBe(w.status("In progress").id);
  });

  it("when the task changed meanwhile, says so, keeps the report and does not complete it", async () => {
    const w = await world();
    const t = await task(w);
    await reportDone(w, t, w.owner);
    const seen = (await stored(t.row.id)).version;
    expect(
      await setStatus(w.admin2, t.key, w.status("Not started").id, seen, db),
    ).toMatchObject({ status: "ok" });
    const result = await confirmReport(w.admin, t.key, seen, null, {}, db);
    expect(result).toMatchObject({ status: "changed", statusName: "Not started", version: seen + 1 });
    expect((result as { summary: string }).summary).toContain("In progress to Not started");
    const kept = await stored(t.row.id);
    expect(kept.reportedDoneAt).not.toBeNull();
    expect(kept.statusId).toBe(w.status("Not started").id);
    // With the version it was told, it goes through.
    expect(await confirmReport(w.admin, t.key, seen + 1, null, {}, db)).toMatchObject({ status: "ok" });
  });

  it("warns about open subtasks every time, and completes with them open once confirmed", async () => {
    const w = await world();
    const t = await task(w);
    await db.task.create({
      data: {
        workspaceId: w.id,
        number: ++counter,
        title: `Sub ${hex()}`,
        ownerId: w.owner.membershipId,
        assignedById: w.admin.membershipId,
        statusId: w.status("In progress").id,
        clientId: w.a.id,
        parentId: t.row.id,
        visibility: "INTERNAL",
      },
    });
    await reportDone(w, t, w.owner);
    const version = (await stored(t.row.id)).version;
    const first = await confirmReport(w.admin, t.key, version, null, {}, db);
    expect(first).toMatchObject({ status: "open-subtasks" });
    expect((first as { open: unknown[] }).open).toHaveLength(1);
    // Nothing was saved.
    expect((await stored(t.row.id)).reportedDoneAt).not.toBeNull();
    const second = await confirmReport(w.admin, t.key, version, null, { confirmOpenSubtasks: true }, db);
    expect(second).toMatchObject({ status: "ok", openSubtasks: 1 });
    expect((await entries(t.row.id, "subtasksOpen"))[0].newValue).toBe("1");
  });

  it("refuses a note over 1,000 characters and saves nothing", async () => {
    const w = await world();
    const t = await task(w);
    await reportDone(w, t, w.owner);
    const version = (await stored(t.row.id)).version;
    const long = "x".repeat(1001);
    expect(await confirmReport(w.admin, t.key, version, long, {}, db)).toMatchObject({
      status: "invalid",
      error: "Use 1,000 characters or fewer. This note is 1,001.",
    });
    expect(await dismissReport(w.admin, t.key, long, db)).toMatchObject({ status: "invalid" });
    expect((await stored(t.row.id)).reportedDoneAt).not.toBeNull();
    expect(await confirmReport(w.admin, t.key, version, "x".repeat(1000), {}, db)).toMatchObject({
      status: "ok",
    });
  });
});

describe("S86: Confirm under review and waiting for the client", () => {
  it("approves the review when the confirmer could decide it", async () => {
    const w = await world();
    const t = await task(w, { status: "Under review" });
    await reportDone(w, t, w.owner);
    const version = (await stored(t.row.id)).version;
    const view = await getReportView(w.manager, t.key, db);
    expect(view?.ability).toMatchObject({ kind: "buttons", label: "Confirm and approve", off: null });
    expect(await confirmReport(w.manager, t.key, version, null, {}, db)).toMatchObject({ status: "ok" });
    expect((await stored(t.row.id)).statusId).toBe(completed(w));
    const log = (await entries(t.row.id)).map((entry) => [entry.field, entry.newValue]);
    expect(log).toEqual(expect.arrayContaining([["review", "approved"], ["status", "Completed"]]));
  });

  it("is off for the Manager who owns the task, who may still dismiss", async () => {
    const w = await world();
    const t = await task(w, { owner: w.manager, status: "Under review" });
    await reportDone(w, t, w.admin);
    const version = (await stored(t.row.id)).version;
    const view = await getReportView(w.manager, t.key, db);
    expect(view?.ability).toMatchObject({
      kind: "buttons",
      off: "Confirm is off: you cannot approve your own task.",
    });
    // The server refuses, whatever the page showed.
    expect(await confirmReport(w.manager, t.key, version, null, {}, db)).toEqual({
      status: "blocked",
      reason: "own-review",
    });
    expect((await stored(t.row.id)).statusId).toBe(w.status("Under review").id);
    expect(await dismissReport(w.manager, t.key, null, db)).toMatchObject({ status: "ok" });
    expect((await stored(t.row.id)).reportedDoneAt).toBeNull();
  });

  it("is off while the task waits for the client's decision; Dismiss still works", async () => {
    const w = await world();
    const t = await task(w, { status: "Waiting for client" });
    await reportDone(w, t, w.owner);
    const version = (await stored(t.row.id)).version;
    expect((await getReportView(w.admin, t.key, db))?.ability).toMatchObject({
      off: "Confirm is off: this task is waiting for the client's decision.",
    });
    expect(await confirmReport(w.admin, t.key, version, null, {}, db)).toEqual({
      status: "blocked",
      reason: "client",
    });
    expect((await stored(t.row.id)).statusId).toBe(w.status("Waiting for client").id);
    expect(await dismissReport(w.admin, t.key, null, db)).toMatchObject({ status: "ok" });
  });
});

describe("S86: Dismiss", () => {
  it("clears the flag, leaves the task as it was, keeps the note in History and the reporter's notification, and a later Done raises it again", async () => {
    const w = await world();
    const t = await task(w);
    await reportDone(w, t, w.owner);
    const before = await stored(t.row.id);
    const result = await dismissReport(w.manager, t.key, "The footer still shows 2026", db);
    expect(result).toMatchObject({ status: "ok", result: "dismissed", name: "In progress" });
    const after = await stored(t.row.id);
    expect(after).toMatchObject({
      statusId: before.statusId,
      ownerId: before.ownerId,
      dueDate: before.dueDate,
      version: before.version,
      reportedDoneAt: null,
      reportedDoneById: null,
    });
    const decision = (await entries(t.row.id, "reportDecision"))[0];
    expect(decision).toMatchObject({
      actorId: w.manager.membershipId,
      newValue: "dismissed:The footer still shows 2026",
    });
    // The note is not a comment.
    expect(await comments(t.row.id)).toHaveLength(0);
    // The reporter sees the outcome with the note, once, until they close it.
    const outcome = await getReportOutcome(w.owner, t.key, db);
    expect(outcome).toMatchObject({ result: "dismissed", note: "The footer still shows 2026" });
    const panel = await getPanel(w.owner, NOW, db);
    expect(panel?.items[0].detail).toMatchObject({
      kind: "reportDismissed",
      key: t.key,
      quote: "The footer still shows 2026",
    });
    // A new emailed Done raises the flag and tells the confirmers again.
    await reportDone(w, t, w.owner);
    expect((await stored(t.row.id)).reportedDoneAt).not.toBeNull();
    expect(await told(t.row.id, "REPORT_ARRIVED")).toHaveLength(6);
  });

  it("when someone else decided it first, says so", async () => {
    const w = await world();
    const t = await task(w);
    await reportDone(w, t, w.owner);
    await confirmReport(w.admin2, t.key, (await stored(t.row.id)).version, null, {}, db);
    const result = await dismissReport(w.admin, t.key, null, db);
    expect(result).toMatchObject({ status: "decided", result: "confirmed", statusName: "Completed" });
  });
});

describe("S86: completing the task any other way", () => {
  it("clears the flag and writes Report cleared (status control)", async () => {
    const w = await world();
    const t = await task(w);
    await reportDone(w, t, w.owner);
    const version = (await stored(t.row.id)).version;
    expect(await setStatus(w.admin, t.key, completed(w), version, db)).toMatchObject({ status: "ok" });
    const after = await stored(t.row.id);
    expect(after.reportedDoneAt).toBeNull();
    const cleared = (await entries(t.row.id, "reportDecision"))[0];
    expect(cleared).toMatchObject({ newValue: "cleared", actorId: w.admin.membershipId });
    // Nobody is told as if it had been decided.
    expect(await told(t.row.id, "REPORT_DECIDED")).toHaveLength(0);
    // The one who was late is told it is gone, not that they changed something.
    expect(await confirmReport(w.manager, t.key, version + 1, null, {}, db)).toMatchObject({
      status: "decided",
      result: "cleared",
      by: expect.any(String),
    });
  });

  it("clears it when the task is approved from review", async () => {
    const w = await world();
    const t = await task(w, { status: "Under review" });
    await reportDone(w, t, w.owner);
    const version = (await stored(t.row.id)).version;
    expect(await decideReview(w.admin, t.key, version, "approve", null, db)).toMatchObject({ status: "ok" });
    expect((await stored(t.row.id)).reportedDoneAt).toBeNull();
    expect((await entries(t.row.id, "reportDecision"))[0].newValue).toBe("cleared");
  });

  it("clears it when the edit form completes the task", async () => {
    const w = await world();
    const t = await task(w);
    await reportDone(w, t, w.owner);
    const version = (await stored(t.row.id)).version;
    const view = await getTask(w.admin, t.key, db);
    expect(view?.reportedDone).not.toBeNull();
    expect(
      await updateTask(w.admin, t.key, version, { statusId: completed(w) }, db),
    ).toMatchObject({ status: "ok" });
    expect((await stored(t.row.id)).reportedDoneAt).toBeNull();
    expect((await entries(t.row.id, "reportDecision"))[0].newValue).toBe("cleared");
  });

  it("clears it when its status is removed and the tasks move to a Done status (S131)", async () => {
    const w = await world();
    const reported = await task(w);
    const quiet = await task(w);
    const messageId = await reportDone(w, reported, w.owner);
    const settings = (await getStatusSettings(w.admin, db))!;
    expect(
      await removeStatus(w.admin, settings.revision, w.status("In progress").id, completed(w), db),
    ).toMatchObject({ status: "ok", moved: 2 });
    const after = await stored(reported.row.id);
    expect(after).toMatchObject({
      statusId: completed(w),
      reportedDoneAt: null,
      reportedDoneById: null,
    });
    const cleared = await entries(reported.row.id, "reportDecision");
    expect(cleared).toHaveLength(1);
    // The entry is the Admin's and points at the report, so "View reply" works.
    expect(cleared[0]).toMatchObject({
      newValue: "cleared",
      actorId: w.admin.membershipId,
      sourceMessageId: messageId,
    });
    expect(await told(reported.row.id, "REPORT_DECIDED")).toHaveLength(0);
    // It no longer waits for anyone, and a task nobody reported gets no entry.
    expect((await getWorkSection(w.manager, "confirm", NOW, db))!.total).toBe(0);
    expect(await entries(quiet.row.id, "reportDecision")).toHaveLength(0);
  });

  it("keeps it when its status is removed and the tasks move to a status that is not Done (S131)", async () => {
    const w = await world();
    const t = await task(w);
    await reportDone(w, t, w.owner);
    const settings = (await getStatusSettings(w.admin, db))!;
    expect(
      await removeStatus(
        w.admin,
        settings.revision,
        w.status("In progress").id,
        w.status("Under review").id,
        db,
      ),
    ).toMatchObject({ status: "ok", moved: 1 });
    expect((await stored(t.row.id)).reportedDoneAt).not.toBeNull();
    expect(await entries(t.row.id, "reportDecision")).toHaveLength(0);
  });

  it("a status change that is not a completion leaves the flag alone", async () => {
    const w = await world();
    const t = await task(w);
    await reportDone(w, t, w.owner);
    const version = (await stored(t.row.id)).version;
    await setStatus(w.admin, t.key, w.status("Not started").id, version, db);
    expect((await stored(t.row.id)).reportedDoneAt).not.toBeNull();
    expect(await entries(t.row.id, "reportDecision")).toHaveLength(0);
  });
});

describe("S86: what each person sees", () => {
  it("names who can confirm for the reporter and a Member, and nobody when nobody can", async () => {
    const w = await world();
    const t = await task(w);
    await reportDone(w, t, w.owner);
    const forOwner = await getReportView(w.owner, t.key, db);
    expect(forOwner?.ability).toEqual({ kind: "none" });
    expect(forOwner?.who).toMatch(/\(Manager\)/);
    expect(forOwner?.who).toMatch(/\(Admin\)/);
    expect(forOwner?.who).not.toMatch(/deactivated/);
    expect(forOwner?.nobody).toBe(false);
    // A deactivated Admin and the reporter are never named.
    const solo = await world();
    const alone = await task(solo, { client: "b", owner: solo.managerB });
    await reportDone(solo, alone, solo.managerB);
    const view = await getReportView(solo.managerB, alone.key, db);
    expect(view?.nobody).toBe(false); // Admins exist
    await db.membership.updateMany({
      where: { workspaceId: solo.id, role: "ADMIN" },
      data: { deactivatedAt: NOW },
    });
    // With every Admin gone and the only Manager the reporter, nobody can confirm.
    expect((await getReportView(solo.managerB, alone.key, db))?.nobody).toBe(true);
  });

  it("names the reply only for who may read it, and no longer once its text is removed (S131)", async () => {
    const w = await world();
    const t = await task(w);
    const messageId = await reportDone(w, t, w.owner);
    expect((await getReportView(w.admin, t.key, db))?.messageId).toBe(messageId);
    expect((await getReportView(w.owner, t.key, db))?.messageId).toBe(messageId);
    // A colleague who follows the task sees the report, not the message.
    await db.taskWatcher.create({
      data: { workspaceId: w.id, taskId: t.row.id, membershipId: w.other.membershipId },
    });
    expect(await getReportView(w.other, t.key, db)).toMatchObject({ messageId: null });
    await db.inboundMessage.update({ where: { id: messageId }, data: { body: null } });
    expect((await getReportView(w.admin, t.key, db))?.messageId).toBeNull();
  });

  it("a Client sees nothing: no flag, no history of it, no buttons, no notice, and cannot decide", async () => {
    const w = await world();
    const t = await task(w);
    await reportDone(w, t, w.owner);
    const version = (await stored(t.row.id)).version;
    expect(await getReportView(w.client, t.key, db)).toBeNull();
    expect(await getReportOutcome(w.client, t.key, db)).toBeNull();
    expect(await getReportState(w.client, t.key, db)).toEqual({ status: "denied" });
    expect(await getHistory(w.client, t.key, undefined, db)).toBeNull();
    expect(await getPanel(w.client, NOW, db)).toBeNull();
    expect(await confirmReport(w.client, t.key, version, null, {}, db)).toEqual({ status: "denied" });
    expect(await dismissReport(w.client, t.key, null, db)).toEqual({ status: "denied" });
    const kept = await stored(t.row.id);
    expect(kept.reportedDoneAt).not.toBeNull();
    // And no notification of either kind was ever stored for a client user.
    const rows = await db.notification.findMany({ where: { recipientId: w.client.membershipId } });
    expect(rows).toHaveLength(0);
  });

  it("History words the decision with the reporter, the confirmer, the Email mark, the reply link and the note", async () => {
    const w = await world();
    const t = await task(w);
    const reportMessage = await reportDone(w, t, w.owner);
    await confirmReport(w.admin, t.key, (await stored(t.row.id)).version, "Looks right", {}, db);
    const page = await getHistory(w.admin, t.key, undefined, db);
    const entry = page!.entries.find((one) => one.email?.messageId === reportMessage && one.what.some(
      (word) => typeof word === "string" && word.includes("confirmed report from"),
    ));
    expect(entry).toBeDefined();
    expect(entry!.actor).toContain("ADMIN");
    expect(entry!.what).toContainEqual({ strong: expect.stringContaining("MEMBER") });
    expect(entry!.email).toMatchObject({ reply: "view", quote: { text: "Looks right" } });
    expect(entry!.email!.note).toContain("confirmed");
    // A Member who may not read replies gets no link.
    const forOwner = await getHistory(w.owner, t.key, undefined, db);
    const same = forOwner!.entries.find((one) => one.email?.messageId === reportMessage && one.email.reply !== undefined && one.what.some(
      (word) => typeof word === "string" && word.includes("confirmed report from"),
    ));
    // The owner may read replies of their own task.
    expect(same?.email?.reply).toBe("view");
  });

  it("the reporter's notice is closable by marking the notification read", async () => {
    const w = await world();
    const t = await task(w);
    await reportDone(w, t, w.owner);
    await confirmReport(w.admin, t.key, (await stored(t.row.id)).version, "Done and dusted", {}, db);
    const outcome = await getReportOutcome(w.owner, t.key, db);
    expect(outcome).toMatchObject({ result: "confirmed", note: "Done and dusted", statusName: "Completed" });
    await db.notification.updateMany({
      where: { id: outcome!.id },
      data: { readAt: NOW },
    });
    expect(await getReportOutcome(w.owner, t.key, db)).toBeNull();
    // The confirmers are not shown the reporter's notice.
    expect(await getReportOutcome(w.admin, t.key, db)).toBeNull();
  });

  it("the arrival notification reads as 'reported done' with the reporter's name", async () => {
    const w = await world();
    const t = await task(w);
    await reportDone(w, t, w.owner);
    const panel = await getPanel(w.admin, NOW, db);
    expect(panel?.items[0].detail).toMatchObject({ kind: "reportArrived", key: t.key });
  });
});
