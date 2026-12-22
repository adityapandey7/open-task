// S107: which tags are suggested to whom, the list in Settings, and removing a
// tag no task uses, also while a task takes it up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { forWorkspace, NotFoundError } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import {
  getTagSettings,
  removeUnusedTag,
} from "../../src/server/work/tag-settings";
import { getTaskPanels } from "../../src/server/work/task-panels";
import { createTask } from "../../src/server/work/tasks";
import { addTag, removeTag } from "../../src/server/work/watchers-tags";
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

const ROUNDS = 8;

async function person(
  workspaceId: string,
  role: WorkActor["role"],
): Promise<WorkActor> {
  const user = await db.user.create({
    data: { email: `${randomUUID()}@example.test`, name: role },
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

async function build(seed: { workspaceId: string; membershipId: string }) {
  const { workspaceId, membershipId } = seed;
  const admin: WorkActor = { workspaceId, membershipId, role: "ADMIN" };
  const arjun = await person(workspaceId, "MANAGER");
  const rahul = await person(workspaceId, "MANAGER");
  const data = forWorkspace(admin, db);
  const greenleaf = await data.clients.create("GreenLeaf Foods");
  const northstar = await data.clients.create("Northstar Clinics");
  await data.clients.addManagers(greenleaf.id, [arjun.membershipId]);
  await data.clients.addManagers(northstar.id, [rahul.membershipId]);
  return { admin, arjun, rahul, data, greenleaf, northstar };
}
type World = Awaited<ReturnType<typeof build>>;

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

/** A task of the client, with these tags; its key. */
async function task(w: World, clientId: string, tags: string[] = []) {
  const made = await createTask(
    w.admin,
    {
      title: "Banner set",
      description: "",
      clientId,
      projectId: "",
      ownerId: w.admin.membershipId,
      statusId: "",
      priority: "MEDIUM",
      startDate: "",
      dueDate: "",
    },
    db,
  );
  if (made.status !== "ok") throw new Error(JSON.stringify(made));
  for (const tag of tags) await addTag(w.admin, made.key, tag, db);
  return made.key;
}

const suggested = async (actor: WorkActor, key: string) =>
  (await getTaskPanels(actor, key, db))?.edit?.tagOptions;
const listed = async (w: World) =>
  (await getTagSettings(w.admin, db))!.map(({ name, tasks }) => [name, tasks]);
/** The id of a tag, made if there is none. */
const tagId = async (w: World, name: string) =>
  (await w.data.tags.ensure(name)).id;
const tagsOn = async (w: World, key: string) =>
  (await getTaskPanels(w.admin, key, db))!.tags.map((tag) => tag.name);

/** Until this many statements wait for a lock in this file's own database. */
const waiting = (count: number) =>
  vi.waitFor(
    async () => {
      const [{ n }] = await db.$queryRawUnsafe<{ n: number }[]>(
        `SELECT count(*)::int AS n FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      );
      expect(n).toBe(count);
    },
    { timeout: 10_000, interval: 20 },
  );

/** Something a transaction can wait for. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}

describe("suggestions", () => {
  it("are every tag for an Admin, and only those of visible tasks for a Manager", async () => {
    const { a: w } = await world();
    const mine = await task(w, w.greenleaf.id, ["Banner"]);
    await task(w, w.greenleaf.id, ["Festive", "Festive offer"]);
    const theirs = await task(w, w.northstar.id, ["Festival of Lights", "festive"]);
    await task(w, "", ["In-house"]);
    await tagId(w, "Old logo");

    // Without the one the task has, A to Z.
    expect(await suggested(w.admin, mine)).toEqual([
      "Festival of Lights",
      "Festive",
      "Festive offer",
      "In-house",
      "Old logo",
    ]);
    expect(await suggested(w.arjun, mine)).toEqual(["Festive", "Festive offer"]);
    expect(await suggested(w.rahul, theirs)).toEqual([]);
    // Not theirs to open, so nothing at all.
    expect(await getTaskPanels(w.rahul, mine, db)).toBeNull();
  });

  it("end with the assignment", async () => {
    const { a: w } = await world();
    const mine = await task(w, w.greenleaf.id);
    await task(w, w.northstar.id, ["Festival of Lights"]);
    await w.data.clients.addManagers(w.northstar.id, [w.arjun.membershipId]);
    expect(await suggested(w.arjun, mine)).toEqual(["Festival of Lights"]);

    await w.data.clients.removeManagers(w.northstar.id, [w.arjun.membershipId]);
    expect(await suggested(w.arjun, mine)).toEqual([]);
  });

  it("are not needed to add a hidden tag: its full name gives the task that tag", async () => {
    const { a: w } = await world();
    const mine = await task(w, w.greenleaf.id);
    await task(w, w.northstar.id, ["Festival of Lights"]);

    expect(await addTag(w.arjun, mine, "festival of lights", db)).toEqual({
      status: "ok",
      name: "Festival of Lights",
    });

    expect(await listed(w)).toEqual([["Festival of Lights", 2]]);
    expect(await tagsOn(w, mine)).toEqual(["Festival of Lights"]);
  });
});

describe("the list in Settings", () => {
  it("counts every task, completed ones too, A to Z", async () => {
    const { a: w, b } = await world();
    const done = await task(w, w.greenleaf.id, ["festive", "Banner"]);
    await task(w, w.northstar.id, ["Festive"]);
    await tagId(w, "old logo");
    await task(b, b.greenleaf.id, ["Festive", "Theirs"]);
    const { id: statusId } = await db.taskStatus.findFirstOrThrow({
      where: { workspaceId: w.admin.workspaceId, category: "DONE" },
    });
    await db.task.updateMany({
      where: { workspaceId: w.admin.workspaceId, number: Number(done.slice(2)) },
      data: { statusId },
    });

    expect(await listed(w)).toEqual([
      ["Banner", 1],
      ["festive", 2],
      ["old logo", 0],
    ]);
  });

  it("is empty with no tags, and refused to everyone but an Admin", async () => {
    const { a: w } = await world();
    expect(await listed(w)).toEqual([]);
    for (const role of ["MANAGER", "MEMBER", "GUEST", "CLIENT"] as const) {
      const actor = await person(w.admin.workspaceId, role);
      expect(await getTagSettings(actor, db), role).toBeNull();
    }
  });
});

describe("removing a tag", () => {
  it("takes an unused one off the list and out of the suggestions", async () => {
    const { a: w } = await world();
    const key = await task(w, w.greenleaf.id, ["Banner", "Old logo"]);
    const id = await tagId(w, "Old logo");
    await removeTag(w.admin, key, id, db);
    expect(await suggested(w.admin, key)).toEqual(["Old logo"]);

    expect(await removeUnusedTag(w.admin, id, db)).toEqual({ status: "removed" });

    expect(await listed(w)).toEqual([["Banner", 1]]);
    expect(await suggested(w.admin, key)).toEqual([]);
    // It can be made again, as a new tag.
    await addTag(w.admin, key, "old logo", db);
    expect(await listed(w)).toEqual([
      ["Banner", 1],
      ["old logo", 1],
    ]);
  });

  it("leaves a tag in use, and says how many tasks have it", async () => {
    const { a: w } = await world();
    const keys = [
      await task(w, w.greenleaf.id, ["Banner"]),
      await task(w, w.northstar.id, ["Banner"]),
    ];

    expect(await removeUnusedTag(w.admin, await tagId(w, "Banner"), db)).toEqual({
      status: "used",
      tasks: 2,
    });

    expect(await listed(w)).toEqual([["Banner", 2]]);
    for (const key of keys) expect(await tagsOn(w, key)).toEqual(["Banner"]);
  });

  it("counts one removed already as removed", async () => {
    const { a: w } = await world();
    const id = await tagId(w, "Old logo");
    await removeUnusedTag(w.admin, id, db);
    expect(await removeUnusedTag(w.admin, id, db)).toEqual({ status: "removed" });
    await expect(removeUnusedTag(w.admin, 7, db)).rejects.toThrow(TypeError);
  });

  it("does nothing to another workspace's tag", async () => {
    const { a: w, b } = await world();
    const unused = await tagId(b, "Theirs");
    const key = await task(b, b.greenleaf.id, ["Banner"]);

    // It says neither that the tag exists nor that tasks use it.
    for (const id of [unused, await tagId(b, "Banner")]) {
      expect(await removeUnusedTag(w.admin, id, db)).toEqual({ status: "removed" });
      expect(await w.data.tags.hold(id)).toBeNull();
      await expect(w.data.tags.remove(id)).rejects.toThrow(NotFoundError);
    }

    expect(await w.data.tags.taskCounts()).toEqual([]);
    expect(await listed(b)).toEqual([
      ["Banner", 1],
      ["Theirs", 0],
    ]);
    expect(await tagsOn(b, key)).toEqual(["Banner"]);
  });

  it("is refused to every other role, and to an Admin who is one no longer", async () => {
    const { a: w } = await world();
    const id = await tagId(w, "Old logo");
    for (const role of ["MANAGER", "MEMBER", "GUEST", "CLIENT"] as const) {
      const actor = await person(w.admin.workspaceId, role);
      expect(await removeUnusedTag(actor, id, db), role).toEqual({
        status: "denied",
      });
    }
    // The session was read before the role, or the person, was taken away.
    for (const change of [
      { role: "MANAGER" as const },
      { deactivatedAt: new Date() },
    ]) {
      const former = await person(w.admin.workspaceId, "ADMIN");
      await db.membership.update({
        where: { id: former.membershipId },
        data: change,
      });
      expect(await removeUnusedTag(former, id, db)).toEqual({ status: "denied" });
    }
    expect(await listed(w)).toContainEqual(["Old logo", 0]);
  });

  it("is refused by the database for a tag a task has", async () => {
    const { a: w } = await world();
    await task(w, w.greenleaf.id, ["Banner"]);
    await expect(w.data.tags.remove(await tagId(w, "Banner"))).rejects.toThrow(
      NotFoundError,
    );
    expect(await listed(w)).toEqual([["Banner", 1]]);
  });
});

describe("removing and adding at the same moment", () => {
  it("fails neither side, whichever is first", async () => {
    const { a: w } = await world();
    for (let round = 0; round < ROUNDS; round++) {
      const key = await task(w, w.greenleaf.id);
      const name = `Tag ${round}`;
      const id = await tagId(w, name);
      const add = () => addTag(w.arjun, key, name, db);
      const remove = () => removeUnusedTag(w.admin, id, db);
      const [added, removed] =
        round % 2 === 0
          ? await Promise.all([add(), remove()])
          : await Promise.all([remove(), add()]).then(([r, a]) => [a, r] as const);

      expect(added).toEqual({ status: "ok", name });
      expect([{ status: "removed" }, { status: "used", tasks: 1 }]).toContainEqual(
        removed,
      );
      // The task has the tag either way: the old one, or one made again.
      expect(await tagsOn(w, key)).toEqual([name]);
      expect((await w.data.tags.ensure(name)).id === id).toBe(
        removed.status === "used",
      );
      expect(await listed(w)).toContainEqual([name, 1]);
    }
  });

  it("fails neither side when an import takes up many tags", async () => {
    const { a: w } = await world();
    for (let round = 0; round < ROUNDS; round++) {
      const names = Array.from({ length: 4 }, (_, n) => `Import ${round}-${n}`);
      const ids: string[] = [];
      for (const name of names) ids.push(await tagId(w, name));
      const key = await task(w, w.greenleaf.id);
      const { id: made } = (await w.data.tasks.find(Number(key.slice(2))))!;

      const [, ...removals] = await Promise.all([
        w.data.transaction(async (tx) => {
          for (const name of names) {
            const tag = await tx.tags.ensure(name);
            await tx.tags.attach(made, tag.id);
          }
        }),
        ...ids.map((id) => removeUnusedTag(w.admin, id, db)),
      ]);

      for (const removal of removals) {
        expect(["removed", "used"]).toContain(removal.status);
      }
      expect((await tagsOn(w, key)).sort()).toEqual(names);
    }
  });

  it("waits for a task that has just taken the tag up, and leaves it", async () => {
    const { a: w } = await world();
    const key = await task(w, w.greenleaf.id);
    const { id: made } = (await w.data.tasks.find(Number(key.slice(2))))!;
    const id = await tagId(w, "Old logo");
    const { open, opened } = gate();
    const held = gate();

    const adding = w.data.transaction(async (tx) => {
      const tag = await tx.tags.ensure("Old logo");
      held.open();
      await opened;
      await tx.tags.attach(made, tag.id);
    });
    await held.opened;
    const removal = removeUnusedTag(w.admin, id, db);
    await waiting(1);
    open();

    await adding;
    expect(await removal).toEqual({ status: "used", tasks: 1 });
    expect(await tagsOn(w, key)).toEqual(["Old logo"]);
  });

  it("is waited for by a task that adds the tag, which is then made again", async () => {
    const { a: w } = await world();
    const key = await task(w, w.greenleaf.id);
    const id = await tagId(w, "Old logo");
    const { open, opened } = gate();
    const held = gate();

    const removal = w.data.transaction(async (tx) => {
      await tx.tags.hold(id);
      await tx.tags.remove(id);
      held.open();
      await opened;
    });
    await held.opened;
    const adding = addTag(w.arjun, key, "Old logo", db);
    await waiting(1);
    open();

    await removal;
    expect(await adding).toEqual({ status: "ok", name: "Old logo" });
    expect(await tagsOn(w, key)).toEqual(["Old logo"]);
    expect(await tagId(w, "Old logo")).not.toBe(id);
  });

  it("works for two Admins at once", async () => {
    const { a: w } = await world();
    const other = await person(w.admin.workspaceId, "ADMIN");
    for (let round = 0; round < ROUNDS; round++) {
      const id = await tagId(w, `Tag ${round}`);
      expect(
        await Promise.all([
          removeUnusedTag(w.admin, id, db),
          removeUnusedTag(other, id, db),
        ]),
      ).toEqual([{ status: "removed" }, { status: "removed" }]);
    }
    expect(await listed(w)).toEqual([]);
  });
});
