// E09 S76: running an import against a real database: the tasks it makes (source
// import, no notifications, numbers in step), chunks of 200 rows under the
// workspace lock, a re-run that makes nothing twice, a crash that loses nothing,
// a Manager's client limit checked again at run time, a role lowered mid-run,
// a double start, the error report and two workspaces apart. Every assertion is
// on this test's own workspace.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { IMPORT_CHUNK_SIZE, IMPORT_RUN_JOB, importRunJobKey } from "../../src/lib/import-run";
import { NOTIFY_TICK_JOB, tickKey } from "../../src/lib/notification";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { enqueueJob, runDueJobs, type JobHandlers } from "../../src/server/jobs";
import type { WorkActor } from "../../src/server/work/actor";
import { saveImportMapping } from "../../src/server/work/import-mapping";
import {
  buildImportReport,
  createImportRunHandler,
  importRunHandler,
  openImportRun,
  readImportProgress,
  resumeImport,
  startImport,
} from "../../src/server/work/import-run";
import { uploadImportFile } from "../../src/server/work/imports";
import { companyFor } from "../support/client-user";
import { seedTwoWorkspaces } from "../support/isolation";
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

async function person(workspaceId: string, role: WorkActor["role"], name: string) {
  const user = await db.user.create({ data: { email: `${hex()}@example.test`, name } });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId: await companyFor(db, workspaceId, role) },
  });
  return { workspaceId, membershipId: id, role } as WorkActor;
}

async function world() {
  const { a, b } = await seedTwoWorkspaces(db);
  const admin: WorkActor = { workspaceId: a.workspaceId, membershipId: a.membershipId, role: "ADMIN" };
  const data = forWorkspace(admin, db);
  const id = hex();
  const north = await data.clients.create(`Northwind ${id}`);
  const blue = await data.clients.create(`Bluebird ${id}`);
  const lumen = await data.clients.create(`Lumen ${id}`);
  const email = await data.projects.create(north.id, `Email ${id}`);
  const neha = await person(a.workspaceId, "MEMBER", `Neha ${id}`);
  const manager = await person(a.workspaceId, "MANAGER", `Karan ${id}`);
  await data.clients.addManagers(north.id, [manager.membershipId]);
  await data.clients.addManagers(blue.id, [manager.membershipId]);
  const other: WorkActor = { workspaceId: b.workspaceId, membershipId: b.membershipId, role: "ADMIN" };
  return {
    id,
    workspaceId: a.workspaceId,
    admin,
    other,
    manager,
    neha,
    member: await person(a.workspaceId, "MEMBER", `M ${id}`),
    guest: await person(a.workspaceId, "GUEST", `G ${id}`),
    client: await person(a.workspaceId, "CLIENT", `C ${id}`),
    north,
    blue,
    lumen,
    email,
  };
}
type World = Awaited<ReturnType<typeof world>>;

async function* once(bytes: Buffer) {
  yield bytes;
}

const HEAD = "Task,Client,Project,Assignee,Status,Due date,Priority,Tags";
const MAPPING = ["title", "client", "project", "owner", "status", "dueDate", "priority", "tags"];

/** Uploads and maps (as `actor`), leaving the batch MAPPED; its id. */
async function mapped(actor: WorkActor, lines: string[], name = `f-${hex()}.csv`, mapping = MAPPING) {
  const body = Buffer.from(lines.join("\r\n") + "\r\n", "utf8");
  const uploaded = await uploadImportFile(actor, { name, size: body.length, content: once(body) }, db);
  if (uploaded.status !== "ok") throw new Error(JSON.stringify(uploaded));
  const batch = uploaded.summary.batchId;
  const saved = await saveImportMapping(actor, batch, { mapping, dateOrder: null, fixes: [] }, db);
  if (saved.status !== "ok") throw new Error(JSON.stringify(saved));
  return batch;
}

const handlers: JobHandlers = { [IMPORT_RUN_JOB]: importRunHandler };

/** Runs the jobs of one batch's runs, `limit` at most. */
const runJobs = (batch: string, options: { limit?: number; now?: Date; handlers?: JobHandlers } = {}) =>
  runDueJobs({
    now: options.now ?? new Date(),
    handlers: options.handlers ?? handlers,
    db,
    dedupePrefix: `${IMPORT_RUN_JOB}:${batch}:`,
    limit: options.limit ?? 100,
  });

const GOOD = (w: World, n: number) => [
  HEAD,
  ...Array.from({ length: n }, (_, i) => `Task ${i + 1} ${w.id},${w.north.name},${w.email.name},Neha ${w.id},In progress,2027-01-${String((i % 28) + 1).padStart(2, "0")},High,"a-${w.id}, b"`),
];

const rowsOf = (batch: string) =>
  db.importRow.findMany({ where: { batchId: batch }, orderBy: { rowNumber: "asc" } });
const batchOf = (batch: string) => db.importBatch.findUniqueOrThrow({ where: { id: batch } });
const taskCount = (workspaceId: string) => db.task.count({ where: { workspaceId } });
const notifications = (workspaceId: string) => db.notification.count({ where: { workspaceId } });

function runOf(read: Awaited<ReturnType<typeof openImportRun>>) {
  if (read.status !== "ok") throw new Error(`expected ok: ${read.status}`);
  return read.run;
}

describe("confirming and running", () => {
  it("shows the counts, then makes the tasks with source import and no notifications", async () => {
    const w = await world();
    // A neha with a person to assign to would normally tell her: it must not.
    const batch = await mapped(w.admin, [
      ...GOOD(w, 3),
      `Bad client ${w.id},Nowhere ${w.id},,,,,,`,
      `,${w.north.name},,,,,,`,
    ]);
    const before = { tasks: await taskCount(w.workspaceId), notes: await notifications(w.workspaceId) };

    const confirm = runOf(await openImportRun(w.admin, batch, db));
    expect(confirm.phase).toBe("confirm");
    expect(confirm.counts).toMatchObject({ rows: 5, pending: 3, skipped: 2, already: 0 });
    expect(confirm.willCreate).toBe(3);
    expect(confirm.repeat).toBeNull();
    expect(await taskCount(w.workspaceId)).toBe(before.tasks);

    expect(await startImport(w.admin, batch, db)).toEqual({ status: "ok", started: true });
    expect((await batchOf(batch)).status).toBe("RUNNING");
    expect(runOf(await openImportRun(w.admin, batch, db)).phase).toBe("running");
    const summary = await runJobs(batch);
    expect(summary).toMatchObject({ claimed: 1, done: 1, failed: 0, errors: [] });

    const after = runOf(await openImportRun(w.admin, batch, db));
    expect(after.phase).toBe("done");
    expect(after.counts).toMatchObject({ rows: 5, created: 3, skipped: 2, pending: 0 });
    expect(after.finishedAt).not.toBeNull();
    expect(after.skipped.map((s) => s.reason)).toEqual([
      expect.stringMatching(/^Unknown client "Nowhere /),
      "Missing title. Every task needs one.",
    ]);
    expect(await taskCount(w.workspaceId)).toBe(before.tasks + 3);
    // Not one notification, though the owner is not the importer.
    expect(await notifications(w.workspaceId)).toBe(before.notes);

    const rows = await rowsOf(batch);
    const created = rows.filter((r) => r.status === "CREATED");
    expect(created.map((r) => r.rowNumber)).toEqual([1, 2, 3]);
    const tasks = await db.task.findMany({
      where: { id: { in: created.map((r) => r.taskId!) } },
      include: { tags: { select: { tag: { select: { name: true } } } }, status: true },
      orderBy: { number: "asc" },
    });
    expect(tasks).toHaveLength(3);
    expect(tasks[0]).toMatchObject({
      title: `Task 1 ${w.id}`,
      clientId: w.north.id,
      projectId: w.email.id,
      ownerId: w.neha.membershipId,
      assignedById: w.admin.membershipId,
      priority: "HIGH",
      visibility: "INTERNAL",
      workspaceId: w.workspaceId,
    });
    expect(tasks[0].status.name).toBe("In progress");
    expect(tasks[0].dueDate?.toISOString().slice(0, 10)).toBe("2027-01-01");
    expect(tasks[0].tags.map((t) => t.tag.name).sort()).toEqual([`a-${w.id}`, "b"]);

    // The history says import, for the creation and the tags.
    const entries = await db.activityEntry.findMany({
      where: { workspaceId: w.workspaceId, entityId: tasks[0].id },
    });
    expect(entries.length).toBeGreaterThan(3);
    expect(new Set(entries.map((e) => e.source))).toEqual(new Set(["IMPORT"]));
    expect(entries.some((e) => e.field === "tag" && e.newValue === "b")).toBe(true);
    expect(entries.every((e) => e.actorId === w.admin.membershipId)).toBe(true);
  });

  it("numbers the tasks in step with the workspace counter, with no gaps or repeats", async () => {
    const w = await world();
    const batch = await mapped(w.admin, GOOD(w, 450));
    await startImport(w.admin, batch, db);
    await runJobs(batch);
    const numbers = (
      await db.task.findMany({
        where: { workspaceId: w.workspaceId, id: { in: (await rowsOf(batch)).map((r) => r.taskId!) } },
        select: { number: true },
        orderBy: { number: "asc" },
      })
    ).map((t) => t.number);
    expect(numbers).toHaveLength(450);
    expect(new Set(numbers).size).toBe(450);
    expect(numbers[449] - numbers[0]).toBe(449);
    const { lastTaskNumber } = await db.workspace.findUniqueOrThrow({ where: { id: w.workspaceId } });
    expect(lastTaskNumber).toBe(numbers[449]);
    // A task made afterwards carries on from the import's last number.
    const made = await forWorkspace(w.admin, db).transaction(async (tx) => {
      await tx.tasks.holdNumbering();
      return tx.tasks.nextNumber();
    });
    expect(made).toBe(numbers[449] + 1);
  });

  it("works in chunks of 200 rows: one job each, the next made by the one before", async () => {
    const w = await world();
    const batch = await mapped(w.admin, GOOD(w, 450));
    await startImport(w.admin, batch, db);
    const run = (await batchOf(batch)).runNo;
    expect(run).toBe(1);

    expect(await runJobs(batch, { limit: 1 })).toMatchObject({ claimed: 1, done: 1 });
    expect((await rowsOf(batch)).filter((r) => r.status === "CREATED")).toHaveLength(IMPORT_CHUNK_SIZE);
    expect((await batchOf(batch)).status).toBe("RUNNING");
    // The next chunk is its own job.
    const next = await db.scheduledJob.findUnique({ where: { dedupeKey: importRunJobKey(batch, 1, 1) } });
    expect(next?.status).toBe("PENDING");

    await runJobs(batch, { limit: 1 });
    expect((await rowsOf(batch)).filter((r) => r.status === "CREATED")).toHaveLength(400);
    expect((await batchOf(batch)).status).toBe("RUNNING");

    // The last, short chunk ends the run in its own transaction.
    await runJobs(batch, { limit: 1 });
    expect((await rowsOf(batch)).filter((r) => r.status === "CREATED")).toHaveLength(450);
    expect((await batchOf(batch)).status).toBe("DONE");
    expect(await db.scheduledJob.count({ where: { dedupeKey: { startsWith: `${IMPORT_RUN_JOB}:${batch}:` } } })).toBe(3);
  });

  it("lets the notification tick go first: a due tick is claimed before the next chunk", async () => {
    const w = await world();
    const batch = await mapped(w.admin, GOOD(w, 450));
    await startImport(w.admin, batch, db);
    const now = new Date(Date.now() + 1000);
    const dueEarlier = new Date(now.getTime() - 60_000);
    const tick = await enqueueJob(
      { kind: NOTIFY_TICK_JOB, dedupeKey: tickKey(w.workspaceId, dueEarlier), runAt: dueEarlier, workspaceId: w.workspaceId },
      db,
    );
    const order: string[] = [];
    // This test's database holds only these jobs (every file has its own).
    await runDueJobs({
      now,
      db,
      limit: 2,
      handlers: {
        [NOTIFY_TICK_JOB]: async () => {
          order.push("tick");
        },
        [IMPORT_RUN_JOB]: async (job, context) => {
          order.push("chunk");
          await importRunHandler(job, context);
        },
      },
    });
    // The tick, due earlier, is claimed first; the chunk after it is one chunk, not the run.
    expect(order).toEqual(["tick", "chunk"]);
    expect((await db.scheduledJob.findUniqueOrThrow({ where: { id: tick.job.id } })).status).toBe("DONE");
    expect((await rowsOf(batch)).filter((r) => r.status === "CREATED")).toHaveLength(IMPORT_CHUNK_SIZE);
    expect((await batchOf(batch)).status).toBe("RUNNING");
    await runJobs(batch);
  });
});

describe("a re-run and a crash lose and duplicate nothing", () => {
  it("makes the same tasks once when the same file is run again: its rows are ALREADY imported", async () => {
    const w = await world();
    const name = `same-${hex()}.csv`;
    const lines = [...GOOD(w, 4), `Bad ${w.id},Nowhere ${w.id},,,,,,`];
    const first = await mapped(w.admin, lines, name);
    await startImport(w.admin, first, db);
    await runJobs(first);
    expect(await taskCount(w.workspaceId)).toBe(4);

    const second = await mapped(w.admin, lines, name);
    const confirm = runOf(await openImportRun(w.admin, second, db));
    expect(confirm.phase).toBe("confirm");
    expect(confirm.counts).toMatchObject({ rows: 5, already: 4, skipped: 1 });
    expect(confirm.willCreate).toBe(0);
    expect(confirm.repeat).toMatchObject({ created: 4 });
    expect(confirm.repeat?.by).toBeTruthy();

    await startImport(w.admin, second, db);
    await runJobs(second);
    expect(await taskCount(w.workspaceId)).toBe(4);
    const rows = await rowsOf(second);
    const firstRows = await rowsOf(first);
    expect(rows.filter((r) => r.status === "ALREADY").map((r) => r.taskId)).toEqual(
      firstRows.filter((r) => r.status === "CREATED").map((r) => r.taskId),
    );
    const done = runOf(await openImportRun(w.admin, second, db));
    expect(done.counts).toMatchObject({ created: 0, already: 4, skipped: 1, pending: 0 });
  });

  it("rolls a crashed chunk back whole, and the retry makes each row once", async () => {
    const w = await world();
    const batch = await mapped(w.admin, GOOD(w, 30));
    await startImport(w.admin, batch, db);
    const crashing = createImportRunHandler({
      afterTasks: () => {
        throw new Error("The server went away.");
      },
    });
    const first = await runJobs(batch, { handlers: { [IMPORT_RUN_JOB]: crashing }, limit: 1 });
    expect(first).toMatchObject({ claimed: 1, retried: 1, done: 0 });
    // Nothing of the chunk was kept: no task, no numbers used, rows still pending.
    expect(await taskCount(w.workspaceId)).toBe(0);
    expect((await rowsOf(batch)).every((r) => r.status === "PENDING" && r.taskId === null)).toBe(true);
    expect((await db.workspace.findUniqueOrThrow({ where: { id: w.workspaceId } })).lastTaskNumber).toBe(0);
    expect((await batchOf(batch)).status).toBe("RUNNING");

    // The retry is due after the back-off.
    const later = new Date(Date.now() + 3 * 60_000);
    const retry = await runJobs(batch, { now: later });
    expect(retry).toMatchObject({ claimed: 1, done: 1 });
    expect(await taskCount(w.workspaceId)).toBe(30);
    expect((await batchOf(batch)).status).toBe("DONE");
    expect(new Set((await rowsOf(batch)).map((r) => r.taskId)).size).toBe(30);
  });

  it("resumes a run whose jobs gave up: the page says interrupted, resume carries on without repeats", async () => {
    const w = await world();
    const batch = await mapped(w.admin, GOOD(w, 450));
    await startImport(w.admin, batch, db);
    await runJobs(batch, { limit: 1 });
    // Kill the chain: the job for the next chunk is gone (a crash before it was made).
    await db.scheduledJob.deleteMany({ where: { dedupeKey: importRunJobKey(batch, 1, 1) } });
    const stopped = runOf(await openImportRun(w.admin, batch, db));
    expect(stopped.phase).toBe("interrupted");
    expect(stopped.counts).toMatchObject({ created: 200, pending: 250 });
    expect(stopped.skipped).toEqual([]);

    expect(await resumeImport(w.admin, batch, db)).toEqual({ status: "ok" });
    expect((await batchOf(batch)).runNo).toBe(2);
    // A second resume while it goes is not a second run.
    expect(await resumeImport(w.admin, batch, db)).toEqual({ status: "not-stopped" });
    expect(runOf(await openImportRun(w.admin, batch, db)).phase).toBe("running");
    await runJobs(batch);
    expect(await taskCount(w.workspaceId)).toBe(450);
    expect(new Set((await rowsOf(batch)).map((r) => r.taskId)).size).toBe(450);
    expect(runOf(await openImportRun(w.admin, batch, db)).phase).toBe("done");
  });

  it("treats a job that used all its attempts as dead, so the page offers Resume", async () => {
    const w = await world();
    const batch = await mapped(w.admin, GOOD(w, 5));
    await startImport(w.admin, batch, db);
    await db.scheduledJob.updateMany({
      where: { dedupeKey: importRunJobKey(batch, 1, 0) },
      data: { status: "FAILED", attempts: 5, lastError: "boom" },
    });
    expect(runOf(await openImportRun(w.admin, batch, db)).phase).toBe("interrupted");
    const progress = await readImportProgress(w.admin, batch, db);
    expect(progress).toMatchObject({ status: "ok", phase: "interrupted" });
    expect(await resumeImport(w.admin, batch, db)).toEqual({ status: "ok" });
    await runJobs(batch);
    expect(await taskCount(w.workspaceId)).toBe(5);
  });

  it("records a row the database refuses as FAILED and finishes the rest", async () => {
    const w = await world();
    const batch = await mapped(w.admin, GOOD(w, 4));
    await startImport(w.admin, batch, db);
    let first = true;
    const flaky = createImportRunHandler({
      afterTasks: async (made) => {
        // The first whole chunk breaks on a row's own data; one row at a time, row 2 is the culprit.
        if (first && made > 1) {
          first = false;
          throw Object.assign(new Error("A row broke."), { code: "P2003" });
        }
        const next = await db.importRow.findFirst({ where: { batchId: batch, status: "PENDING" }, orderBy: { rowNumber: "asc" } });
        if (next?.rowNumber === 2) throw Object.assign(new Error("Row 2 broke."), { code: "P2003" });
      },
    });
    const summary = await runJobs(batch, { handlers: { [IMPORT_RUN_JOB]: flaky } });
    expect(summary).toMatchObject({ failed: 0 });
    const rows = await rowsOf(batch);
    expect(rows.map((r) => r.status)).toEqual(["CREATED", "FAILED", "CREATED", "CREATED"]);
    expect(rows[1].reason).toMatch(/could not be saved/);
    expect(await taskCount(w.workspaceId)).toBe(3);
    const done = runOf(await openImportRun(w.admin, batch, db));
    expect(done.phase).toBe("done");
    expect(done.counts).toMatchObject({ created: 3, failed: 1 });
    expect(done.skipped.map((s) => s.rowNumber)).toEqual([2]);
  });
});

describe("a double start and a busy workspace", () => {
  it("makes one run and one job when two tabs start it at once", async () => {
    const w = await world();
    const batch = await mapped(w.admin, GOOD(w, 5));
    const answers = await Promise.all([startImport(w.admin, batch, db), startImport(w.admin, batch, db), startImport(w.admin, batch, db)]);
    expect(answers.every((a) => a.status === "ok")).toBe(true);
    expect(answers.filter((a) => a.status === "ok" && a.started)).toHaveLength(1);
    expect(await db.scheduledJob.count({ where: { dedupeKey: { startsWith: `${IMPORT_RUN_JOB}:${batch}:` } } })).toBe(1);
    expect((await batchOf(batch)).runNo).toBe(1);
    await runJobs(batch);
    expect(await taskCount(w.workspaceId)).toBe(5);
    // A start after it ran is not a second run either.
    expect(await startImport(w.admin, batch, db)).toEqual({ status: "ok", started: false });
    await runJobs(batch);
    expect(await taskCount(w.workspaceId)).toBe(5);
  });

  it("does not start a second import in a workspace while one is running, until it has finished", async () => {
    const w = await world();
    const one = await mapped(w.admin, GOOD(w, 5));
    const two = await mapped(w.admin, GOOD(w, 6));
    await startImport(w.admin, one, db);
    expect(await startImport(w.admin, two, db)).toEqual({ status: "busy" });
    expect((await batchOf(two)).status).toBe("MAPPED");
    await runJobs(one);
    expect(await startImport(w.admin, two, db)).toEqual({ status: "ok", started: true });
    await runJobs(two);
    expect(await taskCount(w.workspaceId)).toBe(11);
  });

  it("does not start a file that was never mapped", async () => {
    const w = await world();
    const body = Buffer.from(`${HEAD}\r\nx,,,,,,,\r\n`);
    const uploaded = await uploadImportFile(w.admin, { name: "u.csv", size: body.length, content: once(body) }, db);
    if (uploaded.status !== "ok") throw new Error("upload");
    expect(await startImport(w.admin, uploaded.summary.batchId, db)).toEqual({ status: "not-mapped" });
    expect(await openImportRun(w.admin, uploaded.summary.batchId, db)).toMatchObject({ status: "not-mapped" });
  });
});

describe("rights are checked at run time", () => {
  it("rejects a Manager's rows for clients that are not theirs, even if they were when previewed", async () => {
    const w = await world();
    const batch = await mapped(w.manager, [
      HEAD,
      `Mine ${w.id},${w.north.name},,,,,,`,
      `Also mine ${w.id},${w.blue.name},,,,,,`,
      `Theirs ${w.id},${w.lumen.name},,,,,,`,
    ]);
    // The preview already refused Lumen; now Bluebird is taken away before the run.
    await db.clientManager.deleteMany({ where: { workspaceId: w.workspaceId, clientId: w.blue.id, membershipId: w.manager.membershipId } });
    expect(await startImport(w.manager, batch, db)).toEqual({ status: "ok", started: true });
    await runJobs(batch);
    const rows = await rowsOf(batch);
    expect(rows.map((r) => r.status)).toEqual(["CREATED", "SKIPPED", "SKIPPED"]);
    expect(rows[1].reason).toMatch(/Not assigned to you/);
    expect(rows[2].reason).toMatch(/Not assigned to you/);
    const made = await db.task.findMany({ where: { workspaceId: w.workspaceId } });
    expect(made.map((t) => t.clientId)).toEqual([w.north.id]);
    expect(made[0].assignedById).toBe(w.manager.membershipId);
    const run = runOf(await openImportRun(w.manager, batch, db));
    expect(run.limitedTo).toEqual([w.north.name]);
    expect(run.skipped.map((s) => s.client)).toEqual([w.blue.name, w.lumen.name]);
  });

  it("refuses a Manager's row with no client, and an owner who is not theirs", async () => {
    const w = await world();
    const batch = await mapped(w.manager, [
      HEAD,
      `No client ${w.id},,,,,,,`,
      `Owner ${w.id},${w.north.name},,Neha ${w.id},,,,`,
    ]);
    await startImport(w.manager, batch, db);
    await runJobs(batch);
    const rows = await rowsOf(batch);
    expect(rows[0].status).toBe("SKIPPED");
    expect(rows[0].reason).toMatch(/client is required/i);
    // Neha is a Member: she may own tasks of any client the Manager files, so it is made.
    expect(rows[1].status).toBe("CREATED");
  });

  it("stops by itself when the person who started it is lowered mid-run, keeps what was made, and says so", async () => {
    const w = await world();
    const batch = await mapped(w.manager, [HEAD, ...Array.from({ length: 450 }, (_, i) => `T${i} ${w.id},${w.north.name},,,,,,`)]);
    await startImport(w.manager, batch, db);
    await runJobs(batch, { limit: 1 });
    expect((await rowsOf(batch)).filter((r) => r.status === "CREATED")).toHaveLength(200);
    await db.membership.update({ where: { id: w.manager.membershipId }, data: { role: "MEMBER" } });
    await runJobs(batch);
    const stopped = runOf(await openImportRun(w.admin, batch, db));
    expect(stopped.phase).toBe("stopped-role");
    expect(stopped.stoppedFor).toMatch(/^Karan /);
    expect(stopped.counts).toMatchObject({ created: 200, pending: 250 });
    expect(await taskCount(w.workspaceId)).toBe(200);
    expect(await db.scheduledJob.count({ where: { dedupeKey: { startsWith: `${IMPORT_RUN_JOB}:${batch}:` }, status: { in: ["PENDING", "RUNNING"] } } })).toBe(0);
    // The lowered person cannot read or resume it; an Admin can take it over.
    expect(await openImportRun({ ...w.manager, role: "MEMBER" }, batch, db)).toEqual({ status: "denied" });
    expect(await resumeImport({ ...w.manager, role: "MEMBER" }, batch, db)).toEqual({ status: "denied" });
    expect(await resumeImport(w.admin, batch, db)).toEqual({ status: "ok" });
    await runJobs(batch);
    expect(await taskCount(w.workspaceId)).toBe(450);
    expect((await batchOf(batch)).startedById).toBe(w.admin.membershipId);
    expect(runOf(await openImportRun(w.admin, batch, db)).phase).toBe("done");
  });

  it("stops when the person who started it is deactivated, without making anything more", async () => {
    const w = await world();
    const batch = await mapped(w.manager, [HEAD, ...Array.from({ length: 30 }, (_, i) => `T${i} ${w.id},${w.north.name},,,,,,`)]);
    await startImport(w.manager, batch, db);
    await db.membership.update({ where: { id: w.manager.membershipId }, data: { deactivatedAt: new Date() } });
    await runJobs(batch);
    expect(await taskCount(w.workspaceId)).toBe(0);
    const stopped = runOf(await openImportRun(w.admin, batch, db));
    expect(stopped.phase).toBe("stopped-deactivated");
    expect((await batchOf(batch)).stoppedReason).toBe("deactivated");
  });

  it("does not let a person who may not import start, resume, read or download anything", async () => {
    const w = await world();
    const batch = await mapped(w.admin, GOOD(w, 3));
    for (const who of [w.member, w.guest, w.client]) {
      expect(await startImport(who, batch, db)).toEqual({ status: "denied" });
      expect(await resumeImport(who, batch, db)).toEqual({ status: "denied" });
      expect(await openImportRun(who, batch, db)).toEqual({ status: "denied" });
      expect(await readImportProgress(who, batch, db)).toEqual({ status: "denied" });
      expect(await buildImportReport(who, batch, db)).toEqual({ status: "denied" });
    }
    expect((await batchOf(batch)).status).toBe("MAPPED");
    expect(await taskCount(w.workspaceId)).toBe(0);
  });

  it("refuses a start when the role was lowered between the page and the click", async () => {
    const w = await world();
    const batch = await mapped(w.manager, [HEAD, `A ${w.id},${w.north.name},,,,,,`]);
    await db.membership.update({ where: { id: w.manager.membershipId }, data: { role: "MEMBER" } });
    expect(await startImport(w.manager, batch, db)).toEqual({ status: "denied" });
    expect((await batchOf(batch)).status).toBe("MAPPED");
    expect(await db.scheduledJob.count({ where: { dedupeKey: { startsWith: `${IMPORT_RUN_JOB}:${batch}:` } } })).toBe(0);
  });
});

describe("the error report", () => {
  it("lists every skipped row with the cells as they were and the reason, formulas written as text", async () => {
    const w = await world();
    const batch = await mapped(w.admin, [
      "Task,Client,Project,Assignee,Status,Due date,Priority,Tags,Notes",
      `Fine ${w.id},${w.north.name},,,,,,,ok`,
      `"=HYPERLINK(""http://x"")",${w.north.name},,,,,,,"+1 and ""quoted"", comma"`,
      `Bad ${w.id},Nowhere ${w.id},,,,,,,@note`,
      `,${w.north.name},,,,,,,-2+3`,
    ], "q1 plan.csv", [...MAPPING, ""]);
    await startImport(w.admin, batch, db);
    await runJobs(batch);
    const report = await buildImportReport(w.admin, batch, db);
    if (report.status !== "ok") throw new Error("no report");
    expect(report.fileName).toBe("import-report-q1-plan.csv");
    expect(report.rows).toBe(2);
    expect(report.csv.startsWith("\uFEFFRow,Task,Client,Project,Assignee,Status,Due date,Priority,Tags,Notes,Reason\r\n")).toBe(true);
    const lines = report.csv.trimEnd().split("\r\n");
    expect(lines).toHaveLength(3);
    // The row that was not skipped is not in it; the formula cell is text.
    expect(lines[1].startsWith(`3,Bad ${w.id},Nowhere ${w.id},`)).toBe(true);
    expect(lines[1]).toContain(",'@note,");
    // The reason has quotes of its own, so it is written quoted.
    expect(lines[1]).toContain('"Unknown client ""Nowhere ');
    expect(lines[2]).toContain("Missing title");
    expect(lines[2]).toContain(",'-2+3,");
    // A skipped title that starts with = is written as text too.
    const evil = await mapped(w.admin, [HEAD, `=1+1,Nowhere ${w.id},,,,,,`, `ok ${w.id},${w.north.name},,,,,,`], "evil.csv");
    await startImport(w.admin, evil, db);
    await runJobs(evil);
    const evilReport = await buildImportReport(w.admin, evil, db);
    if (evilReport.status !== "ok") throw new Error("no report");
    expect(evilReport.csv).toContain("\r\n1,'=1+1,");
    expect(evilReport.csv).not.toMatch(/\r\n1,=1\+1/);
  });

  it("is there while the run goes (the report so far) and not for a file not yet confirmed", async () => {
    const w = await world();
    const batch = await mapped(w.admin, [...GOOD(w, 250), `Bad ${w.id},Nowhere ${w.id},,,,,,`]);
    expect(await buildImportReport(w.admin, batch, db)).toEqual({ status: "not-found" });
    await startImport(w.admin, batch, db);
    await runJobs(batch, { limit: 1 });
    const so = await buildImportReport(w.admin, batch, db);
    // The row refused when the mapping was saved is in it already.
    expect(so).toMatchObject({ status: "ok", rows: 1 });
  });
});

describe("two workspaces apart", () => {
  it("finds nothing of another workspace's batch to open, start, resume, poll or download", async () => {
    const w = await world();
    const theirs = await mapped(w.other, [HEAD, `Theirs ${w.id},,,,,,,`]);
    for (const id of [theirs, "not-an-id", undefined, 7, null]) {
      expect(await openImportRun(w.admin, id, db)).toEqual({ status: "not-found" });
      expect(await startImport(w.admin, id, db)).toEqual({ status: "not-found" });
      expect(await resumeImport(w.admin, id, db)).toEqual({ status: "not-found" });
      expect(await readImportProgress(w.admin, id, db)).toEqual({ status: "not-found" });
      expect(await buildImportReport(w.admin, id, db)).toEqual({ status: "not-found" });
    }
    expect((await batchOf(theirs)).status).toBe("MAPPED");
    expect(await taskCount(w.workspaceId)).toBe(0);
  });

  it("ignores a job that carries another workspace's batch id", async () => {
    const w = await world();
    const theirs = await mapped(w.other, [HEAD, `Theirs ${w.id},,,,,,,`]);
    // Started honestly in their workspace, then a job of ours is pointed at it.
    await startImport(w.other, theirs, db);
    await db.scheduledJob.deleteMany({ where: { dedupeKey: { startsWith: `${IMPORT_RUN_JOB}:${theirs}:` } } });
    const forged = await enqueueJob(
      { kind: IMPORT_RUN_JOB, dedupeKey: `${IMPORT_RUN_JOB}:${theirs}:1:0:forged-${w.id}`, runAt: new Date(), payload: { batchId: theirs, runNo: 1, seq: 0 }, workspaceId: w.workspaceId },
      db,
    );
    await runDueJobs({ now: new Date(), handlers, db, dedupePrefix: `${IMPORT_RUN_JOB}:${theirs}:1:0:forged-` });
    expect((await db.scheduledJob.findUniqueOrThrow({ where: { id: forged.job.id } })).status).toBe("DONE");
    expect(await taskCount(w.other.workspaceId)).toBe(0);
    expect((await rowsOf(theirs)).every((r) => r.status === "PENDING")).toBe(true);
  });

  it("makes tasks only in its own workspace, whoever else is importing", async () => {
    const w = await world();
    const mine = await mapped(w.admin, GOOD(w, 5));
    const theirs = await mapped(w.other, [HEAD, `Theirs ${w.id},,,,,,,`]);
    await startImport(w.admin, mine, db);
    await startImport(w.other, theirs, db);
    await runJobs(mine);
    await runJobs(theirs);
    expect(await taskCount(w.workspaceId)).toBe(5);
    expect(await taskCount(w.other.workspaceId)).toBe(1);
  });
});
