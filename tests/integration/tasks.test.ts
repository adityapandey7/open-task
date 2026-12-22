// S14 and S15: the activity log, creating tasks and what owning one reveals.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { TaskInput } from "../../src/lib/task";
import {
  forWorkspace,
  NotFoundError,
  TenantGuardError,
} from "../../src/server/data";
import { withTenantGuard } from "../../src/server/data/guard";
import { createDbClient } from "../../src/server/db";
import { recordChanges } from "../../src/server/work/activity";
import type { WorkActor } from "../../src/server/work/actor";
import { getClient, listClients } from "../../src/server/work/clients";
import {
  getProject,
  listClientProjects,
  listProjects,
} from "../../src/server/work/projects";
import { workspaceStatuses } from "../../src/server/work/statuses";
import {
  createTask,
  getTask,
  getTaskForm,
  mayCreateTask,
} from "../../src/server/work/tasks";
import { companyFor } from "../support/client-user";
import { seedTwoWorkspaces } from "../support/isolation";
import {
  createMigratedDatabase,
  databaseUrl,
  dropDatabase,
  randomDatabaseName,
} from "../support/test-database";

// Its own database: other test files compare every membership while they run.
const configured = inject("configuredDatabaseUrl");
const url = databaseUrl(configured, randomDatabaseName("test"));
const db = createDbClient(url);
const guarded = withTenantGuard(db);
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
});

type Role = WorkActor["role"];

async function person(
  workspaceId: string,
  role: Role,
  name: string = role,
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

/** Two workspaces, each with people, two clients and a project each. */
async function world() {
  const seeded = await seedTwoWorkspaces(db);
  const build = async ({ workspaceId, membershipId }: typeof seeded.a) => {
    const admin: WorkActor = { workspaceId, membershipId, role: "ADMIN" };
    const arjun = await person(workspaceId, "MANAGER", "Arjun");
    const rahul = await person(workspaceId, "MANAGER", "Rahul");
    const neha = await person(workspaceId, "MEMBER", "Neha");
    const farah = await person(workspaceId, "GUEST", "Farah");
    const data = forWorkspace(admin, db);
    const acme = await data.clients.create("Acme Retail");
    await data.clients.addManagers(acme.id, [arjun.membershipId]);
    const north = await data.clients.create("Northstar Clinics");
    await data.clients.addManagers(north.id, [rahul.membershipId]);
    // After the clients: a client user belongs to one of them.
    const clientUser = await person(workspaceId, "CLIENT", "Asha");
    const launch = await data.projects.create(acme.id, "Store launch");
    const social = await data.projects.create(acme.id, "Social media");
    const camp = await data.projects.create(north.id, "Health camp");
    const statuses = await workspaceStatuses(data);
    return {
      admin,
      arjun,
      rahul,
      neha,
      farah,
      clientUser,
      data,
      acme,
      north,
      launch,
      social,
      camp,
      statuses,
    };
  };
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

type World = Awaited<ReturnType<typeof world>>["a"];
let a: World;
let b: World;
beforeAll(async () => {
  await createMigratedDatabase(url, configured);
  ({ a, b } = await world());
});

const input = (
  owner: WorkActor,
  changes: Partial<TaskInput> = {},
): TaskInput => ({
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
});

async function created(actor: WorkActor, values: TaskInput) {
  const result = await createTask(actor, values, db);
  if (result.status !== "ok") throw new Error(JSON.stringify(result));
  return result.key;
}

const everything = async () => ({
  tasks: await db.task.findMany({ orderBy: { id: "asc" } }),
  activity: await db.activityEntry.findMany({ orderBy: { id: "asc" } }),
  numbers: (await db.workspace.findMany({ orderBy: { id: "asc" } })).map(
    (w) => w.lastTaskNumber,
  ),
});

const taskRow = (workspaceId: string, key: string) =>
  db.task.findUniqueOrThrow({
    where: {
      workspaceId_number: { workspaceId, number: Number(key.slice(2)) },
    },
    include: { status: true },
  });

const ids = (rows: { id: string }[] | null) => rows?.map((row) => row.id);
const names = (rows: { name: string }[]) => rows.map((row) => row.name);

describe("creating a task", () => {
  it("gets one owner, who assigned it, the next ID and the defaults", async () => {
    const key = await created(
      a.admin,
      input(a.neha, {
        title: "Hamper banners",
        clientId: a.acme.id,
        projectId: a.launch.id,
        startDate: "2026-12-10",
        dueDate: "2026-12-15",
      }),
    );
    expect(key).toBe("T-1");
    const row = await taskRow(a.admin.workspaceId, key);
    expect(row).toMatchObject({
      ownerId: a.neha.membershipId,
      assignedById: a.admin.membershipId,
      visibility: "INTERNAL",
      priority: "MEDIUM",
      status: { name: "Not started", category: "NOT_STARTED" },
      startDate: new Date("2026-12-10T00:00:00Z"),
      dueDate: new Date("2026-12-15T00:00:00Z"),
    });
    expect(await created(a.admin, input(a.admin))).toBe("T-2");
    // Each workspace counts for itself.
    expect(await created(b.admin, input(b.admin))).toBe("T-1");
  });

  it("logs every field that was set, with who, when and where from", async () => {
    const key = await created(
      a.arjun,
      input(a.neha, { clientId: a.acme.id, description: "Three sizes." }),
    );
    const { id, createdAt } = await taskRow(a.admin.workspaceId, key);
    const entries = await a.data.activity.listFor("task", id);

    for (const entry of entries) {
      expect(entry).toMatchObject({
        actorId: a.arjun.membershipId,
        source: "APP",
        oldValue: null,
      });
      expect(Math.abs(+entry.createdAt - +createdAt)).toBeLessThan(5_000);
    }
    // Newest first, so the first field written comes last.
    expect(
      Object.fromEntries(entries.map((e) => [e.field, e.newValue])),
    ).toEqual({
      created: key,
      title: "A task",
      description: "Three sizes.",
      client: "Acme Retail",
      owner: a.neha.membershipId,
      assignedBy: a.arjun.membershipId,
      status: "Not started",
      priority: "MEDIUM",
      visibility: "INTERNAL",
    });
    expect(entries.at(-1)?.field).toBe("created");
  });

  it("gives different numbers to tasks created at once", async () => {
    const keys = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        created(a.admin, input(i % 2 ? a.neha : a.farah)),
      ),
    );
    expect(new Set(keys).size).toBe(8);
  });

  it("seeds the statuses once, even if asked for at once", async () => {
    const { a: fresh } = await world();
    await db.taskStatus.deleteMany({
      where: { workspaceId: fresh.admin.workspaceId },
    });
    await Promise.all([
      getTaskForm(fresh.admin, db),
      getTaskForm(fresh.admin, db),
      createTask(fresh.admin, input(fresh.admin), db),
    ]);
    expect(await fresh.data.statuses.list()).toHaveLength(7);
  });

  it("uses a chosen status, and refuses another workspace's", async () => {
    const parked = a.statuses.find((s) => s.name === "Parked")!;
    const key = await created(a.admin, input(a.admin, { statusId: parked.id }));
    expect((await taskRow(a.admin.workspaceId, key)).statusId).toBe(parked.id);

    const before = await everything();
    expect(
      await createTask(
        a.admin,
        input(a.admin, { statusId: b.statuses[0].id }),
        db,
      ),
    ).toMatchObject({ status: "invalid", errors: { statusId: expect.any(String) } });
    expect(await everything()).toEqual(before);
  });
});

describe("what may be chosen", () => {
  it("offers an Admin everything but Client users and deactivated people", async () => {
    const gone = await person(a.admin.workspaceId, "MEMBER", "Gone");
    await db.membership.update({
      where: { id: gone.membershipId },
      data: { deactivatedAt: new Date() },
    });
    const form = await getTaskForm(a.admin, db);
    if (form.status !== "ok") throw new Error(form.status);
    expect(names(form.clients)).toEqual(["Acme Retail", "Northstar Clinics"]);
    // In the order they joined; the first is the workspace's Admin.
    expect(form.owners[0].id).toBe(a.admin.membershipId);
    expect(names(form.owners.slice(1))).toEqual([
      "Arjun",
      "Rahul",
      "Neha",
      "Farah",
    ]);
    expect(form.owners.find((o) => o.name === "Arjun")?.clientIds).toEqual([
      a.acme.id,
    ]);
    expect(form).toMatchObject({ clientRequired: false, ownerFixed: false });
    expect(names(form.statuses)).toHaveLength(7);
  });

  it("offers a Manager only assigned clients and who could own there", async () => {
    const form = await getTaskForm(a.arjun, db);
    if (form.status !== "ok") throw new Error(form.status);
    expect(ids(form.clients)).toEqual([a.acme.id]);
    expect(ids(form.projects)).toEqual([a.social.id, a.launch.id]);
    expect(ids(form.owners)).not.toContain(a.rahul.membershipId);
    expect(form.clientRequired).toBe(true);
  });

  it("tells a Manager with no client that there is nothing to choose", async () => {
    const idle = await person(a.admin.workspaceId, "MANAGER", "Idle");
    expect(await getTaskForm(idle, db)).toEqual({ status: "no-clients" });
    expect(await mayCreateTask(idle, db)).toBe(false);
    expect(await mayCreateTask(a.arjun, db)).toBe(true);
  });

  it("is denied to a Guest and a Client user, changing nothing", async () => {
    const before = await everything();
    for (const actor of [a.farah, a.clientUser]) {
      expect(await getTaskForm(actor, db)).toEqual({ status: "denied" });
      expect(await mayCreateTask(actor, db)).toBe(false);
      expect(await createTask(actor, input(actor), db)).toEqual({
        status: "denied",
      });
    }
    expect(await everything()).toEqual(before);
  });

  it("refuses an owner who may not have the task", async () => {
    const gone = await person(a.admin.workspaceId, "MEMBER", "Gone");
    await db.membership.update({
      where: { id: gone.membershipId },
      data: { deactivatedAt: new Date() },
    });
    const before = await everything();
    const owners = [
      gone.membershipId,
      a.clientUser.membershipId,
      b.neha.membershipId,
      a.rahul.membershipId, // not assigned to Acme
      "",
      "no-such-id",
      "x\u0000",
    ];
    for (const ownerId of owners) {
      expect(
        await createTask(
          a.admin,
          input(a.admin, { clientId: a.acme.id, ownerId }),
          db,
        ),
        ownerId,
      ).toEqual({
        status: "invalid",
        errors: {
          ownerId:
            "This person can no longer be given this task. Choose someone else.",
        },
      });
    }
    // No Manager may own client-less work.
    expect(await createTask(a.admin, input(a.arjun), db)).toMatchObject({
      status: "invalid",
      errors: { ownerId: expect.any(String) },
    });
    expect(await everything()).toEqual(before);
  });

  it("keeps a project to its own client", async () => {
    const before = await everything();
    for (const [clientId, projectId] of [
      [a.acme.id, a.camp.id],
      ["", a.launch.id],
      [a.acme.id, b.launch.id],
      [a.acme.id, "no-such-id"],
    ]) {
      expect(
        await createTask(
          a.admin,
          input(a.admin, { clientId, projectId }),
          db,
        ),
      ).toMatchObject({
        status: "invalid",
        errors: { projectId: expect.any(String) },
      });
    }
    expect(await everything()).toEqual(before);
  });

  it("keeps a Manager to assigned clients, and requires one", async () => {
    const before = await everything();
    expect(await createTask(a.arjun, input(a.neha), db)).toEqual({
      status: "invalid",
      errors: { clientId: "Choose a client." },
    });
    for (const clientId of [a.north.id, b.acme.id, "no-such-id"]) {
      expect(
        await createTask(a.arjun, input(a.neha, { clientId }), db),
      ).toMatchObject({
        status: "invalid",
        errors: { clientId: expect.any(String) },
      });
    }
    expect(await everything()).toEqual(before);
    await created(a.arjun, input(a.arjun, { clientId: a.acme.id }));
  });

  it("refuses a Manager whose assignment or role went meanwhile", async () => {
    const { a: w } = await world();
    const values = input(w.arjun, { clientId: w.acme.id });
    await w.data.clients.removeManagers(w.acme.id, [w.arjun.membershipId]);
    expect(await createTask(w.arjun, values, db)).toMatchObject({
      status: "invalid",
      errors: { clientId: expect.any(String) },
    });
    // The session's role is stale: they were demoted or deactivated.
    for (const data of [{ role: "MEMBER" as const }, { deactivatedAt: new Date() }]) {
      await db.membership.update({
        where: { id: w.rahul.membershipId },
        data,
      });
      expect(
        await createTask(
          w.rahul,
          input(w.neha, { clientId: w.north.id }),
          db,
        ),
      ).toEqual({ status: "denied" });
    }
    expect(
      await db.task.count({ where: { workspaceId: w.admin.workspaceId } }),
    ).toBe(0);
  });

  it("does not let a removal that is under way be overtaken", async () => {
    const { a: w } = await world();
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let removed!: () => void;
    const started = new Promise<void>((resolve) => (removed = resolve));
    // Removes the assignment, and commits only after the creation has begun.
    const removal = w.data.transaction(async (tx) => {
      await tx.clients.removeManagers(w.acme.id, [w.arjun.membershipId]);
      removed();
      await released;
    });
    await started;
    const creation = createTask(
      w.arjun,
      input(w.neha, { clientId: w.acme.id }),
      db,
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    release();
    await removal;
    expect(await creation).toMatchObject({
      status: "invalid",
      errors: { clientId: expect.any(String) },
    });
  });

  it("rolls the task back if its log cannot be written", async () => {
    const { a: w } = await world();
    await db.$executeRawUnsafe(
      `ALTER TABLE activity_entries ADD CONSTRAINT refuse CHECK (new_value <> 'Unloggable') NOT VALID`,
    );
    try {
      await expect(
        createTask(w.admin, input(w.admin, { title: "Unloggable" }), db),
      ).rejects.toThrow();
    } finally {
      await db.$executeRawUnsafe(
        `ALTER TABLE activity_entries DROP CONSTRAINT refuse`,
      );
    }
    expect(
      await db.task.count({ where: { workspaceId: w.admin.workspaceId } }),
    ).toBe(0);
    // The number was given back.
    expect(await created(w.admin, input(w.admin))).toBe("T-1");
  });
});

describe("a Member", () => {
  let w: World;
  beforeAll(async () => {
    ({ a: w } = await world());
  });

  it("sees no client or project before owning a task", async () => {
    expect(await listClients(w.neha, db)).toEqual([]);
    expect(await listProjects(w.neha, db)).toEqual([]);
    expect(await getClient(w.neha, w.acme.id, db)).toBeNull();
    const form = await getTaskForm(w.neha, db);
    expect(form).toMatchObject({
      status: "ok",
      clients: [],
      projects: [],
      ownerFixed: true,
      noClientsYet: false,
    });
    const before = await everything();
    expect(
      await createTask(w.neha, input(w.neha, { clientId: w.acme.id }), db),
    ).toMatchObject({
      status: "invalid",
      errors: { clientId: expect.any(String) },
    });
    expect(await everything()).toEqual(before);
  });

  it("can only be the owner", async () => {
    const before = await everything();
    for (const owner of [w.admin, w.farah]) {
      expect(await createTask(w.neha, input(owner), db)).toMatchObject({
        status: "invalid",
        errors: { ownerId: expect.any(String) },
      });
    }
    expect(await everything()).toEqual(before);
    await created(w.neha, input(w.neha));
  });

  it("then sees exactly the clients and projects of their tasks", async () => {
    await created(
      w.admin,
      input(w.neha, { clientId: w.acme.id, projectId: w.launch.id }),
    );
    expect(ids(await listClients(w.neha, db))).toEqual([w.acme.id]);
    expect(ids(await listProjects(w.neha, db))).toEqual([w.launch.id]);
    expect(await getClient(w.neha, w.acme.id, db)).not.toBeNull();
    expect(await getClient(w.neha, w.north.id, db)).toBeNull();
    expect(await getProject(w.neha, w.launch.id, db)).toMatchObject({
      canOpenClient: true,
    });
    expect(await getProject(w.neha, w.social.id, db)).toBeNull();
    expect(ids(await listClientProjects(w.neha, w.acme.id, db))).toEqual([
      w.launch.id,
    ]);
    const form = await getTaskForm(w.neha, db);
    expect(form).toMatchObject({
      clients: [{ id: w.acme.id }],
      projects: [{ id: w.launch.id }],
    });

    const before = await everything();
    expect(
      await createTask(
        w.neha,
        input(w.neha, { clientId: w.acme.id, projectId: w.social.id }),
        db,
      ),
    ).toMatchObject({
      status: "invalid",
      errors: { projectId: expect.any(String) },
    });
    expect(await everything()).toEqual(before);
    await created(
      w.neha,
      input(w.neha, { clientId: w.acme.id, projectId: w.launch.id }),
    );
  });
});

describe("seeing a task", () => {
  let w: World;
  let ofAcme: string;
  beforeAll(async () => {
    ({ a: w } = await world());
    ofAcme = await created(
      w.admin,
      input(w.farah, { clientId: w.acme.id, dueDate: "2026-12-15" }),
    );
  });

  it("is open to the Admin, the client's Manager and the owner", async () => {
    for (const actor of [w.admin, w.arjun, w.farah]) {
      expect(await getTask(actor, ofAcme, db)).toMatchObject({
        key: ofAcme,
        owner: "Farah",
        visibility: "INTERNAL",
        status: { name: "Not started" },
      });
    }
  });

  it("looks absent to everyone else", async () => {
    for (const actor of [w.rahul, w.neha, w.clientUser, b.farah]) {
      expect(await getTask(actor, ofAcme, db)).toBeNull();
    }
    for (const key of ["T-999", "T-99999999999", "nonsense", undefined]) {
      expect(await getTask(w.admin, key, db)).toBeNull();
    }
  });

  it("is not a former Manager's through ownership", async () => {
    const key = await created(w.arjun, input(w.arjun, { clientId: w.acme.id }));
    await w.data.clients.removeManagers(w.acme.id, [w.arjun.membershipId]);
    expect(await getTask(w.arjun, key, db)).toBeNull();
    expect(await listClients(w.arjun, db)).toEqual([]);
  });
});

describe("tenant isolation and the database's own rules", () => {
  let taskId: string;
  beforeAll(async () => {
    const key = await created(b.admin, input(b.neha, { clientId: b.acme.id }));
    taskId = (await taskRow(b.admin.workspaceId, key)).id;
  });

  it("reads and writes nothing of another workspace", async () => {
    const before = await everything();
    const row = await db.task.findUniqueOrThrow({ where: { id: taskId } });
    const mine = await a.data.tasks.findByNumber(row.number);
    expect(mine?.id).not.toBe(taskId);
    expect(await a.data.tasks.isOwner(b.neha.membershipId)).toBe(false);
    expect(ids(await a.data.clients.listWithTasksOwnedBy(b.neha.membershipId))).toEqual([]);
    expect(await a.data.projects.listWithTasksOwnedBy(b.neha.membershipId)).toEqual([]);
    expect(await a.data.members.hold(b.neha.membershipId)).toBeNull();
    expect(
      await a.data.clients.holdManager(b.acme.id, b.arjun.membershipId),
    ).toBe(false);
    expect(ids(await a.data.statuses.list())).not.toContain(b.statuses[0].id);
    expect(await a.data.activity.listFor("task", taskId)).toEqual([]);
    await expect(
      a.data.activity.append([
        {
          entityType: "task",
          entityId: taskId,
          actorId: b.admin.membershipId,
          source: "APP",
          field: "title",
          oldValue: null,
          newValue: "x",
        },
      ]),
    ).rejects.toThrow(NotFoundError);
    expect(await everything()).toEqual(before);
  });

  it("is guarded on every new model", async () => {
    for (const call of [
      () => guarded.task.findMany(),
      () => guarded.taskStatus.findMany(),
      () => guarded.activityEntry.findMany(),
    ]) {
      await expect(call()).rejects.toThrow(TenantGuardError);
    }
  });

  it("refuses links across workspaces and impossible tasks", async () => {
    const base = {
      workspaceId: a.admin.workspaceId,
      number: 5_000,
      title: "Direct",
      ownerId: a.admin.membershipId,
      assignedById: a.admin.membershipId,
      statusId: a.statuses[0].id,
    };
    for (const wrong of [
      { ownerId: b.neha.membershipId },
      { assignedById: b.neha.membershipId },
      { statusId: b.statuses[0].id },
      { clientId: b.acme.id },
      { clientId: a.acme.id, projectId: a.camp.id },
      { projectId: a.launch.id },
      { visibility: "SHARED" as const },
      { title: " " },
      {
        startDate: new Date("2026-12-15"),
        dueDate: new Date("2026-12-10"),
      },
    ]) {
      await expect(
        db.task.create({ data: { ...base, ...wrong } }),
        JSON.stringify(wrong),
      ).rejects.toThrow();
    }
  });

  it("never changes or deletes an activity entry", async () => {
    const data = forWorkspace(b.admin, db);
    await recordChanges(
      data,
      { actorId: b.admin.membershipId, source: "EMAIL" },
      { entityType: "task", entityId: taskId },
      [{ field: "status", oldValue: "Not started", newValue: "Completed" }],
    );
    const [entry] = await data.activity.listFor("task", taskId);
    expect(entry).toMatchObject({
      source: "EMAIL",
      oldValue: "Not started",
      newValue: "Completed",
    });
    expect(Object.keys(data.activity).sort()).toEqual([
      "append",
      "firstAt",
      // A read (E10 S85): the newest entry of a field.
      "latestOf",
      "listFor",
      // A read (S39); still no way to change or delete an entry.
      "portalFeed",
    ]);

    const where = { id: entry.id, workspaceId: b.admin.workspaceId };
    for (const call of [
      () => guarded.activityEntry.update({ where, data: { newValue: "x" } }),
      () => guarded.activityEntry.deleteMany({ where }),
    ]) {
      await expect(call()).rejects.toThrow(TenantGuardError);
    }
    // Even without the data layer, the database refuses.
    for (const call of [
      () => db.activityEntry.update({ where, data: { newValue: "x" } }),
      () => db.activityEntry.delete({ where }),
      () => db.$executeRawUnsafe("TRUNCATE activity_entries"),
    ]) {
      await expect(call()).rejects.toThrow(/append-only/);
    }
    expect((await data.activity.listFor("task", taskId))[0]).toEqual(entry);
  });
});

describe("hostile input", () => {
  let w: World;
  beforeAll(async () => {
    ({ a: w } = await world());
  });

  it("ignores fields the form does not send", async () => {
    const key = await createTask(
      w.neha,
      {
        ...input(w.neha),
        visibility: "SHARED",
        assignedById: w.admin.membershipId,
        number: 999,
        workspaceId: b.admin.workspaceId,
      },
      db,
    );
    expect(key).toEqual({ status: "ok", key: "T-1" });
    expect(await taskRow(w.admin.workspaceId, "T-1")).toMatchObject({
      visibility: "INTERNAL",
      assignedById: w.neha.membershipId,
    });
  });

  it("creates nothing from malformed values", async () => {
    const before = await everything();
    for (const wrong of [
      { priority: "CRITICAL" },
      { priority: "medium" },
      { title: "a\u0000b" },
      { title: "a\ud800" },
      { title: 7 },
      { ownerId: [w.admin.membershipId] },
      { clientId: null },
    ]) {
      await expect(
        createTask(w.admin, { ...input(w.admin), ...wrong }, db),
        JSON.stringify(wrong),
      ).rejects.toThrow(TypeError);
    }
    for (const wrong of [null, undefined, "task"]) {
      await expect(createTask(w.admin, wrong, db)).rejects.toThrow(TypeError);
    }
    for (const dueDate of ["2026-13-01", "2026-12-15T00:00:00Z", "+275760-01-01"]) {
      expect(
        await createTask(w.admin, input(w.admin, { dueDate }), db),
      ).toMatchObject({ status: "invalid", errors: { dueDate: expect.any(String) } });
    }
    for (const statusId of ["x\u0000", "Completed"]) {
      expect(
        await createTask(w.admin, input(w.admin, { statusId }), db),
      ).toMatchObject({ status: "invalid", errors: { statusId: expect.any(String) } });
    }
    expect(await everything()).toEqual(before);
  });

  it("stores text at the limits and odd characters as the database counts them", async () => {
    const title = "\u{1F600}".repeat(200);
    const description = `<script>x</script>\r\n\u0000'; DROP TABLE tasks;--\r\n${"\u{1F600}".repeat(9_900)}`;
    const key = await created(w.admin, input(w.admin, { title, description }));
    const row = await taskRow(w.admin.workspaceId, key);
    expect(row.title).toBe(title);
    expect(row.description).toContain("<script>x</script>\n'; DROP TABLE");
    for (const wrong of [
      { title: `${title}a` },
      { description: "a".repeat(10_001) },
    ]) {
      expect(await createTask(w.admin, input(w.admin, wrong), db)).toMatchObject(
        { status: "invalid" },
      );
    }
  });

  it("numbers a larger burst without gaps or repeats", async () => {
    const { a: fresh } = await world();
    const results = await Promise.allSettled(
      Array.from({ length: 40 }, () =>
        created(fresh.admin, input(fresh.admin)),
      ),
    );
    expect(results.filter((r) => r.status === "rejected")).toEqual([]);
    const numbers = (
      await db.task.findMany({
        where: { workspaceId: fresh.admin.workspaceId },
        orderBy: { number: "asc" },
      })
    ).map((task) => task.number);
    expect(numbers).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
  });
});
