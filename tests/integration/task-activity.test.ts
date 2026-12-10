// S18 to S20: watchers, tags, comments and history against a real database.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { TaskInput } from "../../src/lib/task";
import {
  forWorkspace,
  NotFoundError,
  type ScopedData,
} from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import { getComments, postComment } from "../../src/server/work/comments";
import { getHistory } from "../../src/server/work/history";
import { getTaskPanels } from "../../src/server/work/task-panels";
import {
  createTask,
  getTask,
  getTaskEdit,
  listTasks,
  updateTask,
} from "../../src/server/work/tasks";
import {
  addTag,
  addWatcher,
  removeTag,
  removeWatcher,
} from "../../src/server/work/watchers-tags";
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

async function build(seed: { workspaceId: string; membershipId: string }) {
  const { workspaceId, membershipId } = seed;
  const admin: WorkActor = { workspaceId, membershipId, role: "ADMIN" };
  const arjun = await person(workspaceId, "MANAGER", "Arjun Mehta");
  const rahul = await person(workspaceId, "MANAGER", "Rahul Verma");
  const neha = await person(workspaceId, "MEMBER", "Neha Iyer");
  const dev = await person(workspaceId, "MEMBER", "Dev Patel");
  const farah = await person(workspaceId, "GUEST", "Farah Khan");
  const asha = await person(workspaceId, "CLIENT", "Asha Rao");
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  return { admin, arjun, rahul, neha, dev, farah, asha, data, acme };
}

type World = Awaited<ReturnType<typeof build>>;

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

/** An Internal task of Acme, owned by Neha. */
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

const edit = async (
  w: World,
  key: string,
  changes: Record<string, string>,
) => {
  const form = await getTaskEdit(w.admin, key, db);
  if (form?.status !== "ok") throw new Error("no form");
  const result = await updateTask(w.admin, key, form.version, changes, db);
  expect(result).toEqual({ status: "ok" });
};

const comment = (
  actor: WorkActor,
  key: string,
  body: string,
  visibility = "INTERNAL",
  mentions: string[] = [],
) => postComment(actor, key, { body, visibility, mentions }, db);

const history = async (actor: WorkActor, key: string, before?: string) => {
  const page = await getHistory(actor, key, before, db);
  return page?.entries.map((entry) =>
    entry.what
      .map((word) => (typeof word === "string" ? word : word.strong))
      .join(""),
  );
};

describe("watchers", () => {
  it("lets a watcher read the task and list it, but change nothing", async () => {
    const { a: w } = await world();
    const key = await task(w);
    expect(await getTask(w.dev, key, db)).toBeNull();

    expect(await addWatcher(w.admin, key, w.dev.membershipId, db)).toEqual({
      status: "ok",
    });

    const seen = await getTask(w.dev, key, db);
    expect(seen).toMatchObject({ edit: null, canOpenClient: false });
    expect((await listTasks(w.dev, {}, db))?.rows).toMatchObject([
      { key, watching: true },
    ]);
    expect((await listTasks(w.neha, {}, db))?.rows).toMatchObject([
      { key, watching: false },
    ]);
    expect(await getTaskEdit(w.dev, key, db)).toEqual({ status: "denied" });
    expect(
      await updateTask(w.dev, key, 0, { title: "Mine now" }, db),
    ).toEqual({ status: "not-allowed" });
    for (const attempt of [
      addWatcher(w.dev, key, w.farah.membershipId, db),
      removeWatcher(w.dev, key, w.dev.membershipId, db),
      addTag(w.dev, key, "Mine", db),
      addTag(w.neha, key, "Mine", db),
    ]) {
      expect(await attempt).toEqual({ status: "denied" });
    }

    await removeWatcher(w.admin, key, w.dev.membershipId, db);
    expect(await getTask(w.dev, key, db)).toBeNull();
    expect((await listTasks(w.dev, {}, db))?.rows).toEqual([]);
  });

  it("refuses a Client, an outsider, an unassigned Manager, the owner and the deactivated", async () => {
    const { a: w, b } = await world();
    const key = await task(w);
    await db.membership.update({
      where: { id: w.dev.membershipId },
      data: { deactivatedAt: new Date() },
    });
    for (const id of [
      w.asha.membershipId,
      b.neha.membershipId,
      w.rahul.membershipId,
      w.neha.membershipId,
      w.dev.membershipId,
      "nobody",
      "",
    ]) {
      expect(await addWatcher(w.admin, key, id, db), id).toEqual({
        status: "cannot-watch",
      });
    }
    const panels = await getTaskPanels(w.arjun, key, db);
    const offered = panels!.edit!.watcherOptions.map((o) => o.label);
    expect(offered).toContain("Arjun Mehta (you)");
    expect(offered).toContain("Farah Khan (Guest)");
    // The seeded Admin has no name, and is the only other one.
    expect(offered).toHaveLength(3);
    // An unassigned Manager and another workspace's Admin change nothing.
    for (const actor of [w.rahul, b.admin]) {
      expect(await addWatcher(actor, key, w.farah.membershipId, db)).toEqual({
        status: "denied",
      });
    }
    expect((await getTaskPanels(w.admin, key, db))?.watchers).toEqual([]);
  });

  it("drops a new owner from the watchers, and logs it", async () => {
    const { a: w } = await world();
    const key = await task(w);
    await addWatcher(w.admin, key, w.dev.membershipId, db);

    await edit(w, key, { ownerId: w.dev.membershipId });

    expect((await getTaskPanels(w.admin, key, db))?.watchers).toEqual([]);
    expect(await history(w.admin, key)).toContain("removed watcher Dev Patel");
  });
});

describe("tags", () => {
  it("reuses a name ignoring case, never twice, ten at most", async () => {
    const { a: w } = await world();
    const key = await task(w);
    const other = await task(w);
    await addTag(w.admin, key, "Festive", db);
    expect(await addTag(w.arjun, other, "festive", db)).toEqual({
      status: "ok",
      name: "Festive",
    });
    await addTag(w.admin, key, "FESTIVE", db);
    expect((await getTaskPanels(w.admin, key, db))?.tags).toHaveLength(1);
    for (let n = 2; n <= 10; n++) await addTag(w.admin, key, `Tag ${n}`, db);
    expect(await addTag(w.admin, key, "x".repeat(40), db)).toEqual({
      status: "invalid",
      error: "A task can have up to 10 tags.",
    });

    const [first] = (await getTaskPanels(w.admin, key, db))!.tags;
    await removeTag(w.admin, key, first.id, db);
    expect(await history(w.admin, key)).toContain("removed tag Festive");
    expect((await getTaskPanels(w.admin, other, db))?.tags).toHaveLength(1);
  });
});

describe("races", () => {
  const tagsOn = async (w: World, key: string) =>
    (await getTaskPanels(w.admin, key, db))!.tags.map((tag) => tag.name);

  it("keeps one tag when two people add the same new name at once", async () => {
    const { a: w } = await world();
    const key = await task(w);
    const other = await task(w);
    const results = await Promise.all([
      addTag(w.admin, key, "Festive", db),
      addTag(w.arjun, key, "festive", db),
      addTag(w.admin, other, "FESTIVE", db),
    ]);
    expect(results.map((result) => result.status)).toEqual(["ok", "ok", "ok"]);
    expect(await w.data.tags.list()).toHaveLength(1);
    expect(await tagsOn(w, key)).toHaveLength(1);
    expect(await tagsOn(w, other)).toHaveLength(1);
    const added = (await history(w.admin, key))!.filter((line) =>
      line.startsWith("added tag"),
    );
    expect(added).toHaveLength(1);
  });

  it("never passes ten tags, however many arrive together", async () => {
    const { a: w } = await world();
    const key = await task(w);
    for (let n = 1; n <= 9; n++) await addTag(w.admin, key, `Tag ${n}`, db);
    const results = await Promise.all(
      ["A", "B", "C", "D"].map((name) => addTag(w.admin, key, name, db)),
    );
    expect(results.filter((result) => result.status === "ok")).toHaveLength(1);
    expect(await tagsOn(w, key)).toHaveLength(10);
  });

  it("lets no comment in after its author stops watching", async () => {
    const { a: w } = await world();
    const key = await task(w);
    await addWatcher(w.admin, key, w.dev.membershipId, db);
    const [removed, posted] = await Promise.all([
      removeWatcher(w.admin, key, w.dev.membershipId, db),
      comment(w.dev, key, "Racing"),
    ]);
    expect(removed).toEqual({ status: "ok" });
    const lines = (await history(w.admin, key))!;
    // Either it was posted before the removal, or not at all.
    if (posted.status === "ok") {
      expect(lines.indexOf("removed watcher Dev Patel")).toBeLessThan(
        lines.indexOf("added an internal comment"),
      );
    } else {
      expect(posted).toEqual({ status: "denied" });
      expect(lines).not.toContain("added an internal comment");
    }
    expect(await comment(w.dev, key, "Later")).toEqual({ status: "denied" });
  });
});

describe("comments", () => {
  it("never returns an Internal comment, or a hint of one, to a Guest", async () => {
    const { a: w } = await world();
    const key = await task(w);
    await addWatcher(w.admin, key, w.farah.membershipId, db);
    await comment(w.admin, key, "SECRET one");
    await edit(w, key, { visibility: "SHARED" });
    await comment(w.admin, key, "For all", "SHARED");
    await comment(w.admin, key, "SECRET two");

    const page = await getComments(w.farah, key, undefined, db);
    expect(page).toMatchObject({
      total: 1,
      earlier: 0,
      comments: [{ body: "For all", visibility: "SHARED" }],
    });
    const panels = await getTaskPanels(w.farah, key, db);
    expect(panels).toMatchObject({
      composer: null,
      edit: null,
      history: false,
    });
    expect(JSON.stringify([page, panels])).not.toContain("SECRET");
    expect(await getHistory(w.farah, key, undefined, db)).toBeNull();
    expect(await comment(w.farah, key, "Hello", "SHARED")).toEqual({
      status: "not-allowed",
    });
    // A cursor naming an Internal comment reads nothing.
    const [hidden] = (await getComments(w.admin, key, undefined, db))!.comments;
    expect(await getComments(w.farah, key, hidden.id, db)).toBeNull();
    expect(await getComments(w.asha, key, undefined, db)).toBeNull();
  });

  it("lets a watching Member read and post, and refuses Shared on an Internal task", async () => {
    const { a: w, b } = await world();
    const key = await task(w);
    expect(await comment(w.dev, key, "Hi")).toEqual({ status: "denied" });
    await addWatcher(w.admin, key, w.dev.membershipId, db);
    expect(await comment(w.dev, key, "Hi")).toMatchObject({ status: "ok" });
    expect(await comment(w.admin, key, "Out", "SHARED")).toEqual({
      status: "invalid",
      error: "Shared is not available: this task is Internal.",
    });
    expect((await getTask(w.admin, key, db))?.visibility).toBe("INTERNAL");
    for (const actor of [b.admin, w.rahul, w.asha]) {
      expect(await comment(actor, key, "No")).toEqual({ status: "denied" });
      expect(await getComments(actor, key, undefined, db)).toBeNull();
    }
    expect((await getComments(w.admin, key, undefined, db))?.total).toBe(1);
  });

  it("offers and accepts only mentions of people who can see the comment", async () => {
    const { a: w, b } = await world();
    const key = await task(w);
    await addWatcher(w.admin, key, w.farah.membershipId, db);
    const offered = (await getTaskPanels(w.admin, key, db))!.composer!
      .candidates;
    expect(offered.map(({ label, internal }) => [label, internal])).toEqual([
      ["Neha Iyer (owner)", true],
      ["Arjun Mehta (Manager)", true],
      ["Farah Khan (Guest)", false],
    ]);
    for (const id of [
      w.farah.membershipId,
      w.rahul.membershipId,
      w.dev.membershipId,
      w.asha.membershipId,
      b.neha.membershipId,
      w.admin.membershipId,
    ]) {
      expect(await comment(w.admin, key, "@x", "INTERNAL", [id])).toEqual({
        status: "mention",
        id,
      });
    }
    expect((await getComments(w.admin, key, undefined, db))?.total).toBe(0);

    expect(
      await comment(w.admin, key, "@Neha Iyer look", "INTERNAL", [
        w.neha.membershipId,
        w.arjun.membershipId,
      ]),
    ).toMatchObject({ status: "ok", comment: { mentions: ["Neha Iyer"] } });
  });

  it("shows the latest 50, then the earlier ones", async () => {
    const { a: w } = await world();
    const key = await task(w);
    for (let n = 1; n <= 53; n++) await comment(w.admin, key, `Comment ${n}`);

    const latest = (await getComments(w.neha, key, undefined, db))!;
    expect(latest).toMatchObject({ total: 53, earlier: 3 });
    expect(latest.comments[0].body).toBe("Comment 4");
    expect(latest.comments.at(-1)?.body).toBe("Comment 53");
    const older = await getComments(w.neha, key, latest.comments[0].id, db);
    expect(older?.comments.map((c) => c.body)).toEqual([
      "Comment 1",
      "Comment 2",
      "Comment 3",
    ]);
    expect(older?.earlier).toBe(0);
  });

  it("writes the comment and its history entry together or not at all", async () => {
    const { a: w } = await world();
    const key = await task(w);
    await db.$executeRawUnsafe(
      `ALTER TABLE activity_entries ADD CONSTRAINT no_comment CHECK (field <> 'comment') NOT VALID`,
    );
    try {
      await expect(comment(w.admin, key, "Lost")).rejects.toThrow();
      expect((await getComments(w.admin, key, undefined, db))?.total).toBe(0);
    } finally {
      await db.$executeRawUnsafe(
        `ALTER TABLE activity_entries DROP CONSTRAINT no_comment`,
      );
    }
  });
});

describe("history", () => {
  it("is newest first, folds creation into one line and pages by 20", async () => {
    const { a: w } = await world();
    const key = await task(w, { description: "Brief", dueDate: "2026-12-15" });
    expect(await history(w.admin, key)).toEqual(["created the task"]);
    for (let n = 1; n <= 10; n++) await addTag(w.admin, key, `T${n}`, db);
    for (let n = 1; n <= 12; n++) await edit(w, key, { title: `Title ${n}` });
    await edit(w, key, { ownerId: w.dev.membershipId });

    const first = (await getHistory(w.dev, key, undefined, db))!;
    expect(first.more).toBe(true);
    expect(first.entries).toHaveLength(20);
    expect(first.entries[0]).toMatchObject({ source: "App", at: "just now" });
    const rest = (await getHistory(w.dev, key, first.entries[19].id, db))!;
    expect(rest.more).toBe(false);
    const all = [
      ...(await history(w.dev, key))!,
      ...(await history(w.dev, key, first.entries[19].id))!,
    ];
    // 1 owner, 12 titles, 10 tags, creation. No "assigned by", no folded field.
    expect(all).toHaveLength(24);
    expect(all[0]).toBe("changed owner from Neha Iyer to Dev Patel");
    expect(all.at(-1)).toBe("created the task");
  });

  it("is denied to anyone without access to the task", async () => {
    const { a: w, b } = await world();
    const key = await task(w);
    for (const actor of [w.dev, w.farah, w.rahul, w.asha, b.admin, b.neha]) {
      expect(await getHistory(actor, key, undefined, db)).toBeNull();
    }
    for (const actor of [w.admin, w.arjun, w.neha]) {
      expect(await getHistory(actor, key, undefined, db)).not.toBeNull();
    }
  });
});

describe("workspace isolation of the new records", () => {
  it("reads and links nothing of another workspace", async () => {
    const { a, b } = await world();
    const mine = await task(a);
    const theirs = await task(b);
    await addWatcher(b.admin, theirs, b.dev.membershipId, db);
    await addTag(b.admin, theirs, "Theirs", db);
    await comment(b.admin, theirs, "Theirs", "INTERNAL", []);
    const foreignTask = (await b.data.tasks.findByNumber(1))!;
    const ownTask = (await a.data.tasks.findByNumber(1))!;
    const [foreignTag] = foreignTask.tags;
    const [foreignComment] = await b.data.comments.latest(
      foreignTask.id,
      { sharedOnly: false },
      1,
    );
    expect(mine).toBe(theirs);

    expect(await a.data.watchers.ids(foreignTask.id)).toEqual([]);
    expect(await a.data.tags.list()).toEqual([]);
    expect(await a.data.tags.onTask(foreignTask.id)).toEqual([]);
    expect(
      await a.data.comments.latest(foreignTask.id, { sharedOnly: false }, 9),
    ).toEqual([]);
    await expect(a.data.comments.get(foreignComment.id)).rejects.toThrow(
      NotFoundError,
    );
    expect(
      await a.data.watchers.remove(foreignTask.id, b.dev.membershipId),
    ).toBe(false);
    await a.data.tags.detach(foreignTask.id, foreignTag.id);

    // The composite keys refuse a link across workspaces.
    const links: ((data: ScopedData) => Promise<unknown>)[] = [
      (tx) => tx.watchers.add(ownTask.id, b.dev.membershipId),
      (tx) => tx.watchers.add(foreignTask.id, a.dev.membershipId),
      (tx) => tx.tags.attach(ownTask.id, foreignTag.id),
      (tx) =>
        tx.comments.create({
          taskId: foreignTask.id,
          authorId: a.admin.membershipId,
          body: "x",
          visibility: "INTERNAL",
          mentionIds: [],
        }),
      (tx) =>
        tx.comments.create({
          taskId: ownTask.id,
          authorId: a.admin.membershipId,
          body: "x",
          visibility: "INTERNAL",
          mentionIds: [b.dev.membershipId],
        }),
    ];
    for (const link of links) {
      await expect(a.data.transaction(link)).rejects.toThrow(NotFoundError);
    }

    const after = (await b.data.tasks.findByNumber(1))!;
    expect(after.tags).toEqual(foreignTask.tags);
    expect(after.watchers).toEqual(foreignTask.watchers);
  });
});
