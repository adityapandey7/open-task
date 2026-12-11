// S16 and S17: editing and reassigning tasks, and listing them.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { TaskEditInput, TaskInput } from "../../src/lib/task";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import { workspaceStatuses } from "../../src/server/work/statuses";
import {
  createTask,
  getTask,
  getTaskEdit,
  listTasks,
  updateTask,
} from "../../src/server/work/tasks";
import { companyFor } from "../support/client-user";
import { seedTwoWorkspaces } from "../support/isolation";
import {
  createMigratedDatabase,
  databaseUrl,
  dropDatabase,
  randomDatabaseName,
} from "../support/test-database";

// Its own database, as for the other task tests.
const configured = inject("configuredDatabaseUrl");
const url = databaseUrl(configured, randomDatabaseName("test"));
const db = createDbClient(url);
beforeAll(() => createMigratedDatabase(url, configured));
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
});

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

async function build({
  workspaceId,
  membershipId,
}: {
  workspaceId: string;
  membershipId: string;
}) {
  const admin: WorkActor = { workspaceId, membershipId, role: "ADMIN" };
  const arjun = await person(workspaceId, "MANAGER", "Arjun");
  const rahul = await person(workspaceId, "MANAGER", "Rahul");
  const neha = await person(workspaceId, "MEMBER", "Neha");
  const dev = await person(workspaceId, "MEMBER", "Dev");
  const farah = await person(workspaceId, "GUEST", "Farah");
  const asha = await person(workspaceId, "CLIENT", "Asha");
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  const north = await data.clients.create("Northstar Clinics");
  await data.clients.addManagers(north.id, [rahul.membershipId]);
  const statuses = await workspaceStatuses(data);
  const status = (name: string) => statuses.find((s) => s.name === name)!.id;
  return {
    admin,
    arjun,
    rahul,
    neha,
    dev,
    farah,
    asha,
    data,
    acme,
    north,
    status,
  };
}

type World = Awaited<ReturnType<typeof build>>;

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

async function task(
  w: World,
  owner: WorkActor,
  changes: Partial<TaskInput> = {},
) {
  const result = await createTask(
    w.admin,
    {
      title: "A task",
      description: "",
      clientId: "",
      projectId: "",
      ownerId: owner.membershipId,
      statusId: "",
      priority: "MEDIUM",
      startDate: "",
      dueDate: "",
      ...changes,
    },
    db,
  );
  if (result.status !== "ok") throw new Error(JSON.stringify(result));
  return result.key;
}

const rowOf = (workspaceId: string, key: string) =>
  db.task.findUniqueOrThrow({
    where: {
      workspaceId_number: { workspaceId, number: Number(key.slice(2)) },
    },
  });

const everything = async () => ({
  tasks: await db.task.findMany({ orderBy: { id: "asc" } }),
  activity: await db.activityEntry.findMany({ orderBy: { id: "asc" } }),
});

/** Saves against the task as it is now. */
async function edit(
  actor: WorkActor,
  key: string,
  changes: TaskEditInput | Record<string, unknown>,
) {
  const { version } = await rowOf(actor.workspaceId, key);
  return updateTask(actor, key, version, changes, db);
}

const OK = { status: "ok" };

describe("editing a task", () => {
  let w: World;
  let other: World;
  beforeAll(async () => {
    ({ a: w, b: other } = await world());
  });

  it("saves every field for an Admin and logs each change once", async () => {
    const key = await task(w, w.neha, { clientId: w.acme.id });
    const before = await rowOf(w.admin.workspaceId, key);
    const result = await edit(w.arjun, key, {
      title: "New title",
      description: "Line one\r\nLine two",
      ownerId: w.farah.membershipId,
      statusId: w.status("In progress"),
      priority: "URGENT",
      startDate: "2026-12-10",
      dueDate: "2026-12-15",
      visibility: "SHARED",
    });
    expect(result).toEqual(OK);

    expect(await rowOf(w.admin.workspaceId, key)).toMatchObject({
      title: "New title",
      description: "Line one\nLine two",
      ownerId: w.farah.membershipId,
      assignedById: w.arjun.membershipId,
      statusId: w.status("In progress"),
      priority: "URGENT",
      visibility: "SHARED",
      dueDate: new Date("2026-12-15T00:00:00Z"),
      version: before.version + 1,
    });
    const entries = (await w.data.activity.listFor("task", before.id)).filter(
      (entry) => entry.actorId === w.arjun.membershipId,
    );
    expect(entries.every((entry) => entry.source === "APP")).toBe(true);
    expect(
      Object.fromEntries(
        entries.map((e) => [e.field, [e.oldValue, e.newValue]]),
      ),
    ).toEqual({
      title: ["A task", "New title"],
      description: [null, "Line one\nLine two"],
      owner: [w.neha.membershipId, w.farah.membershipId],
      assignedBy: [w.admin.membershipId, w.arjun.membershipId],
      status: ["Not started", "In progress"],
      priority: ["MEDIUM", "URGENT"],
      startDate: [null, "2026-12-10"],
      dueDate: [null, "2026-12-15"],
      visibility: ["INTERNAL", "SHARED"],
    });
  });

  it("writes and logs nothing when nothing differs", async () => {
    const key = await task(w, w.neha);
    const before = await everything();
    expect(await edit(w.admin, key, { title: "A task" })).toEqual(OK);
    expect(await edit(w.admin, key, {})).toEqual(OK);
    expect(await everything()).toEqual(before);
  });

  it("keeps who assigned it unless the owner changes", async () => {
    const key = await task(w, w.neha, { clientId: w.acme.id });
    await edit(w.arjun, key, { title: "Other", ownerId: w.neha.membershipId });
    expect((await rowOf(w.admin.workspaceId, key)).assignedById).toBe(
      w.admin.membershipId,
    );
  });

  it("lets an owning Member or Guest change status and dates", async () => {
    for (const owner of [w.neha, w.farah]) {
      const key = await task(w, owner);
      expect(
        await edit(owner, key, {
          statusId: w.status("Completed"),
          startDate: "2026-12-10",
          dueDate: "2026-12-10",
        }),
      ).toEqual(OK);
      expect((await rowOf(w.admin.workspaceId, key)).statusId).toBe(
        w.status("Completed"),
      );
    }
  });

  it("refuses an owner every other field, whole", async () => {
    for (const owner of [w.neha, w.farah]) {
      const key = await task(w, owner);
      const before = await everything();
      for (const forbidden of [
        { title: "A task" },
        { title: "Mine now" },
        { description: "x" },
        { ownerId: w.dev.membershipId },
        { priority: "LOW" },
        { visibility: "INTERNAL" },
      ]) {
        expect(
          await edit(owner, key, {
            statusId: w.status("Completed"),
            ...forbidden,
          }),
          JSON.stringify(forbidden),
        ).toEqual({ status: "not-allowed" });
      }
      expect(await everything()).toEqual(before);
    }
  });

  it("answers the same for a task that is not the actor's to see", async () => {
    const key = await task(w, w.neha, { clientId: w.acme.id });
    const before = await everything();
    const changes = { statusId: w.status("Completed") };
    for (const actor of [w.dev, w.farah, w.rahul, w.asha]) {
      expect(await updateTask(actor, key, 0, changes, db), actor.role).toEqual({
        status: "denied",
      });
      expect(await getTaskEdit(actor, key, db)).toBeNull();
    }
    for (const unknown of ["T-999999", "nonsense", undefined]) {
      expect(await updateTask(w.admin, unknown, 0, changes, db)).toEqual({
        status: "denied",
      });
    }
    expect(await everything()).toEqual(before);
  });

  it("never reaches another workspace's task, owner or status", async () => {
    // Both workspaces number from 1, so the same ID names different tasks.
    const theirs = await task(other, other.neha, { title: "Theirs" });
    const foreign = await rowOf(other.admin.workspaceId, theirs);
    for (let i = 0; i < 20; i++) await task(other, other.neha);
    const beyond = `T-${await db.task.count({
      where: { workspaceId: other.admin.workspaceId },
    })}`;
    expect(await getTask(w.admin, beyond, db)).toBeNull();
    expect(await getTaskEdit(w.admin, beyond, db)).toBeNull();
    expect(
      await updateTask(w.admin, beyond, 0, { title: "Taken" }, db),
    ).toEqual({ status: "denied" });

    const key = await task(w, w.neha);
    const before = await everything();
    expect(
      await edit(w.admin, key, { ownerId: other.neha.membershipId }),
    ).toMatchObject({
      status: "invalid",
      errors: { ownerId: expect.any(String) },
    });
    expect(
      await edit(w.admin, key, { statusId: other.status("Parked") }),
    ).toMatchObject({
      status: "invalid",
      errors: { statusId: expect.any(String) },
    });
    expect(await everything()).toEqual(before);
    // The data layer itself refuses too.
    expect(
      await w.data.tasks.update(foreign.id, foreign.version, {
        ...foreign,
        title: "Taken",
      }),
    ).toBe(false);
    expect(
      await db.task.findUniqueOrThrow({ where: { id: foreign.id } }),
    ).toEqual(foreign);
  });

  it("rejects a due date before the start date, saving nothing", async () => {
    const key = await task(w, w.neha, {
      startDate: "2026-12-10",
      dueDate: "2026-12-15",
    });
    const before = await everything();
    for (const changes of [
      { startDate: "2026-12-15", dueDate: "2026-12-10" },
      // Against the date already saved.
      { startDate: "2026-12-16" },
      { dueDate: "2026-12-09" },
    ]) {
      for (const actor of [w.admin, w.neha]) {
        expect(
          await edit(actor, key, {
            ...changes,
            statusId: w.status("Completed"),
          }),
        ).toEqual({
          status: "invalid",
          errors: { dueDate: "Due date cannot be before the start date." },
        });
      }
    }
    expect(await everything()).toEqual(before);
  });

  it("shares only a task that has a client", async () => {
    const key = await task(w, w.neha);
    expect(await edit(w.admin, key, { visibility: "SHARED" })).toMatchObject({
      status: "invalid",
      errors: { visibility: expect.any(String) },
    });
  });

  it("gives a task only to someone who could see it", async () => {
    const key = await task(w, w.neha, { clientId: w.acme.id });
    const internal = await task(w, w.neha);
    const gone = await person(w.admin.workspaceId, "MEMBER", "Gone");
    await db.membership.update({
      where: { id: gone.membershipId },
      data: { deactivatedAt: new Date() },
    });
    const before = await everything();
    for (const [target, owner] of [
      [key, w.rahul],
      [key, w.asha],
      [key, gone],
      [internal, w.arjun],
    ] as const) {
      expect(
        await edit(w.admin, target, { ownerId: owner.membershipId }),
      ).toMatchObject({ status: "invalid" });
    }
    expect(
      await edit(w.admin, key, { ownerId: "" }),
    ).toMatchObject({ status: "invalid" });
    expect(await everything()).toEqual(before);

    const form = await getTaskEdit(w.arjun, key, db);
    if (form?.status !== "ok") throw new Error("no form");
    const labels = form.owners.map((owner) => owner.label);
    expect(labels).toContain("Farah (Guest)");
    for (const absent of ["Rahul", "Asha", "Gone"]) {
      expect(labels).not.toContain(absent);
    }
  });

  it("keeps a deactivated owner while other fields change", async () => {
    const leaver = await person(w.admin.workspaceId, "MEMBER", "Vikram");
    const key = await task(w, leaver);
    await db.membership.update({
      where: { id: leaver.membershipId },
      data: { deactivatedAt: new Date() },
    });
    expect(await getTask(w.admin, key, db)).toMatchObject({
      owner: "Vikram",
      ownerDeactivated: true,
    });
    const form = await getTaskEdit(w.admin, key, db);
    if (form?.status !== "ok") throw new Error("no form");
    expect(form.owners.map((o) => o.label)).toContain("Vikram (deactivated)");
    expect(
      await edit(w.admin, key, {
        ownerId: leaver.membershipId,
        title: "Still theirs",
      }),
    ).toEqual(OK);
    // And someone deactivated cannot act.
    expect(await edit(leaver, key, { dueDate: "2026-12-20" })).toEqual({
      status: "denied",
    });
  });

  it("refuses a Manager whose assignment or role went meanwhile", async () => {
    const { a } = await world();
    const key = await task(a, a.neha, { clientId: a.acme.id });
    await a.data.clients.removeManagers(a.acme.id, [a.arjun.membershipId]);
    expect(await edit(a.arjun, key, { title: "Late" })).toEqual({
      status: "denied",
    });
    await db.membership.update({
      where: { id: a.rahul.membershipId },
      data: { role: "MEMBER" },
    });
    expect(await edit(a.rahul, key, { title: "Late" })).toEqual({
      status: "denied",
    });
  });

  it("does not let a stale form overwrite a newer change", async () => {
    const key = await task(w, w.neha);
    const form = await getTaskEdit(w.neha, key, db);
    if (form?.status !== "ok") throw new Error("no form");
    expect(await edit(w.admin, key, { title: "Newer" })).toEqual(OK);
    const before = await everything();
    expect(
      await updateTask(
        w.neha,
        key,
        form.version,
        { statusId: w.status("Parked") },
        db,
      ),
    ).toEqual({ status: "conflict" });
    expect(await everything()).toEqual(before);
  });

  it("lets only one of several edits made at once win", async () => {
    const key = await task(w, w.neha);
    const { id, version } = await rowOf(w.admin.workspaceId, key);
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        updateTask(w.admin, key, version, { title: `Edit ${i}` }, db),
      ),
    );
    expect(results.filter((r) => r.status === "ok")).toHaveLength(1);
    expect(results.filter((r) => r.status === "conflict")).toHaveLength(5);
    const logged = await w.data.activity.listFor("task", id);
    expect(logged.filter((e) => e.oldValue === "A task")).toHaveLength(1);
  });

  it("does not deadlock with creation under way", async () => {
    const { a } = await world();
    const key = await task(a, a.neha, { clientId: a.acme.id });
    const results = await Promise.allSettled([
      ...Array.from({ length: 10 }, () =>
        task(a, a.arjun, { clientId: a.acme.id }),
      ),
      ...Array.from({ length: 10 }, () =>
        edit(a.arjun, key, { ownerId: a.arjun.membershipId }),
      ),
    ]);
    expect(results.filter((r) => r.status === "rejected")).toEqual([]);
  });

  it("saves nothing if the log cannot be written", async () => {
    const key = await task(w, w.neha);
    const before = await everything();
    await db.$executeRawUnsafe(
      `ALTER TABLE activity_entries ADD CONSTRAINT refuse_all CHECK (false) NOT VALID`,
    );
    try {
      await expect(edit(w.admin, key, { title: "Unlogged" })).rejects.toThrow();
    } finally {
      await db.$executeRawUnsafe(
        `ALTER TABLE activity_entries DROP CONSTRAINT refuse_all`,
      );
    }
    expect(await everything()).toEqual(before);
  });

  it("throws on values no form could send", async () => {
    const key = await task(w, w.neha);
    for (const [version, input] of [
      [0, { title: 5 }],
      ["0", { title: "x" }],
      [0, { priority: "SOON" }],
    ] as const) {
      await expect(
        updateTask(w.admin, key, version, input, db),
      ).rejects.toThrow(TypeError);
    }
  });

  it("ignores what cannot be changed", async () => {
    const key = await task(w, w.neha, { clientId: w.acme.id });
    const before = await everything();
    expect(
      await edit(w.admin, key, {
        clientId: w.north.id,
        projectId: "x",
        number: 99,
        assignedById: w.dev.membershipId,
        workspaceId: other.admin.workspaceId,
      }),
    ).toEqual(OK);
    expect(await everything()).toEqual(before);
  });
});

describe("the task list", () => {
  let w: World;
  let other: World;
  const keys = (list: { rows: { key: string }[] } | null) =>
    list!.rows.map((row) => row.key);
  /** T-n numbers from `from` to `to`, in that direction. */
  const range = (from: number, to: number) =>
    Array.from(
      { length: Math.abs(to - from) + 1 },
      (_, i) => `T-${from + (from < to ? i : -i)}`,
    );

  beforeAll(async () => {
    ({ a: w, b: other } = await world());
    // T-1 to T-60: due on successive days. T-61 to T-63: no due date.
    for (let n = 1; n <= 63; n++) {
      const due = new Date(Date.UTC(2026, 11, n)).toISOString().slice(0, 10);
      await task(
        w,
        n % 10 === 0 ? w.farah : n % 5 === 0 ? w.neha : w.admin,
        {
          title: `Task ${n}`,
          dueDate: n > 60 ? "" : due,
          clientId: n <= 30 ? w.acme.id : n <= 50 ? w.north.id : "",
        },
      );
    }
    await task(other, other.neha, { title: "Elsewhere" });
  });

  it("shows an Admin everything, a page at a time, soonest first", async () => {
    const first = (await listTasks(w.admin, {}, db))!;
    expect(first).toMatchObject({ page: 1, pages: 3, total: 63 });
    expect(keys(first)).toEqual(range(1, 25));
    expect(first.rows[0]).toEqual({
      key: "T-1",
      title: "Task 1",
      version: 0,
      client: "Acme Retail",
      project: null,
      owner: expect.any(String),
      assignedBy: expect.any(String),
      status: { name: "Not started", category: "NOT_STARTED" },
      priority: "MEDIUM",
      due: "1 Dec",
      watching: false,
      approval: "NONE",
      tags: [],
    });
    expect(keys(await listTasks(w.admin, { page: 2 }, db))).toEqual(
      range(26, 50),
    );
    const last = await listTasks(w.admin, { page: "3" }, db);
    expect(keys(last)).toEqual(range(51, 63));
    expect(last!.rows.at(-1)!.due).toBeNull();
    // Past the end is the last page.
    expect(keys(await listTasks(w.admin, { page: 40 }, db))).toEqual(
      keys(last),
    );
  });

  it("sorts latest first with undated tasks still last", async () => {
    const query = (page: number) => ({ page, order: "latest" });
    expect(keys(await listTasks(w.admin, query(1), db))).toEqual(range(60, 36));
    expect(keys(await listTasks(w.admin, query(3), db))).toEqual([
      ...range(10, 1),
      ...range(63, 61),
    ]);
  });

  it("shows a Manager only their clients' tasks", async () => {
    expect(await listTasks(w.arjun, {}, db)).toMatchObject({ total: 30 });
    expect(keys(await listTasks(w.rahul, {}, db))).toEqual(range(31, 50).slice(0, 20));
  });

  it("shows a Member or Guest only their own", async () => {
    expect(keys(await listTasks(w.neha, {}, db))).toEqual([
      "T-5",
      "T-15",
      "T-25",
      "T-35",
      "T-45",
      "T-55",
    ]);
    expect(await listTasks(w.farah, {}, db)).toMatchObject({ total: 6 });
    expect(await listTasks(w.dev, {}, db)).toMatchObject({
      total: 0,
      rows: [],
    });
  });

  it("shows a Client user and a Manager of nothing no tasks", async () => {
    expect(await listTasks(w.asha, {}, db)).toBeNull();
    const idle = await person(w.admin.workspaceId, "MANAGER", "Idle");
    expect(await listTasks(idle, {}, db)).toMatchObject({ total: 0 });
  });

  it("never holds another workspace's tasks", async () => {
    expect(await listTasks(other.admin, {}, db)).toMatchObject({ total: 1 });
    expect(await listTasks(other.neha, {}, db)).toMatchObject({ total: 1 });
    // Another workspace's ids narrow to nothing.
    expect(
      await w.data.tasks.count({ ownerId: other.neha.membershipId }),
    ).toBe(0);
    expect(
      await w.data.tasks.page(
        { clientIds: [other.acme.id] },
        { latestFirst: false, skip: 0, take: 25 },
      ),
    ).toEqual([]);
  });
});
