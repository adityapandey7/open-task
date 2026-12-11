// S54: bulk edit of status, assignee and dates. Each task is its own transaction
// through the same inner paths as a single edit, so the role table, the version
// check, the review and deliverable rules, who may be given a task and the date
// order all apply per task; a task that is skipped writes nothing and one that
// fails undoes none of the others.
import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  inject,
  it,
  vi,
} from "vitest";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import * as activity from "../../src/server/work/activity";
import { bulkUpdate, getBulkOptions, mayBulkEdit } from "../../src/server/work/bulk";
import { workspaceStatuses } from "../../src/server/work/statuses";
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
afterEach(() => vi.restoreAllMocks());

type Role = WorkActor["role"];

async function person(
  workspaceId: string,
  role: Role,
  name: string,
): Promise<WorkActor> {
  const user = await db.user.create({
    data: { email: `${randomUUID()}@example.test`, name },
  });
  const { id } = await db.membership.create({
    data: {
      workspaceId,
      userId: user.id,
      role,
      clientId: await companyFor(db, workspaceId, role),
    },
  });
  return { workspaceId, membershipId: id, role };
}

async function build(seeded: { workspaceId: string; membershipId: string }) {
  const { workspaceId } = seeded;
  const admin: WorkActor = { ...seeded, role: "ADMIN" };
  const arjun = await person(workspaceId, "MANAGER", "Arjun Mehta");
  const rahul = await person(workspaceId, "MANAGER", "Rahul Verma");
  const neha = await person(workspaceId, "MEMBER", "Neha Iyer");
  const farah = await person(workspaceId, "GUEST", "Farah Khan");
  const asha = await person(workspaceId, "CLIENT", "Asha Rao");
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  const northstar = await data.clients.create("Northstar");
  await data.clients.addManagers(northstar.id, [rahul.membershipId]);
  const statuses = await workspaceStatuses(data);
  const id = (name: string) => statuses.find((s) => s.name === name)!.id;
  return { admin, arjun, rahul, neha, farah, asha, acme, northstar, id };
}
type World = Awaited<ReturnType<typeof build>>;

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

let number = 0;
async function task(
  w: World,
  owner: WorkActor,
  options: {
    status?: string;
    client?: { id: string } | null;
    deliverable?: boolean;
    start?: string;
    due?: string;
    shared?: boolean;
  } = {},
) {
  const n = ++number;
  const row = await db.task.create({
    data: {
      workspaceId: w.admin.workspaceId,
      number: n,
      title: `Task ${n}`,
      ownerId: owner.membershipId,
      assignedById: w.admin.membershipId,
      statusId: w.id(options.status ?? "In progress"),
      clientId: options.client === null ? null : (options.client ?? w.acme).id,
      startDate: options.start ? new Date(options.start) : null,
      dueDate: options.due ? new Date(options.due) : null,
      visibility: options.shared ? "SHARED" : "INTERNAL",
    },
  });
  if (options.deliverable) {
    await db.deliverable.create({
      data: {
        workspaceId: w.admin.workspaceId,
        taskId: row.id,
        addedById: owner.membershipId,
        kind: "LINK",
        url: "https://example.com/work",
      },
    });
  }
  return { key: `T-${n}`, id: row.id, version: 0 };
}
type Made = Awaited<ReturnType<typeof task>>;

const item = (t: Made, version = 0) => ({ key: t.key, version });
const stored = (id: string) =>
  db.task.findUniqueOrThrow({
    where: { id },
    select: {
      version: true,
      ownerId: true,
      assignedById: true,
      startDate: true,
      dueDate: true,
      status: { select: { name: true } },
    },
  });
const log = (id: string) =>
  db.activityEntry
    .findMany({ where: { entityId: id }, orderBy: { sequence: "asc" } })
    .then((rows) => rows.map((r) => [r.field, r.oldValue, r.newValue]));
const day = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;
const no = { confirmCompleted: false };

describe("who may edit in bulk", () => {
  it("is an Admin or a Manager", async () => {
    const { a } = await world();
    expect(mayBulkEdit(a.admin)).toBe(true);
    expect(mayBulkEdit(a.arjun)).toBe(true);
    for (const actor of [a.neha, a.farah, a.asha]) {
      expect(mayBulkEdit(actor)).toBe(false);
    }
  });

  it.each(["neha", "farah", "asha"] as const)(
    "gives a %s nothing: denied, nothing written",
    async (who) => {
      const { a } = await world();
      const t = await task(a, a[who === "asha" ? "neha" : who]);
      const result = await bulkUpdate(
        a[who],
        [item(t)],
        { kind: "status", statusId: a.id("Parked") },
        no,
        db,
      );
      expect(result).toEqual({ status: "denied" });
      expect((await stored(t.id)).status.name).toBe("In progress");
      expect(await log(t.id)).toEqual([]);
      expect(await getBulkOptions(a[who], db)).toBeNull();
    },
  );

  it("offers an Admin the statuses and the people who may own a task", async () => {
    const { a } = await world();
    const options = await getBulkOptions(a.admin, db);
    expect(options!.statuses.map((s) => s.name)).toContain("Completed");
    expect(options!.statuses.find((s) => s.name === "Completed")!.completed).toBe(
      true,
    );
    const labels = options!.owners.map((o) => o.label);
    expect(labels).toContain("Neha Iyer");
    expect(labels).toContain("Farah Khan");
    expect(labels).not.toContain("Asha Rao");
  });
});

describe("bulk status", () => {
  it("changes every task, raises versions and logs one entry each as APP", async () => {
    const { a } = await world();
    const tasks = [await task(a, a.neha), await task(a, a.farah)];
    const result = await bulkUpdate(
      a.admin,
      tasks.map((t) => item(t)),
      { kind: "status", statusId: a.id("Parked") },
      no,
      db,
    );
    expect(result).toEqual({
      status: "ok",
      updated: tasks.map((t) => t.key),
      skipped: [],
    });
    for (const t of tasks) {
      expect(await stored(t.id)).toMatchObject({
        version: 1,
        status: { name: "Parked" },
      });
      expect(await log(t.id)).toEqual([["status", "In progress", "Parked"]]);
      const entries = await db.activityEntry.findMany({
        where: { entityId: t.id },
      });
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        source: "APP",
        actorId: a.admin.membershipId,
      });
    }
  });

  it("skips what the actor may not see and writes nothing for it (partial permission)", async () => {
    const { a } = await world();
    const mine = await task(a, a.neha, { client: a.acme });
    const other = await task(a, a.neha, { client: a.northstar });
    const none = await task(a, a.neha, { client: null });
    const result = await bulkUpdate(
      a.arjun,
      [item(mine), item(other), item(none)],
      { kind: "status", statusId: a.id("Parked") },
      no,
      db,
    );
    expect(result).toEqual({
      status: "ok",
      updated: [mine.key],
      skipped: [
        { key: other.key, reason: "not-found" },
        { key: none.key, reason: "not-found" },
      ],
    });
    expect((await stored(mine.id)).status.name).toBe("Parked");
    for (const t of [other, none]) {
      expect(await stored(t.id)).toMatchObject({
        version: 0,
        status: { name: "In progress" },
      });
      expect(await log(t.id)).toEqual([]);
    }
  });

  it("skips a task that changed since the list loaded, and the rest go on", async () => {
    const { a } = await world();
    const stale = await task(a, a.neha);
    const fresh = await task(a, a.neha);
    await db.task.update({
      where: { id: stale.id },
      data: { title: "Edited meanwhile", version: 1 },
    });
    const result = await bulkUpdate(
      a.admin,
      [item(stale), item(fresh)],
      { kind: "status", statusId: a.id("Parked") },
      no,
      db,
    );
    expect(result).toEqual({
      status: "ok",
      updated: [fresh.key],
      skipped: [{ key: stale.key, reason: "changed" }],
    });
    expect((await stored(stale.id)).status.name).toBe("In progress");
    expect(await log(stale.id)).toEqual([]);
  });

  it("holds back Completed from the owner of a task under review", async () => {
    const { a } = await world();
    const own = await task(a, a.arjun, { status: "Under review" });
    const theirs = await task(a, a.neha, { status: "Under review" });
    const result = await bulkUpdate(
      a.arjun,
      [item(own), item(theirs)],
      { kind: "status", statusId: a.id("Completed") },
      { confirmCompleted: true },
      db,
    );
    expect(result).toEqual({
      status: "ok",
      updated: [theirs.key],
      skipped: [{ key: own.key, reason: "review-pending" }],
    });
    expect((await stored(own.id)).status.name).toBe("Under review");
    expect(await log(own.id)).toEqual([]);
    // An Admin may complete their own task under review.
    const adminOwn = await task(a, a.admin, { status: "Under review" });
    expect(
      await bulkUpdate(
        a.admin,
        [item(adminOwn)],
        { kind: "status", statusId: a.id("Completed") },
        { confirmCompleted: true },
        db,
      ),
    ).toMatchObject({ updated: [adminOwn.key] });
  });

  it("needs a deliverable to send for review", async () => {
    const { a } = await world();
    const bare = await task(a, a.neha);
    const withFile = await task(a, a.neha, { deliverable: true });
    const result = await bulkUpdate(
      a.admin,
      [item(bare), item(withFile)],
      { kind: "status", statusId: a.id("Under review") },
      no,
      db,
    );
    expect(result).toEqual({
      status: "ok",
      updated: [withFile.key],
      skipped: [{ key: bare.key, reason: "needs-deliverable" }],
    });
    expect(await log(withFile.id)).toEqual(
      expect.arrayContaining([["status", "In progress", "Under review"]]),
    );
  });

  it("asks for confirmation before Completed, and writes nothing without it", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    const change = { kind: "status", statusId: a.id("Completed") } as const;
    expect(await bulkUpdate(a.admin, [item(t)], change, no, db)).toEqual({
      status: "needs-confirmation",
    });
    expect(
      await bulkUpdate(a.admin, [item(t)], change, {}, db),
    ).toEqual({ status: "needs-confirmation" });
    expect((await stored(t.id)).version).toBe(0);
    expect(
      await bulkUpdate(a.admin, [item(t)], change, { confirmCompleted: true }, db),
    ).toEqual({ status: "ok", updated: [t.key], skipped: [] });
    expect((await stored(t.id)).status.name).toBe("Completed");
  });

  it("skips a task that already has the status, and logs nothing", async () => {
    const { a } = await world();
    const t = await task(a, a.neha, { status: "Parked" });
    const result = await bulkUpdate(
      a.admin,
      [item(t)],
      { kind: "status", statusId: a.id("Parked") },
      no,
      db,
    );
    expect(result).toEqual({
      status: "ok",
      updated: [],
      skipped: [{ key: t.key, reason: "unchanged" }],
    });
    expect((await stored(t.id)).version).toBe(0);
    expect(await log(t.id)).toEqual([]);
  });

  it("refuses a status of another workspace, changing nothing", async () => {
    const { a, b } = await world();
    const t = await task(a, a.neha);
    expect(
      await bulkUpdate(
        a.admin,
        [item(t)],
        { kind: "status", statusId: b.id("Parked") },
        no,
        db,
      ),
    ).toEqual({ status: "unavailable" });
    expect((await stored(t.id)).version).toBe(0);
  });
});

describe("bulk assignee", () => {
  it("gives the tasks to the person and logs the owner and who assigned", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    const result = await bulkUpdate(
      a.arjun,
      [item(t)],
      { kind: "assignee", ownerId: a.farah.membershipId },
      no,
      db,
    );
    expect(result).toEqual({ status: "ok", updated: [t.key], skipped: [] });
    expect(await stored(t.id)).toMatchObject({
      version: 1,
      ownerId: a.farah.membershipId,
      assignedById: a.arjun.membershipId,
    });
    expect(await log(t.id)).toEqual([
      ["owner", a.neha.membershipId, a.farah.membershipId],
      ["assignedBy", a.admin.membershipId, a.arjun.membershipId],
    ]);
  });

  it("skips a task whose client the new owner (a Manager) is not assigned to", async () => {
    const { a } = await world();
    const acme = await task(a, a.neha, { client: a.acme });
    const northstar = await task(a, a.neha, { client: a.northstar });
    const result = await bulkUpdate(
      a.admin,
      [item(acme), item(northstar)],
      { kind: "assignee", ownerId: a.rahul.membershipId },
      no,
      db,
    );
    expect(result).toEqual({
      status: "ok",
      updated: [northstar.key],
      skipped: [{ key: acme.key, reason: "owner-not-allowed" }],
    });
    expect((await stored(acme.id)).ownerId).toBe(a.neha.membershipId);
    expect(await log(acme.id)).toEqual([]);
  });

  it("skips every task when the person is deactivated or a client user", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    await db.membership.update({
      where: { id: a.farah.membershipId },
      data: { deactivatedAt: new Date() },
    });
    for (const owner of [a.farah, a.asha]) {
      expect(
        await bulkUpdate(
          a.admin,
          [item(t)],
          { kind: "assignee", ownerId: owner.membershipId },
          no,
          db,
        ),
      ).toEqual({
        status: "ok",
        updated: [],
        skipped: [{ key: t.key, reason: "owner-not-allowed" }],
      });
    }
    expect((await stored(t.id)).ownerId).toBe(a.neha.membershipId);
  });

  it("refuses a person of another workspace", async () => {
    const { a, b } = await world();
    const t = await task(a, a.neha);
    const result = await bulkUpdate(
      a.admin,
      [item(t)],
      { kind: "assignee", ownerId: b.neha.membershipId },
      no,
      db,
    );
    expect(result).toMatchObject({
      status: "ok",
      updated: [],
      skipped: [{ key: t.key, reason: "owner-not-allowed" }],
    });
    expect((await stored(t.id)).ownerId).toBe(a.neha.membershipId);
  });

  it("skips a task that already has that owner", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    expect(
      await bulkUpdate(
        a.admin,
        [item(t)],
        { kind: "assignee", ownerId: a.neha.membershipId },
        no,
        db,
      ),
    ).toMatchObject({ updated: [], skipped: [{ reason: "unchanged" }] });
  });
});

describe("bulk dates", () => {
  it("sets and clears dates and logs each field that changed", async () => {
    const { a } = await world();
    const t = await task(a, a.neha, { start: "2026-12-01", due: "2026-12-10" });
    await bulkUpdate(
      a.admin,
      [item(t)],
      { kind: "dates", dueDate: "2026-12-18" },
      no,
      db,
    );
    expect(day((await stored(t.id)).dueDate)).toBe("2026-12-18");
    expect(day((await stored(t.id)).startDate)).toBe("2026-12-01");
    await bulkUpdate(
      a.admin,
      [item(t, 1)],
      { kind: "dates", startDate: "" },
      no,
      db,
    );
    expect((await stored(t.id)).startDate).toBeNull();
    expect(await log(t.id)).toEqual([
      ["dueDate", "2026-12-10", "2026-12-18"],
      ["startDate", "2026-12-01", null],
    ]);
  });

  it("skips a task whose own start date would then be after the due date", async () => {
    const { a } = await world();
    const late = await task(a, a.neha, { start: "2026-12-20" });
    const fine = await task(a, a.neha, { start: "2026-12-01" });
    const open = await task(a, a.neha);
    const result = await bulkUpdate(
      a.admin,
      [item(late), item(fine), item(open)],
      { kind: "dates", dueDate: "2026-12-18" },
      no,
      db,
    );
    expect(result).toEqual({
      status: "ok",
      updated: [fine.key, open.key],
      skipped: [{ key: late.key, reason: "date-order" }],
    });
    expect((await stored(late.id)).dueDate).toBeNull();
    expect(await log(late.id)).toEqual([]);
  });

  it("refuses dates that are out of order or not dates, before any task", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    expect(
      await bulkUpdate(
        a.admin,
        [item(t)],
        { kind: "dates", startDate: "2026-12-20", dueDate: "2026-12-18" },
        no,
        db,
      ),
    ).toMatchObject({ status: "invalid", errors: { dueDate: expect.any(String) } });
    expect(
      await bulkUpdate(
        a.admin,
        [item(t)],
        { kind: "dates", dueDate: "2026-02-31" },
        no,
        db,
      ),
    ).toMatchObject({ status: "invalid" });
    expect((await stored(t.id)).version).toBe(0);
  });

  it("skips a task that already has these dates", async () => {
    const { a } = await world();
    const t = await task(a, a.neha, { due: "2026-12-18" });
    expect(
      await bulkUpdate(
        a.admin,
        [item(t)],
        { kind: "dates", dueDate: "2026-12-18" },
        no,
        db,
      ),
    ).toMatchObject({ updated: [], skipped: [{ reason: "unchanged" }] });
  });
});

describe("the request", () => {
  const change = (w: World) => ({ kind: "status", statusId: w.id("Parked") }) as const;

  it("takes at most 100 tasks and writes nothing above that", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    const many = Array.from({ length: 101 }, (_, i) => ({
      key: i === 0 ? t.key : `T-9${i}000`,
      version: 0,
    }));
    expect(await bulkUpdate(a.admin, many, change(a), no, db)).toEqual({
      status: "too-many",
      max: 100,
    });
    expect((await stored(t.id)).version).toBe(0);
    // Exactly 100 is fine; unknown keys are skipped as not found.
    const result = await bulkUpdate(a.admin, many.slice(0, 100), change(a), no, db);
    expect(result).toMatchObject({ status: "ok", updated: [t.key] });
    expect((result as { skipped: unknown[] }).skipped).toHaveLength(99);
  });

  it("works on a key once even if it is sent twice", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    const result = await bulkUpdate(
      a.admin,
      [item(t), item(t)],
      change(a),
      no,
      db,
    );
    expect(result).toEqual({ status: "ok", updated: [t.key], skipped: [] });
    expect((await stored(t.id)).version).toBe(1);
    expect(await log(t.id)).toHaveLength(1);
  });

  it.each([
    [[]],
    ["T-1"],
    [[{ key: 1, version: 0 }]],
    [[{ key: "T-1", version: 1.5 }]],
    [[{ key: "T-1" }]],
    [[null]],
  ])("refuses a malformed selection %j", async (items) => {
    const { a } = await world();
    await expect(
      bulkUpdate(a.admin, items, change(a), no, db),
    ).rejects.toThrow(TypeError);
  });

  it.each([null, {}, { kind: "title", title: "x" }, { kind: "status" }])(
    "refuses a malformed change %j",
    async (bad) => {
      const { a } = await world();
      const t = await task(a, a.neha);
      await expect(
        bulkUpdate(a.admin, [item(t)], bad, no, db),
      ).rejects.toThrow(TypeError);
    },
  );

  it("skips a key that is not a task key as not found", async () => {
    const { a } = await world();
    expect(
      await bulkUpdate(
        a.admin,
        [{ key: "not-a-key", version: 0 }, { key: "T-999999", version: 0 }],
        change(a),
        no,
        db,
      ),
    ).toEqual({
      status: "ok",
      updated: [],
      skipped: [
        { key: "not-a-key", reason: "not-found" },
        { key: "T-999999", reason: "not-found" },
      ],
    });
  });
});

describe("one task failing", () => {
  it("rolls back only that task and the others stand", async () => {
    const { a } = await world();
    const first = await task(a, a.neha);
    const doomed = await task(a, a.neha);
    const last = await task(a, a.neha);
    const real = activity.recordChanges;
    vi.spyOn(activity, "recordChanges").mockImplementation(async (...args) => {
      if (args[2].entityId === doomed.id) throw new Error("disk on fire");
      return real(...args);
    });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await bulkUpdate(
      a.admin,
      [item(first), item(doomed), item(last)],
      { kind: "status", statusId: a.id("Parked") },
      no,
      db,
    );
    expect(quiet).toHaveBeenCalled();
    expect(result).toEqual({
      status: "ok",
      updated: [first.key, last.key],
      skipped: [{ key: doomed.key, reason: "failed" }],
    });
    // The failed task's status change was undone with its log entry.
    expect(await stored(doomed.id)).toMatchObject({
      version: 0,
      status: { name: "In progress" },
    });
    expect(await log(doomed.id)).toEqual([]);
    expect((await stored(first.id)).status.name).toBe("Parked");
    expect((await stored(last.id)).status.name).toBe("Parked");
  });
});

describe("tenant isolation", () => {
  it("skips another workspace's task as not found and changes nothing there", async () => {
    const { a, b } = await world();
    const foreign = await task(b, b.neha);
    const own = await task(a, a.neha);
    const result = await bulkUpdate(
      a.admin,
      [item(foreign), item(own)],
      { kind: "status", statusId: a.id("Parked") },
      no,
      db,
    );
    expect(result).toEqual({
      status: "ok",
      updated: [own.key],
      skipped: [{ key: foreign.key, reason: "not-found" }],
    });
    expect(await stored(foreign.id)).toMatchObject({
      version: 0,
      status: { name: "In progress" },
    });
    expect(await log(foreign.id)).toEqual([]);
  });

  it("gives the same answer for a foreign task as for one that does not exist", async () => {
    const { a, b } = await world();
    const foreign = await task(b, b.neha);
    const change = { kind: "status", statusId: a.id("Parked") } as const;
    const [mine, unknown] = await Promise.all([
      bulkUpdate(a.admin, [item(foreign)], change, no, db),
      bulkUpdate(a.admin, [{ key: "T-888888", version: 0 }], change, no, db),
    ]);
    expect(mine).toMatchObject({ skipped: [{ reason: "not-found" }] });
    expect(unknown).toMatchObject({ skipped: [{ reason: "not-found" }] });
  });

  it("skips a Manager's tasks of clients they are not assigned to", async () => {
    const { a } = await world();
    const northstar = await task(a, a.neha, { client: a.northstar });
    expect(
      await bulkUpdate(
        a.arjun,
        [item(northstar)],
        { kind: "dates", dueDate: "2026-12-18" },
        no,
        db,
      ),
    ).toEqual({
      status: "ok",
      updated: [],
      skipped: [{ key: northstar.key, reason: "not-found" }],
    });
    expect((await stored(northstar.id)).dueDate).toBeNull();
  });
});
