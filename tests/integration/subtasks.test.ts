// E08 S64: subtasks against a real database: adding through the task path
// (own owner, status, due date, key, a notification), the database's own rules
// (one level, same client, Shared only under Shared), the completion guard on
// every path that can complete a parent, the client portal's Shared-only read,
// and the counts on lists and My Work.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { TaskInput } from "../../src/lib/task";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { getPortalSubtasks } from "../../src/server/portal/read";
import type { WorkActor } from "../../src/server/work/actor";
import { bulkUpdate } from "../../src/server/work/bulk";
import { getHistory } from "../../src/server/work/history";
import { moveCard } from "../../src/server/work/kanban";
import { getMyWork } from "../../src/server/work/my-work";
import { workspaceStatuses } from "../../src/server/work/statuses";
import {
  addSubtask,
  getSubtasks,
  type SubtaskInput,
} from "../../src/server/work/subtasks";
import { getStatusPanel, setStatus } from "../../src/server/work/task-status";
import {
  createTask,
  getTask,
  listTasks,
  updateTask,
} from "../../src/server/work/tasks";
import { addWatcher } from "../../src/server/work/watchers-tags";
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

const hex = () => randomUUID().replace(/-/g, "").slice(0, 12);

async function person(
  workspaceId: string,
  role: WorkActor["role"],
  name: string,
  clientId?: string,
): Promise<WorkActor> {
  const user = await db.user.create({
    data: { email: `${hex()}@example.test`, name },
  });
  const { id } = await db.membership.create({
    data: {
      workspaceId,
      userId: user.id,
      role,
      clientId: clientId ?? (await companyFor(db, workspaceId, role)),
    },
  });
  return { workspaceId, membershipId: id, role, ...(clientId ? { clientId } : {}) } as WorkActor;
}

async function world() {
  const { a } = await seedTwoWorkspaces(db);
  const admin: WorkActor = {
    workspaceId: a.workspaceId,
    membershipId: a.membershipId,
    role: "ADMIN",
  };
  const arjun = await person(a.workspaceId, "MANAGER", `Arjun ${hex()}`);
  const neha = await person(a.workspaceId, "MEMBER", `Neha ${hex()}`);
  const dev = await person(a.workspaceId, "MEMBER", `Dev ${hex()}`);
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create(`Acme ${hex()}`);
  const other = await data.clients.create(`Other ${hex()}`);
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  const client = await person(a.workspaceId, "CLIENT", `Asha ${hex()}`, acme.id);
  const statuses = await workspaceStatuses(data);
  const id = (name: string) => statuses.find((s) => s.name === name)!.id;
  return { admin, arjun, neha, dev, acme, other, client, data, id };
}
type World = Awaited<ReturnType<typeof world>>;

async function parent(w: World, changes: Partial<TaskInput> = {}) {
  const result = await createTask(
    w.admin,
    {
      title: `Parent ${hex()}`,
      description: "",
      clientId: w.acme.id,
      projectId: "",
      ownerId: w.neha.membershipId,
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

const input = (w: World, changes: Partial<SubtaskInput> = {}): SubtaskInput => ({
  title: `Sub ${hex()}`,
  ownerId: w.dev.membershipId,
  statusId: "",
  dueDate: "",
  visibility: "INTERNAL",
  ...changes,
});

async function sub(
  w: World,
  key: string,
  changes: Partial<SubtaskInput> = {},
  who: WorkActor = w.admin,
) {
  const result = await addSubtask(who, key, input(w, changes), db);
  if (result.status !== "ok") throw new Error(JSON.stringify(result));
  return result.key;
}

const share = (key: string, workspaceId: string) =>
  db.task.update({
    where: { workspaceId_number: { workspaceId, number: Number(key.slice(2)) } },
    data: { visibility: "SHARED" },
  });

async function versionOf(w: World, key: string) {
  return (await getStatusPanel(w.admin, key, db))!.version;
}

async function status(w: World, key: string) {
  return (await getTask(w.admin, key, db))!.status.name;
}

describe("adding a subtask", () => {
  it("makes a real task with its own owner, status, due date and key", async () => {
    const w = await world();
    const key = await parent(w);
    const first = await sub(w, key, {
      dueDate: "2026-12-30",
      statusId: w.id("In progress"),
    });
    expect(first).not.toBe(key);
    const task = (await getTask(w.admin, first, db))!;
    expect(task.owner).toContain("Dev");
    expect(task.status.name).toBe("In progress");
    expect(task.dueDate?.toISOString().slice(0, 10)).toBe("2026-12-30");
    expect(task.client?.name).toBe(w.acme.name);
    expect(task.visibility).toBe("INTERNAL");
    expect(task.parent?.key).toBe(key);
    // It is in the workspace's own list, with the marker.
    const rows = (await listTasks(w.admin, {}, db))!;
    const row = rows.rows.find((one) => one.key === first);
    expect(row?.parentKey).toBe(key);
    expect(rows.rows.find((one) => one.key === key)?.subtasks).toEqual({
      done: 0,
      total: 1,
    });
  });

  it("tells the new owner as it does for any assigned task", async () => {
    const w = await world();
    const key = await parent(w);
    const made = await sub(w, key);
    const told = await db.notification.findMany({
      where: {
        workspaceId: w.admin.workspaceId,
        recipientId: w.dev.membershipId,
        event: "ASSIGNED",
      },
      include: { task: { select: { number: true } } },
    });
    expect(told.map((row) => `T-${row.task?.number}`)).toContain(made);
  });

  it("starts Internal under a Shared parent and may be Shared there", async () => {
    const w = await world();
    const key = await parent(w, { });
    await share(key, w.admin.workspaceId);
    const internal = await sub(w, key);
    const shared = await sub(w, key, { visibility: "SHARED" });
    expect((await getTask(w.admin, internal, db))!.visibility).toBe("INTERNAL");
    expect((await getTask(w.admin, shared, db))!.visibility).toBe("SHARED");
  });

  it("refuses a Shared subtask under an Internal parent, with the reason", async () => {
    const w = await world();
    const key = await parent(w);
    const result = await addSubtask(w.admin, key, input(w, { visibility: "SHARED" }), db);
    expect(result).toMatchObject({ status: "invalid" });
    expect(result.status === "invalid" && result.errors.visibility).toMatch(
      /parent is Internal/,
    );
  });

  it("asks for a title and one owner", async () => {
    const w = await world();
    const key = await parent(w);
    const result = await addSubtask(w.admin, key, input(w, { title: " ", ownerId: "" }), db);
    expect(result).toMatchObject({
      status: "invalid",
      errors: { title: expect.any(String), ownerId: "Choose one owner." },
    });
  });

  it("refuses a subtask of a subtask", async () => {
    const w = await world();
    const key = await parent(w);
    const child = await sub(w, key);
    expect(await addSubtask(w.admin, child, input(w), db)).toEqual({
      status: "is-subtask",
    });
    const view = await getSubtasks(w.admin, child, db);
    expect(view).toMatchObject({ parentKey: key, canAdd: false, total: 0 });
  });

  it("lets whoever can edit the parent add, and others only read", async () => {
    const w = await world();
    const key = await parent(w);
    // The task owner (a Member) can add, but only to themselves.
    const mine = await sub(w, key, { ownerId: w.neha.membershipId }, w.neha);
    expect(mine).toMatch(/^T-\d+$/);
    expect(
      await addSubtask(w.neha, key, input(w, { ownerId: w.dev.membershipId }), db),
    ).toMatchObject({ status: "invalid" });
    // Another Member who watches the task sees the panel but may not add.
    expect(await getSubtasks(w.dev, key, db)).toBeNull();
    await addWatcher(w.admin, key, w.dev.membershipId, db);
    const view = await getSubtasks(w.dev, key, db);
    expect(view?.canAdd).toBe(false);
    expect(await addSubtask(w.dev, key, input(w), db)).toEqual({ status: "denied" });
    // The assigned Manager may.
    expect(await sub(w, key, {}, w.arjun)).toMatch(/^T-\d+$/);
    // A client user has no panel and cannot add.
    expect(await getSubtasks(w.client, key, db)).toBeNull();
    expect(await addSubtask(w.client, key, input(w), db)).toEqual({ status: "denied" });
  });

  it("logs the subtask on both tasks", async () => {
    const w = await world();
    const key = await parent(w);
    const made = await sub(w, key);
    const onParent = await getHistory(w.admin, key, undefined, db);
    const onChild = await getHistory(w.admin, made, undefined, db);
    expect(JSON.stringify(onParent)).toContain(made);
    expect(JSON.stringify(onChild)).toContain(key);
  });
});

describe("the database's own rules", () => {
  const raw = (workspaceId: string, number: number) => ({
    workspaceId_number: { workspaceId, number },
  });
  const idOf = async (w: World, key: string) =>
    (await db.task.findUniqueOrThrow({
      where: raw(w.admin.workspaceId, Number(key.slice(2))),
    })).id;
  const setParent = async (w: World, key: string, parentKey: string | null) =>
    db.task.update({
      where: raw(w.admin.workspaceId, Number(key.slice(2))),
      data: { parentId: parentKey === null ? null : await idOf(w, parentKey) },
    });

  it("allows one level only, both ways", async () => {
    const w = await world();
    const top = await parent(w);
    const mid = await parent(w);
    const low = await parent(w);
    await setParent(w, mid, top);
    // A subtask cannot get a subtask, and a parent cannot become a subtask.
    await expect(setParent(w, low, mid)).rejects.toThrow();
    await expect(setParent(w, top, low)).rejects.toThrow();
    await expect(setParent(w, top, top)).rejects.toThrow();
    // Re-parenting a subtask elsewhere is fine.
    await setParent(w, mid, low);
    await setParent(w, mid, null);
  });

  it("keeps a subtask with its parent's client", async () => {
    const w = await world();
    const top = await parent(w);
    const elsewhere = await parent(w, { clientId: w.other.id });
    await expect(setParent(w, elsewhere, top)).rejects.toThrow();
    const child = await sub(w, top);
    await expect(
      db.task.update({
        where: raw(w.admin.workspaceId, Number(child.slice(2))),
        data: { clientId: w.other.id },
      }),
    ).rejects.toThrow();
    await expect(
      db.task.update({
        where: raw(w.admin.workspaceId, Number(top.slice(2))),
        data: { clientId: w.other.id },
      }),
    ).rejects.toThrow();
  });

  it("refuses Shared under an Internal parent and an Internal parent with Shared subtasks", async () => {
    const w = await world();
    const top = await parent(w);
    const child = await sub(w, top);
    await expect(share(child, w.admin.workspaceId)).rejects.toThrow();
    await share(top, w.admin.workspaceId);
    await share(child, w.admin.workspaceId);
    await expect(
      db.task.update({
        where: raw(w.admin.workspaceId, Number(top.slice(2))),
        data: { visibility: "INTERNAL" },
      }),
    ).rejects.toThrow();
  });

  it("tells the edit form which Shared subtasks stop the parent going Internal", async () => {
    const w = await world();
    const top = await parent(w);
    await share(top, w.admin.workspaceId);
    const child = await sub(w, top, { visibility: "SHARED", title: `Shared ${hex()}` });
    const current = (await getTask(w.admin, top, db))!;
    const result = await updateTask(
      w.admin,
      top,
      await versionOf(w, top),
      {
        title: current.title,
        description: "",
        clientId: w.acme.id,
        projectId: "",
        ownerId: w.neha.membershipId,
        priority: "MEDIUM",
        startDate: "",
        dueDate: "",
        visibility: "INTERNAL",
      },
      db,
    );
    expect(result).toMatchObject({ status: "invalid" });
    expect(JSON.stringify(result)).toContain(child);
  });
});

describe("completing a parent with open subtasks", () => {
  async function trio() {
    const w = await world();
    const key = await parent(w, { statusId: w.id("In progress") });
    const one = await sub(w, key, { statusId: w.id("In progress") });
    const two = await sub(w, key);
    return { w, key, one, two };
  }
  const version = versionOf;

  it("asks first and lists the open subtasks, saving nothing", async () => {
    const { w, key, one, two } = await trio();
    const result = await setStatus(w.admin, key, w.id("Completed"), await version(w, key), db);
    expect(result.status).toBe("open-subtasks");
    if (result.status !== "open-subtasks") return;
    expect(result.open.map((item) => item.key).sort()).toEqual([one, two].sort());
    expect(await status(w, key)).toBe("In progress");
  });

  it("completes on confirmation and leaves the subtasks open", async () => {
    const { w, key, one } = await trio();
    const result = await setStatus(
      w.admin,
      key,
      w.id("Completed"),
      await version(w, key),
      db,
      { confirmOpenSubtasks: true },
    );
    expect(result).toMatchObject({ status: "ok", openSubtasks: 2 });
    expect(await status(w, key)).toBe("Completed");
    expect(await status(w, one)).toBe("In progress");
    const view = await getSubtasks(w.admin, key, db);
    expect(view?.openWhileDone).toBe(2);
    expect(JSON.stringify(await getHistory(w.admin, key, undefined, db))).toMatch(
      /2 subtasks still open/,
    );
  });

  it("needs no confirmation once every subtask is done", async () => {
    const { w, key, one, two } = await trio();
    for (const child of [one, two]) {
      expect(
        (await setStatus(w.admin, child, w.id("Completed"), await version(w, child), db)).status,
      ).toBe("ok");
    }
    const result = await setStatus(w.admin, key, w.id("Completed"), await version(w, key), db);
    expect(result.status).toBe("ok");
  });

  it("only a true confirmation counts", async () => {
    const { w, key } = await trio();
    const result = await setStatus(
      w.admin,
      key,
      w.id("Completed"),
      await version(w, key),
      db,
      { confirmOpenSubtasks: "yes" as unknown as boolean },
    );
    expect(result.status).toBe("open-subtasks");
  });

  it("is refused on the board, with no way to confirm", async () => {
    const { w, key } = await trio();
    const result = await moveCard(w.admin, key, w.id("Completed"), await version(w, key), db);
    expect(result.status).toBe("open-subtasks");
    expect(await status(w, key)).toBe("In progress");
  });

  it("is skipped in bulk with the open keys", async () => {
    const { w, key, one, two } = await trio();
    const result = await bulkUpdate(
      w.admin,
      [{ key, version: await version(w, key) }],
      { kind: "status", statusId: w.id("Completed") },
      { confirmCompleted: true },
      db,
    );
    expect(result).toMatchObject({
      status: "ok",
      updated: [],
      skipped: [{ key, reason: "open-subtasks" }],
    });
    if (result.status === "ok") {
      expect([...(result.skipped[0].open ?? [])].sort()).toEqual([one, two].sort());
    }
    expect(await status(w, key)).toBe("In progress");
  });

  it("is refused by the edit form, which has no confirmation step", async () => {
    const { w, key } = await trio();
    const current = (await getTask(w.admin, key, db))!;
    const result = await updateTask(
      w.admin,
      key,
      await versionOf(w, key),
      {
        title: current.title,
        description: "",
        clientId: w.acme.id,
        projectId: "",
        ownerId: w.neha.membershipId,
        priority: "MEDIUM",
        startDate: "",
        dueDate: "",
        visibility: "INTERNAL",
        statusId: w.id("Completed"),
      },
      db,
    );
    expect(result.status).toBe("invalid");
    expect(await status(w, key)).toBe("In progress");
  });
});

describe("the client portal", () => {
  it("shows Shared subtasks only, counted from those, and no owners", async () => {
    const w = await world();
    const key = await parent(w);
    await share(key, w.admin.workspaceId);
    const hidden = await sub(w, key, { title: `Hidden ${hex()}` });
    const seen = await sub(w, key, { visibility: "SHARED", title: `Seen ${hex()}` });
    const done = await sub(w, key, { visibility: "SHARED", title: `Done ${hex()}` });
    await setStatus(
      w.admin,
      done,
      w.id("Completed"),
      await versionOf(w, done),
      db,
    );
    const view = await getPortalSubtasks(w.client, key, db);
    expect(view).toMatchObject({ done: 1, total: 2 });
    expect(view!.items.map((item) => item.key).sort()).toEqual([seen, done].sort());
    const text = JSON.stringify(view);
    expect(text).not.toContain(hidden);
    expect(text).not.toContain("Dev");
    expect(text).not.toMatch(/owner|tags|assignedBy|visibility/i);
    expect(Object.keys(view!.items[0]).sort()).toEqual([
      "category",
      "dueDate",
      "key",
      "status",
      "title",
    ]);
  });

  it("is null, so no panel, when none is Shared, and for another company's task", async () => {
    const w = await world();
    const key = await parent(w);
    await share(key, w.admin.workspaceId);
    await sub(w, key);
    expect(await getPortalSubtasks(w.client, key, db)).toBeNull();
    const elsewhere = await parent(w, { clientId: w.other.id });
    await share(elsewhere, w.admin.workspaceId);
    expect(await getPortalSubtasks(w.client, elsewhere, db)).toBeNull();
    // Staff are not served by the portal read.
    expect(await getPortalSubtasks(w.admin, key, db)).toBeNull();
  });

  it("does not show an Internal parent's subtasks page at all", async () => {
    const w = await world();
    const key = await parent(w);
    await sub(w, key);
    expect(await getPortalSubtasks(w.client, key, db)).toBeNull();
  });
});

describe("lists and My Work", () => {
  it("counts subtasks as tasks and marks them in My Work", async () => {
    const w = await world();
    const key = await parent(w, { dueDate: "2026-12-27" });
    const made = await sub(w, key, {
      ownerId: w.dev.membershipId,
      dueDate: "2026-12-28",
    });
    const mine = await getMyWork(w.dev, new Date("2026-12-21T05:00:00Z"), db);
    const rows = JSON.stringify(mine);
    expect(rows).toContain(made);
    expect(rows).toContain(`"parentKey":"${key}"`);
    const own = await getMyWork(w.neha, new Date("2026-12-21T05:00:00Z"), db);
    expect(JSON.stringify(own)).toContain('"subtasks":{"done":0,"total":1}');
  });

  it("counts done subtasks on the parent's row", async () => {
    const w = await world();
    const key = await parent(w);
    const a = await sub(w, key);
    await sub(w, key);
    await setStatus(
      w.admin,
      a,
      w.id("Completed"),
      await versionOf(w, a),
      db,
    );
    const rows = (await listTasks(w.admin, {}, db))!;
    expect(rows.rows.find((row) => row.key === key)?.subtasks).toEqual({
      done: 1,
      total: 2,
    });
    const task = await getTask(w.admin, key, db);
    expect(task?.subtasks).toEqual({ done: 1, total: 2 });
  });
});
