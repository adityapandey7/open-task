// E08 S63: a task's checklist against a real database: who may change it, the
// limits, Undo, the activity log, the count on list rows, and that ticking
// never moves the task or tells anyone.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { CHECKLIST_MAX_ITEMS } from "../../src/lib/checklist";
import type { TaskInput } from "../../src/lib/task";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import {
  addChecklistItem,
  editChecklistItem,
  getChecklist,
  removeChecklistItem,
  restoreChecklistItem,
  tickChecklistItem,
  type ChecklistOutcome,
} from "../../src/server/work/checklist";
import { getHistory } from "../../src/server/work/history";
import { createTask, getTask, listTasks } from "../../src/server/work/tasks";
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

async function person(
  workspaceId: string,
  role: WorkActor["role"],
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

async function world() {
  const { a, b } = await seedTwoWorkspaces(db);
  const admin: WorkActor = {
    workspaceId: a.workspaceId,
    membershipId: a.membershipId,
    role: "ADMIN",
  };
  const other: WorkActor = {
    workspaceId: b.workspaceId,
    membershipId: b.membershipId,
    role: "ADMIN",
  };
  const arjun = await person(a.workspaceId, "MANAGER", "Arjun Mehta");
  const rahul = await person(a.workspaceId, "MANAGER", "Rahul Verma");
  const neha = await person(a.workspaceId, "MEMBER", "Neha Iyer");
  const dev = await person(a.workspaceId, "MEMBER", "Dev Patel");
  const farah = await person(a.workspaceId, "GUEST", "Farah Khan");
  const client = await person(a.workspaceId, "CLIENT", "Asha Rao");
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  return { admin, other, arjun, rahul, neha, dev, farah, client, acme };
}
type World = Awaited<ReturnType<typeof world>>;

async function task(w: World, changes: Partial<TaskInput> = {}) {
  const result = await createTask(
    w.admin,
    {
      title: "Banner set",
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

/** The id of an item an add just made. */
async function add(actor: WorkActor, key: string, text: string) {
  const result = await addChecklistItem(actor, key, text, db);
  if (result.status !== "ok" || !result.added) {
    throw new Error(JSON.stringify(result));
  }
  return result.added;
}

const texts = async (actor: WorkActor, key: string) =>
  (await getChecklist(actor, key, db))!.items.map((item) => item.text);

const ok = (outcome: ChecklistOutcome) => outcome.status === "ok";

describe("who may change a checklist", () => {
  it("lets the Admin, the assigned Manager and the task owner", async () => {
    const w = await world();
    const key = await task(w);
    for (const [who, label] of [
      [w.admin, "admin"],
      [w.arjun, "manager"],
      [w.neha, "owner"],
    ] as const) {
      const text = `${label}-${randomUUID()}`;
      const id = await add(who, key, text);
      expect(
        ok(await tickChecklistItem(who, key, id, true, db)),
        `${label} ticks`,
      ).toBe(true);
      expect(
        ok(await editChecklistItem(who, key, id, `${text}-2`, db)),
        `${label} edits`,
      ).toBe(true);
      expect(ok(await removeChecklistItem(who, key, id, db)), `${label} removes`).toBe(
        true,
      );
    }
  });

  it("leaves it read-only for other Members, other Managers and Guests", async () => {
    const w = await world();
    const key = await task(w);
    const id = await add(w.neha, key, "Send the draft");
    await addWatcher(w.admin, key, w.farah.membershipId, db);
    await addWatcher(w.admin, key, w.dev.membershipId, db);

    // The owner reads and edits; a watching Member and Guest read only.
    expect((await getChecklist(w.neha, key, db))!.edit).toBe(true);
    for (const reader of [w.dev, w.farah]) {
      const view = await getChecklist(reader, key, db);
      expect(view!.edit).toBe(false);
      expect(view!.items.map((item) => item.text)).toEqual(["Send the draft"]);
      expect(await addChecklistItem(reader, key, "Nope", db)).toEqual({
        status: "denied",
      });
      expect(await tickChecklistItem(reader, key, id, true, db)).toEqual({
        status: "denied",
      });
      expect(await editChecklistItem(reader, key, id, "Nope", db)).toEqual({
        status: "denied",
      });
      expect(await removeChecklistItem(reader, key, id, db)).toEqual({
        status: "denied",
      });
    }
    // A Manager of another client sees nothing at all.
    expect(await getChecklist(w.rahul, key, db)).toBeNull();
    expect(await addChecklistItem(w.rahul, key, "Nope", db)).toEqual({
      status: "denied",
    });
    expect(await texts(w.neha, key)).toEqual(["Send the draft"]);
  });

  it("is not there for a Client, or for another workspace's Admin", async () => {
    const w = await world();
    const key = await task(w);
    await add(w.admin, key, "Internal step");
    expect(await getChecklist(w.client, key, db)).toBeNull();
    expect(await addChecklistItem(w.client, key, "Nope", db)).toEqual({
      status: "denied",
    });
    expect(await getChecklist(w.other, key, db)).toBeNull();
    expect(await addChecklistItem(w.other, key, "Nope", db)).toEqual({
      status: "denied",
    });
    expect(await texts(w.admin, key)).toEqual(["Internal step"]);
  });
});

describe("adding, ticking, editing and removing", () => {
  it("keeps the order added and updates the progress", async () => {
    const w = await world();
    const key = await task(w);
    const first = await add(w.neha, key, "  One  ");
    await add(w.neha, key, "Two");
    await add(w.neha, key, "Three");
    expect(await texts(w.neha, key)).toEqual(["One", "Two", "Three"]);
    await tickChecklistItem(w.neha, key, first, true, db);
    const view = (await getChecklist(w.neha, key, db))!;
    expect(view.items.map((item) => item.done)).toEqual([true, false, false]);
    // Ticking again changes nothing and is not an error.
    expect(ok(await tickChecklistItem(w.neha, key, first, true, db))).toBe(true);
    await tickChecklistItem(w.neha, key, first, false, db);
    expect((await getChecklist(w.neha, key, db))!.items[0].done).toBe(false);
  });

  it("refuses empty and too long text, and names the item that is gone", async () => {
    const w = await world();
    const key = await task(w);
    const id = await add(w.neha, key, "Keep me");
    expect(await addChecklistItem(w.neha, key, "   ", db)).toMatchObject({
      status: "invalid",
      error: "Type the step to add, then press Add item.",
    });
    expect(await addChecklistItem(w.neha, key, "x".repeat(201), db)).toEqual({
      status: "invalid",
      error: "Too long. Remove 1 character.",
    });
    expect(ok(await addChecklistItem(w.neha, key, "y".repeat(200), db))).toBe(true);
    expect(await editChecklistItem(w.neha, key, id, "", db)).toMatchObject({
      status: "invalid",
    });
    await expect(addChecklistItem(w.neha, key, 5, db)).rejects.toThrow(TypeError);
    // An item that was removed meanwhile.
    await removeChecklistItem(w.neha, key, id, db);
    expect(await tickChecklistItem(w.neha, key, id, true, db)).toMatchObject({
      status: "gone",
    });
    expect(await editChecklistItem(w.neha, key, id, "Late", db)).toMatchObject({
      status: "gone",
    });
  });

  it("stops at 50 items, also when two adds race for the last place", async () => {
    const w = await world();
    const key = await task(w);
    for (let n = 1; n <= CHECKLIST_MAX_ITEMS - 1; n += 1) {
      await add(w.neha, key, `Step ${n}`);
    }
    const [one, two] = await Promise.all([
      addChecklistItem(w.neha, key, "Last A", db),
      addChecklistItem(w.admin, key, "Last B", db),
    ]);
    expect([one.status, two.status].sort()).toEqual(["full", "ok"]);
    expect((await getChecklist(w.neha, key, db))!.items).toHaveLength(
      CHECKLIST_MAX_ITEMS,
    );
    expect(await addChecklistItem(w.neha, key, "One too many", db)).toMatchObject({
      status: "full",
    });
  });

  it("puts a removed item back in its old place with its tick state", async () => {
    const w = await world();
    const key = await task(w);
    await add(w.neha, key, "One");
    const middle = await add(w.neha, key, "Two");
    await add(w.neha, key, "Three");
    await tickChecklistItem(w.neha, key, middle, true, db);
    const removed = await removeChecklistItem(w.neha, key, middle, db);
    if (removed.status !== "ok" || !removed.removed) throw new Error("no item");
    expect(await texts(w.neha, key)).toEqual(["One", "Three"]);
    expect(removed.removed).toMatchObject({ text: "Two", done: true });

    const back = await restoreChecklistItem(w.neha, key, removed.removed, db);
    expect(back.status).toBe("ok");
    const view = (await getChecklist(w.neha, key, db))!;
    expect(view.items.map((item) => [item.text, item.done])).toEqual([
      ["One", false],
      ["Two", true],
      ["Three", false],
    ]);
    await expect(
      restoreChecklistItem(w.neha, key, { text: "x", done: "yes", position: 1 }, db),
    ).rejects.toThrow(TypeError);
    await expect(
      restoreChecklistItem(w.neha, key, { text: "x", done: true, position: -4 }, db),
    ).rejects.toThrow(TypeError);
  });
});

describe("what a change leaves alone, and what it records", () => {
  it("never moves the task or tells anyone, even when the last item is ticked", async () => {
    const w = await world();
    const key = await task(w);
    const before = await getTask(w.neha, key, db);
    const versionOf = async () =>
      (
        await db.task.findFirstOrThrow({
          where: {
            workspaceId: w.admin.workspaceId,
            number: Number(key.slice(2)),
          },
        })
      ).version;
    const version = await versionOf();
    const a = await add(w.neha, key, "One");
    const b = await add(w.neha, key, "Two");
    const notifications = () =>
      db.notification.count({ where: { workspaceId: w.admin.workspaceId } });
    const stored = await notifications();
    const emails = await db.outboundEmail.count({
      where: { workspaceId: w.admin.workspaceId },
    });
    await tickChecklistItem(w.neha, key, a, true, db);
    await tickChecklistItem(w.neha, key, b, true, db);
    const after = await getTask(w.neha, key, db);
    expect(after!.status).toEqual(before!.status);
    expect(await notifications()).toBe(stored);
    expect(
      await db.outboundEmail.count({ where: { workspaceId: w.admin.workspaceId } }),
    ).toBe(emails);
    // Not even the task's version: an open edit form is not made stale.
    expect(await versionOf()).toBe(version);
  });

  it("writes each change to the task's history", async () => {
    const w = await world();
    const key = await task(w);
    const id = await add(w.neha, key, "Send the draft");
    await tickChecklistItem(w.neha, key, id, true, db);
    await editChecklistItem(w.neha, key, id, "Send the final", db);
    await removeChecklistItem(w.neha, key, id, db);
    const history = await getHistory(w.admin, key, undefined, db);
    const lines = history!.entries.map((entry) =>
      entry.what.map((part) => (typeof part === "string" ? part : part.strong)).join(""),
    );
    expect(lines).toEqual(
      expect.arrayContaining([
        "added checklist item Send the draft",
        "ticked Send the draft on the checklist",
        "changed checklist item Send the draft to Send the final",
        "removed checklist item Send the final",
      ]),
    );
  });

  it("puts the count on the task's list row, and none on a task with no checklist", async () => {
    const w = await world();
    const withList = await task(w, { title: `With ${randomUUID()}` });
    const without = await task(w, { title: `Without ${randomUUID()}` });
    const one = await add(w.neha, withList, "One");
    await add(w.neha, withList, "Two");
    await tickChecklistItem(w.neha, withList, one, true, db);
    const list = (await listTasks(w.admin, {}, db))!;
    expect(list.rows.find((row) => row.key === withList)!.checklist).toEqual({
      done: 1,
      total: 2,
    });
    expect(list.rows.find((row) => row.key === without)).not.toHaveProperty(
      "checklist",
    );
  });
});
