// E08 S65: recurring tasks against a real database. The day's job makes one task
// per rule and day (owner and an unticked checklist copied), however often or by
// however many runners it runs; after an outage only the latest missed day is
// made; a deactivated owner skips the day, tells the Admins and is tried again;
// edits touch the future only; a stopped rule makes nothing; only an Admin or the
// client's Manager sets rules up. Every assertion is about rows this test made,
// in its own workspaces, with random 16-hex data.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { recurrenceJobKey, RECURRENCE_JOB } from "../../src/lib/recurrence";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { runDueJobs, type ScheduledJob } from "../../src/server/jobs";
import { jobHandlers } from "../../src/server/jobs/handlers";
import { notifyTickHandler } from "../../src/server/jobs/notify-tick";
import type { WorkActor } from "../../src/server/work/actor";
import { getHistory } from "../../src/server/work/history";
import {
  createRule,
  editRule,
  getRule,
  listRules,
  recurrenceGenerateHandler,
  stopRule,
} from "../../src/server/work/recurrence";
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
/** 08:30 India time on the given day. */
const at = (day: string) => new Date(`${day}T03:00:00Z`);
const FRI = at("2026-12-18");

async function person(workspaceId: string, role: WorkActor["role"], name: string) {
  const user = await db.user.create({ data: { email: `${hex()}@example.test`, name } });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role },
  });
  return { workspaceId, membershipId: id, role } as WorkActor;
}

async function build(seeded: { workspaceId: string; membershipId: string }) {
  const { workspaceId } = seeded;
  const tag = hex();
  const admin: WorkActor = { ...seeded, role: "ADMIN" };
  const arjun = await person(workspaceId, "MANAGER", `Arjun ${tag}`);
  const rahul = await person(workspaceId, "MANAGER", `Rahul ${tag}`);
  const neha = await person(workspaceId, "MEMBER", `Neha ${tag}`);
  const dev = await person(workspaceId, "MEMBER", `Dev ${tag}`);
  const farah = await person(workspaceId, "GUEST", `Farah ${tag}`);
  const second = await person(workspaceId, "ADMIN", `Second admin ${tag}`);
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create(`Acme ${tag}`);
  const other = await data.clients.create(`Other ${tag}`);
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  await data.clients.addManagers(other.id, [rahul.membershipId]);
  return { admin, arjun, rahul, neha, dev, farah, second, acme, other, tag };
}
type World = Awaited<ReturnType<typeof build>>;

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

const input = (w: World, over: Record<string, unknown> = {}) => ({
  title: `Rule ${hex()}`,
  clientId: w.acme.id,
  ownerId: w.neha.membershipId,
  freq: "DAILY",
  startDate: "2026-12-18",
  dueOffsetDays: 3,
  checklist: ["Pull last week's metrics", "Send the calendar"],
  ...over,
});

async function made(w: World, over: Record<string, unknown> = {}, now = FRI) {
  const result = await createRule(w.admin, input(w, over), now, db);
  if (result.status !== "ok") throw new Error(JSON.stringify(result));
  return result;
}

/** What the day's job does for one workspace. */
const run = (w: World, now: Date) =>
  recurrenceGenerateHandler(
    { workspaceId: w.admin.workspaceId } as ScheduledJob,
    { now, db },
  );

const tasksOf = (w: World, ruleId: string) =>
  db.task.findMany({
    where: { workspaceId: w.admin.workspaceId, recurrenceRuleId: ruleId },
    orderBy: { occurrenceDate: "asc" },
  });
const day = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;

describe("making a task on the day", () => {
  it("makes the first task at once when the rule starts today, with owner and checklist", async () => {
    const { a } = await world();
    const result = await made(a);
    expect(result.created).toMatch(/^T-\d+$/);
    expect(day(result.nextOccurrence)).toBe("2026-12-19");

    const [task] = await tasksOf(a, result.id);
    expect(task).toMatchObject({
      ownerId: a.neha.membershipId,
      clientId: a.acme.id,
      priority: "MEDIUM",
      visibility: "INTERNAL",
      assignedById: a.admin.membershipId,
    });
    expect(day(task.occurrenceDate)).toBe("2026-12-18");
    expect(day(task.dueDate)).toBe("2026-12-21");
    const items = await db.checklistItem.findMany({
      where: { workspaceId: a.admin.workspaceId, taskId: task.id },
      orderBy: { position: "asc" },
    });
    expect(items.map((item) => [item.text, item.done])).toEqual([
      ["Pull last week's metrics", false],
      ["Send the calendar", false],
    ]);
    // The owner is told (the Admin made the rule), and the log says it was automatic.
    expect(
      await db.notification.count({
        where: { workspaceId: a.admin.workspaceId, taskId: task.id, recipientId: a.neha.membershipId, event: "ASSIGNED" },
      }),
    ).toBe(1);
    const entries = await db.activityEntry.findMany({
      where: { workspaceId: a.admin.workspaceId, entityId: task.id },
    });
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((entry) => entry.source === "AUTOMATIC")).toBe(true);
    expect(entries.every((entry) => entry.actorId === a.admin.membershipId)).toBe(true);
    const history = await getHistory(a.admin, `T-${task.number}`, undefined, db);
    expect(history && history.entries.length).toBeGreaterThan(0);
  });

  it("makes nothing yet for a rule that starts later, and then one task on its day", async () => {
    const { a } = await world();
    const result = await made(a, { startDate: "2026-12-21" });
    expect(result.created).toBeNull();
    expect(await tasksOf(a, result.id)).toHaveLength(0);
    await run(a, at("2026-12-20"));
    expect(await tasksOf(a, result.id)).toHaveLength(0);
    await run(a, at("2026-12-21"));
    const tasks = await tasksOf(a, result.id);
    expect(tasks.map((task) => day(task.occurrenceDate))).toEqual(["2026-12-21"]);
  });

  it("gives each new task its own unticked checklist", async () => {
    const { a } = await world();
    const result = await made(a);
    const [first] = await tasksOf(a, result.id);
    await db.checklistItem.updateMany({
      where: { workspaceId: a.admin.workspaceId, taskId: first.id },
      data: { done: true, doneAt: new Date() },
    });
    await run(a, at("2026-12-19"));
    const tasks = await tasksOf(a, result.id);
    expect(tasks).toHaveLength(2);
    const second = await db.checklistItem.findMany({
      where: { workspaceId: a.admin.workspaceId, taskId: tasks[1].id },
    });
    expect(second).toHaveLength(2);
    expect(second.every((item) => !item.done)).toBe(true);
  });

  it("makes weekly, every-2-weeks and month-end tasks on the right days", async () => {
    const { a } = await world();
    const weekly = await made(a, { freq: "WEEKLY", weekdays: [1, 4], startDate: "2026-12-21" });
    const fortnight = await made(a, { freq: "WEEKLY", interval: 2, weekdays: [1], startDate: "2026-12-21" });
    const monthEnd = await made(a, { freq: "MONTHLY", dayOfMonth: 31, startDate: "2026-12-31" });
    for (let offset = 0; offset < 140; offset += 1) {
      await run(a, new Date(at("2026-12-18").getTime() + offset * 86_400_000));
    }
    const days = async (id: string) =>
      (await tasksOf(a, id)).map((task) => day(task.occurrenceDate)).slice(0, 5);
    expect((await days(weekly.id)).slice(0, 4)).toEqual([
      "2026-12-21",
      "2026-12-24",
      "2026-12-28",
      "2026-12-31",
    ]);
    expect(await days(fortnight.id)).toEqual([
      "2026-12-21",
      "2027-01-04",
      "2027-01-18",
      "2027-02-01",
      "2027-02-15",
    ]);
    expect(await days(monthEnd.id)).toEqual([
      "2026-12-31",
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
    ]);
  });
});

describe("once only", () => {
  it("makes one task when the job runs twice", async () => {
    const { a } = await world();
    const { id } = await made(a);
    await run(a, at("2026-12-19"));
    await run(a, at("2026-12-19"));
    await run(a, at("2026-12-19"));
    expect((await tasksOf(a, id)).map((task) => day(task.occurrenceDate))).toEqual([
      "2026-12-18",
      "2026-12-19",
    ]);
  });

  it("makes one task when two runners run at once", async () => {
    const { a } = await world();
    const { id } = await made(a);
    const results = await Promise.allSettled([
      run(a, at("2026-12-19")),
      run(a, at("2026-12-19")),
      run(a, at("2026-12-19")),
    ]);
    expect(results.every((result) => result.status === "fulfilled")).toBe(true);
    expect(await tasksOf(a, id)).toHaveLength(2);
    // One ASSIGNED notice per task, not one per runner.
    const tasks = await tasksOf(a, id);
    expect(
      await db.notification.count({
        where: { workspaceId: a.admin.workspaceId, taskId: { in: tasks.map((task) => task.id) } },
      }),
    ).toBe(2);
  });

  it("is backed by a unique index: a second task for the same rule and day is refused", async () => {
    const { a } = await world();
    const { id } = await made(a);
    const [task] = await tasksOf(a, id);
    const statusId = task.statusId;
    await expect(
      db.task.create({
        data: {
          workspaceId: a.admin.workspaceId,
          number: 999_001,
          title: "duplicate",
          ownerId: a.neha.membershipId,
          assignedById: a.admin.membershipId,
          statusId,
          recurrenceRuleId: id,
          occurrenceDate: task.occurrenceDate,
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("is scheduled once per workspace and day by the tick, from 08:00, and run through the job runner", async () => {
    const { a, b } = await world();
    const { id } = await made(a);
    const ruleB = await made(b);
    const key = (w: World, date: string) =>
      recurrenceJobKey(w.admin.workspaceId, new Date(`${date}T00:00:00Z`));
    const tick = (w: World, now: Date) =>
      notifyTickHandler(
        { workspaceId: w.admin.workspaceId } as ScheduledJob,
        { now, db },
      );

    // 06:00 India time: not yet.
    await tick(a, new Date("2026-12-19T00:30:00Z"));
    expect(await db.scheduledJob.count({ where: { dedupeKey: key(a, "2026-12-19") } })).toBe(0);
    await tick(a, at("2026-12-19"));
    await tick(a, at("2026-12-19"));
    const jobs = await db.scheduledJob.findMany({ where: { dedupeKey: key(a, "2026-12-19") } });
    expect(jobs).toHaveLength(1);
    expect(jobs[0].kind).toBe(RECURRENCE_JOB);

    const summary = await runDueJobs({
      now: at("2026-12-19"),
      handlers: jobHandlers(),
      db,
      dedupePrefix: `${RECURRENCE_JOB}:${a.admin.workspaceId}:`,
    });
    expect(summary).toMatchObject({ claimed: 1, done: 1, failed: 0 });
    expect(await tasksOf(a, id)).toHaveLength(2);
    // The other workspace's rule was not touched by this workspace's job.
    expect(await tasksOf(b, ruleB.id)).toHaveLength(1);
    expect(day((await db.recurrenceRule.findUniqueOrThrow({ where: { id: ruleB.id } })).nextOccurrence)).toBe("2026-12-19");
  });
});

describe("after an outage", () => {
  it("makes only the latest missed day and records the earlier ones as not created", async () => {
    const { a } = await world();
    const { id } = await made(a, { startDate: "2026-12-14" }, at("2026-12-14"));
    // Offline Tue 15 to Thu 17; the job runs again on Fri 18.
    await run(a, FRI);
    const tasks = await tasksOf(a, id);
    expect(tasks.map((task) => day(task.occurrenceDate))).toEqual(["2026-12-14", "2026-12-18"]);
    const view = await getRule(a.admin, id, db);
    const [latest] = view!.runs;
    expect(latest).toMatchObject({ kind: "CAUGHT_UP", skippedCount: 3 });
    expect(latest.skippedDates.map(day)).toEqual(["2026-12-15", "2026-12-16", "2026-12-17"]);
    expect(latest.taskNumber).toBe(tasks[1].number);
    expect(day(view!.rule.nextOccurrence)).toBe("2026-12-19");
  });
});

describe("a deactivated owner", () => {
  it("skips the day, tells every Admin once, and tries again the next day", async () => {
    const { a } = await world();
    const { id } = await made(a);
    await db.membership.update({
      where: { id: a.neha.membershipId },
      data: { deactivatedAt: new Date() },
    });
    await run(a, at("2026-12-19"));
    await run(a, at("2026-12-19"));
    expect(await tasksOf(a, id)).toHaveLength(1);

    const notes = await db.notification.findMany({
      where: { workspaceId: a.admin.workspaceId, recurrenceRuleId: id },
    });
    expect(notes.map((note) => note.recipientId).sort()).toEqual(
      [a.admin.membershipId, a.second.membershipId].sort(),
    );
    expect(notes.every((note) => note.event === "RECURRENCE_SKIPPED" && note.taskId === null)).toBe(true);

    await run(a, at("2026-12-20"));
    expect(await tasksOf(a, id)).toHaveLength(1);
    const view = await getRule(a.admin, id, db);
    expect(view!.runs.map((r) => [day(r.runDay), r.kind, r.retry])).toEqual([
      ["2026-12-20", "SKIPPED", true],
      ["2026-12-19", "SKIPPED", false],
      ["2026-12-18", "CREATED", false],
    ]);
    // Still owed: it was not moved on.
    expect(day(view!.rule.nextOccurrence)).toBe("2026-12-19");
    // The skipped-day notice is in the Admin's inbox and counts as unread (S66): one for
    // each of the two skipped days.
    const panel = await forWorkspace(a.admin, db).notifications.counts(a.second.membershipId, 100);
    expect(panel.total).toBe(2);
  });

  it("creates only the latest missed day once an Admin chooses a new owner", async () => {
    const { a } = await world();
    const { id } = await made(a);
    await db.membership.update({
      where: { id: a.neha.membershipId },
      data: { deactivatedAt: new Date() },
    });
    await run(a, at("2026-12-19"));
    await run(a, at("2026-12-20"));

    const edited = await editRule(
      a.admin,
      id,
      input(a, { ownerId: a.dev.membershipId }),
      at("2026-12-20"),
      db,
    );
    expect(edited.status).toBe("ok");
    await run(a, at("2026-12-20"));
    const tasks = await tasksOf(a, id);
    expect(tasks.map((task) => [day(task.occurrenceDate), task.ownerId])).toEqual([
      ["2026-12-18", a.neha.membershipId],
      ["2026-12-20", a.dev.membershipId],
    ]);
    const view = await getRule(a.admin, id, db);
    expect(view!.runs[0]).toMatchObject({ kind: "CAUGHT_UP", skippedCount: 1 });
  });

  it("also skips an owner who is no longer the client's Manager", async () => {
    const { a } = await world();
    const { id } = await made(a, { ownerId: a.arjun.membershipId });
    await db.clientManager.deleteMany({
      where: { workspaceId: a.admin.workspaceId, clientId: a.acme.id },
    });
    await run(a, at("2026-12-19"));
    expect(await tasksOf(a, id)).toHaveLength(1);
    const view = await getRule(a.admin, id, db);
    expect(view!.runs[0]).toMatchObject({ kind: "SKIPPED" });
  });
});

describe("editing and stopping", () => {
  it("changes the future only: past tasks stay as they were", async () => {
    const { a } = await world();
    const { id } = await made(a);
    await run(a, at("2026-12-19"));
    const before = await tasksOf(a, id);

    const edited = await editRule(
      a.admin,
      id,
      input(a, {
        title: `Changed ${hex()}`,
        ownerId: a.dev.membershipId,
        freq: "WEEKLY",
        weekdays: [1, 4],
        checklist: ["Only item"],
        dueOffsetDays: 7,
        startDate: "2030-01-01",
      }),
      at("2026-12-19"),
      db,
    );
    expect(edited.status).toBe("ok");
    // Strictly after today: Mon 21 Dec.
    expect(day((edited as { nextOccurrence: Date }).nextOccurrence)).toBe("2026-12-21");

    expect(await tasksOf(a, id)).toEqual(before);
    const kept = await db.checklistItem.count({
      where: { workspaceId: a.admin.workspaceId, taskId: { in: before.map((t) => t.id) } },
    });
    expect(kept).toBe(4);
    // The start date is fixed once tasks exist.
    const rule = await db.recurrenceRule.findUniqueOrThrow({ where: { id } });
    expect(day(rule.startDate)).toBe("2026-12-18");

    await run(a, at("2026-12-21"));
    const tasks = await tasksOf(a, id);
    expect(tasks).toHaveLength(3);
    expect(tasks[2]).toMatchObject({ ownerId: a.dev.membershipId });
    expect(day(tasks[2].dueDate)).toBe("2026-12-28");
    expect(
      await db.checklistItem.count({
        where: { workspaceId: a.admin.workspaceId, taskId: tasks[2].id },
      }),
    ).toBe(1);
  });

  it("validates an edit and keeps the rule as it was", async () => {
    const { a } = await world();
    const { id } = await made(a);
    const bad = await editRule(a.admin, id, input(a, { title: "", interval: 100 }), FRI, db);
    expect(bad.status).toBe("invalid");
    const rule = await db.recurrenceRule.findUniqueOrThrow({ where: { id } });
    expect(rule.interval).toBe(1);
  });

  it("makes nothing once stopped, and the tasks it made stay", async () => {
    const { a } = await world();
    const { id } = await made(a);
    expect((await stopRule(a.admin, id, FRI, db)).status).toBe("ok");
    await run(a, at("2026-12-19"));
    await run(a, at("2026-12-25"));
    expect(await tasksOf(a, id)).toHaveLength(1);
    const rule = await db.recurrenceRule.findUniqueOrThrow({ where: { id } });
    expect(rule.stoppedAt).not.toBeNull();
    expect(rule.nextOccurrence).toBeNull();
    expect(rule.stoppedById).toBe(a.admin.membershipId);
    // Final: it cannot be edited or stopped again.
    expect((await stopRule(a.admin, id, FRI, db)).status).toBe("stopped");
    expect((await editRule(a.admin, id, input(a), FRI, db)).status).toBe("stopped");
  });

  it("makes nothing after its end date", async () => {
    const { a } = await world();
    const { id } = await made(a, { endDate: "2026-12-20" });
    for (const date of ["2026-12-19", "2026-12-20", "2026-12-21", "2026-12-30"]) {
      await run(a, at(date));
    }
    expect((await tasksOf(a, id)).map((task) => day(task.occurrenceDate))).toEqual([
      "2026-12-18",
      "2026-12-19",
      "2026-12-20",
    ]);
    const rule = await db.recurrenceRule.findUniqueOrThrow({ where: { id } });
    expect(rule.nextOccurrence).toBeNull();
  });
});

describe("who may set rules up", () => {
  it("lets the Admin and the client's assigned Manager, and nobody else", async () => {
    const { a } = await world();
    for (const who of [a.admin, a.arjun]) {
      const result = await createRule(who, input(a, { startDate: "2026-12-28" }), FRI, db);
      expect(result.status, who.role).toBe("ok");
    }
    for (const [who, label] of [
      [a.rahul, "another client's Manager"],
      [a.neha, "a Member"],
      [a.farah, "a Guest"],
    ] as const) {
      expect((await createRule(who, input(a), FRI, db)).status, label).toBe("denied");
    }
  });

  it("denies a Member, a Guest and another Manager editing and stopping", async () => {
    const { a } = await world();
    const { id } = await made(a);
    const before = await db.recurrenceRule.findUniqueOrThrow({ where: { id } });
    for (const who of [a.neha, a.farah, a.rahul]) {
      expect((await editRule(who, id, input(a, { title: "x" }), FRI, db)).status).toBe("denied");
      expect((await stopRule(who, id, FRI, db)).status).toBe("denied");
    }
    expect(await db.recurrenceRule.findUniqueOrThrow({ where: { id } })).toEqual(before);
    // The assigned Manager may.
    expect((await editRule(a.arjun, id, input(a, { title: `Mgr ${hex()}` }), FRI, db)).status).toBe("ok");
    expect((await stopRule(a.arjun, id, FRI, db)).status).toBe("ok");
  });

  it("refuses an owner who cannot be given the client's work", async () => {
    const { a } = await world();
    const result = await createRule(a.admin, input(a, { ownerId: a.rahul.membershipId }), FRI, db);
    expect(result).toMatchObject({ status: "invalid", errors: { ownerId: expect.any(String) } });
  });

  it("refuses a start date before today", async () => {
    const { a } = await world();
    const result = await createRule(a.admin, input(a, { startDate: "2026-12-17" }), FRI, db);
    expect(result).toMatchObject({ status: "invalid", errors: { startDate: expect.any(String) } });
  });

  it("holds at 100 rules per workspace", async () => {
    const { a, b } = await world();
    await db.recurrenceRule.createMany({
      data: Array.from({ length: 100 }, (_, i) => ({
        workspaceId: a.admin.workspaceId,
        title: `Bulk ${i} ${hex()}`,
        clientId: a.acme.id,
        ownerId: a.neha.membershipId,
        createdById: a.admin.membershipId,
        freq: "DAILY" as const,
        weekdays: [],
        checklist: [],
        startDate: new Date("2030-01-01T00:00:00Z"),
        nextOccurrence: new Date("2030-01-01T00:00:00Z"),
      })),
    });
    expect((await createRule(a.admin, input(a, { startDate: "2026-12-28" }), FRI, db)).status).toBe("full");
    // Another workspace is unaffected.
    expect((await createRule(b.admin, input(b, { startDate: "2026-12-28" }), FRI, db)).status).toBe("ok");
  });
});

describe("workspace isolation", () => {
  it("never reads, edits, stops or runs another workspace's rules", async () => {
    const { a, b } = await world();
    const ruleA = await made(a);
    expect(await getRule(b.admin, ruleA.id, db)).toBeNull();
    expect(await listRules(b.admin, db)).toEqual([]);
    expect((await editRule(b.admin, ruleA.id, input(b), FRI, db)).status).toBe("denied");
    expect((await stopRule(b.admin, ruleA.id, FRI, db)).status).toBe("denied");
    // A rule cannot be made for another workspace's client or owner.
    expect((await createRule(b.admin, input(b, { clientId: a.acme.id }), FRI, db)).status).toBe("denied");
    const foreignOwner = await createRule(b.admin, input(b, { ownerId: a.neha.membershipId }), FRI, db);
    expect(foreignOwner.status).toBe("invalid");

    const rule = await db.recurrenceRule.findUniqueOrThrow({ where: { id: ruleA.id } });
    expect(rule.stoppedAt).toBeNull();
    expect(await listRules(a.admin, db)).toHaveLength(1);
  });

  it("shows a Member only the rules for clients they work on, read-only", async () => {
    const { a } = await world();
    const ruleAcme = await made(a);
    const ruleOther = await made(a, { clientId: a.other.id, ownerId: a.rahul.membershipId });
    // Neha owns a task for Acme now (from the first rule), so sees that rule only.
    const seen = (await listRules(a.neha, db))!.map((rule) => rule.id);
    expect(seen).toEqual([ruleAcme.id]);
    expect(await getRule(a.neha, ruleOther.id, db)).toBeNull();
    expect((await getRule(a.neha, ruleAcme.id, db))!.canManage).toBe(false);
    expect((await getRule(a.admin, ruleAcme.id, db))!.canManage).toBe(true);
    expect((await listRules(a.arjun, db))!.map((rule) => rule.id)).toEqual([ruleAcme.id]);
  });
});
