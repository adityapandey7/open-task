// S52: personal saved views against a real database. A view is its owner's
// alone (nobody else lists, opens, renames, updates or deletes it, an Admin
// included), per page, per workspace; names are unique per person per page
// ignoring case and spaces; 50 views a page; the stored query is the canonical
// one; a client user gets nothing. Every assertion is on rows this file made,
// in workspaces it made.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { VIEWS_MAX } from "../../src/lib/saved-views";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import {
  deleteView,
  getSavedView,
  listSavedViews,
  renameView,
  saveCopy,
  saveView,
  shareView,
  unshareView,
  updateView,
} from "../../src/server/work/saved-views";
import { workspaceStatuses } from "../../src/server/work/statuses";
import { filteredTasks } from "../../src/server/work/task-query";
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
  const clientId = await companyFor(db, workspaceId, role);
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId },
  });
  return { workspaceId, membershipId: id, role, clientId };
}

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  const build = async (s: { workspaceId: string; membershipId: string }) => ({
    admin: { ...s, role: "ADMIN" } as WorkActor,
    manager: await person(s.workspaceId, "MANAGER", "Arjun"),
    neha: await person(s.workspaceId, "MEMBER", "Neha"),
    rahul: await person(s.workspaceId, "MEMBER", "Rahul"),
    guest: await person(s.workspaceId, "GUEST", "Farah"),
    client: await person(s.workspaceId, "CLIENT", "Asha"),
  });
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

const save = (
  actor: WorkActor,
  name: string,
  search = "client=c1&group=client",
  surface: "TASKS" | "DASHBOARD" | "MY_WORK" = "TASKS",
) => saveView(actor, surface, name, search, db);

const names = async (actor: WorkActor, surface: "TASKS" | "DASHBOARD" | "MY_WORK" = "TASKS") =>
  ((await listSavedViews(actor, surface, db)) ?? []).map((v) => v.name);

describe("saving and listing", () => {
  it("restores what was saved: the canonical query, A to Z", async () => {
    const { a } = await world();
    const saved = await save(a.neha, "Waiting", "page=4&group=client&approval=pending&savedView=zz&junk=1");
    expect(saved).toMatchObject({
      status: "saved",
      view: { name: "Waiting", surface: "TASKS", query: "approval=pending&group=client", shared: false },
    });
    await save(a.neha, "Another", "status=s1");
    expect(await names(a.neha)).toEqual(["Another", "Waiting"]);
    const row = (await listSavedViews(a.neha, "TASKS", db))!.find((v) => v.name === "Waiting")!;
    expect((await getSavedView(a.neha, "TASKS", row.id, db))?.query).toBe(
      "approval=pending&group=client",
    );
  });

  it("refuses an empty set of filters, a long query, and bad names", async () => {
    const { a } = await world();
    expect(await save(a.neha, "Nothing", "page=2&order=latest")).toMatchObject({
      status: "invalid",
      error: "nothing",
    });
    expect(await save(a.neha, "Long", `client=${"x".repeat(2500)}`)).toMatchObject({
      status: "invalid",
      error: "nothing",
    });
    expect(await save(a.neha, "   ")).toMatchObject({ status: "invalid", error: "empty" });
    expect(await save(a.neha, "x".repeat(61))).toMatchObject({
      status: "invalid",
      error: "too-long",
      length: 61,
    });
    expect((await save(a.neha, "x".repeat(60))).status).toBe("saved");
    expect(await names(a.neha)).toEqual(["x".repeat(60)]);
  });

  it("compares names ignoring case and spaces, per person and per page", async () => {
    const { a } = await world();
    expect((await save(a.neha, "Waiting on clients")).status).toBe("saved");
    expect(await save(a.neha, "  WAITING   on CLIENTS ")).toMatchObject({
      status: "invalid",
      error: "taken",
    });
    // Another page, another person: the same name is fine.
    expect((await save(a.neha, "Waiting on clients", "group=status", "MY_WORK")).status).toBe("saved");
    expect((await save(a.neha, "Waiting on clients", "group=status", "DASHBOARD")).status).toBe("denied");
    expect((await save(a.manager, "Waiting on clients", "group=status", "DASHBOARD")).status).toBe("saved");
    expect((await save(a.rahul, "Waiting on clients")).status).toBe("saved");
    // A rename onto another of their own views is refused; onto itself is not.
    const mine = await save(a.neha, "Other");
    if (mine.status !== "saved") throw new Error("not saved");
    expect(await renameView(a.neha, mine.view.id, "waiting on clients", db)).toMatchObject({
      status: "invalid",
      error: "taken",
    });
    expect(await renameView(a.neha, mine.view.id, "OTHER", db)).toMatchObject({
      status: "saved",
      view: { name: "OTHER" },
    });
  });

  it("allows 50 views a person a page, and no more", async () => {
    const { a } = await world();
    await db.savedView.createMany({
      data: Array.from({ length: VIEWS_MAX }, (_, index) => ({
        workspaceId: a.neha.workspaceId,
        ownerId: a.neha.membershipId,
        surface: "TASKS" as const,
        name: `View ${index}`,
        nameKey: `view ${index}`,
        query: "group=client",
      })),
    });
    expect(await save(a.neha, "One too many")).toMatchObject({
      status: "invalid",
      error: "limit",
    });
    // Another page and another person still have room.
    expect((await save(a.neha, "Elsewhere", "group=status", "MY_WORK")).status).toBe("saved");
    expect((await save(a.rahul, "Mine")).status).toBe("saved");
    // Deleting one makes room.
    const first = (await listSavedViews(a.neha, "TASKS", db))![0];
    expect((await deleteView(a.neha, first.id, db)).status).toBe("deleted");
    expect((await save(a.neha, "Now it fits")).status).toBe("saved");
  });
});

describe("whose views they are", () => {
  it("lists a person's own views only, on the page they were saved on", async () => {
    const { a } = await world();
    await save(a.neha, "Neha tasks");
    await save(a.neha, "Neha work", "group=status", "MY_WORK");
    await save(a.rahul, "Rahul tasks");
    expect(await names(a.neha)).toEqual(["Neha tasks"]);
    expect(await names(a.neha, "MY_WORK")).toEqual(["Neha work"]);
    expect(await names(a.rahul)).toEqual(["Rahul tasks"]);
    // An Admin sees none of them, and a Manager none either.
    expect(await names(a.admin)).toEqual([]);
    expect(await names(a.manager)).toEqual([]);
  });

  it("opens, renames, updates, copies and deletes nobody else's, an Admin's included", async () => {
    const { a } = await world();
    const made = await save(a.neha, "Private");
    if (made.status !== "saved") throw new Error("not saved");
    const id = made.view.id;
    for (const other of [a.rahul, a.admin, a.manager, a.guest]) {
      expect(await getSavedView(other, "TASKS", id, db)).toBeNull();
      expect(await renameView(other, id, "Mine now", db)).toMatchObject({ error: "gone" });
      expect(await updateView(other, id, "group=status", db)).toMatchObject({ error: "gone" });
      expect(await saveCopy(other, id, "Copy", db)).toMatchObject({ error: "gone" });
      expect(await deleteView(other, id, db)).toEqual({ status: "gone" });
    }
    const row = await db.savedView.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ name: "Private", query: "client=c1&group=client", shared: false });
    // And on the wrong page it is not found either.
    expect(await getSavedView(a.neha, "DASHBOARD", id, db)).toBeNull();
    expect(await getSavedView(a.neha, "MY_WORK", id, db)).toBeNull();
  });

  it("the owner renames, updates, copies and deletes, and the list follows", async () => {
    const { a } = await world();
    const made = await save(a.neha, "Original");
    if (made.status !== "saved") throw new Error("not saved");
    const id = made.view.id;
    expect(await renameView(a.neha, id, "Renamed", db)).toMatchObject({ status: "saved" });
    expect(await names(a.neha)).toEqual(["Renamed"]);
    expect(await updateView(a.neha, id, "page=2&priority=urgent", db)).toMatchObject({
      status: "saved",
      view: { query: "priority=urgent" },
    });
    expect(await updateView(a.neha, id, "page=2", db)).toMatchObject({ error: "nothing" });
    expect(await saveCopy(a.neha, id, "Copy of it", db)).toMatchObject({
      status: "saved",
      view: { name: "Copy of it", query: "priority=urgent" },
    });
    expect(await names(a.neha)).toEqual(["Copy of it", "Renamed"]);
    expect(await deleteView(a.neha, id, db)).toEqual({ status: "deleted" });
    expect(await deleteView(a.neha, id, db)).toEqual({ status: "gone" });
    expect(await names(a.neha)).toEqual(["Copy of it"]);
  });

  it("an Admin has no way into another person's personal view, even for a shared flag they cannot set", async () => {
    const { a } = await world();
    const made = await save(a.neha, "Neha only");
    if (made.status !== "saved") throw new Error("not saved");
    // Nothing writes `shared` in this story; an Admin gets through only once a view is shared.
    expect((await db.savedView.findUniqueOrThrow({ where: { id: made.view.id } })).shared).toBe(false);
    expect(await deleteView(a.admin, made.view.id, db)).toEqual({ status: "gone" });
  });
});

describe("workspaces", () => {
  it("never reaches a view of another workspace, by id or by list", async () => {
    const { a, b } = await world();
    const mine = await save(a.neha, "Same name");
    const theirs = await save(b.neha, "Same name");
    if (mine.status !== "saved" || theirs.status !== "saved") throw new Error("not saved");
    expect(await names(a.neha)).toEqual(["Same name"]);
    expect(await getSavedView(a.neha, "TASKS", theirs.view.id, db)).toBeNull();
    expect(await renameView(a.admin, theirs.view.id, "Taken", db)).toMatchObject({ error: "gone" });
    expect(await deleteView(a.neha, theirs.view.id, db)).toEqual({ status: "gone" });
    expect(await forWorkspace(a.neha, db).savedViews.get(theirs.view.id)).toBeNull();
    expect((await db.savedView.findUniqueOrThrow({ where: { id: theirs.view.id } })).name).toBe("Same name");
  });

  it("the data layer scopes every call, and the database keeps a name once per person and page", async () => {
    const { a, b } = await world();
    const data = forWorkspace(a.neha, db);
    expect(await data.savedViews.listOwn(b.neha.membershipId, "TASKS")).toEqual([]);
    await expect(
      db.savedView.create({
        data: {
          workspaceId: b.neha.workspaceId,
          ownerId: a.neha.membershipId,
          surface: "TASKS",
          name: "Crossed",
          nameKey: "crossed",
          query: "",
        },
      }),
    ).rejects.toThrow();
    await save(a.neha, "Once");
    await expect(
      db.savedView.create({
        data: {
          workspaceId: a.neha.workspaceId,
          ownerId: a.neha.membershipId,
          surface: "TASKS",
          name: "once",
          nameKey: "once",
          query: "",
        },
      }),
    ).rejects.toThrow();
  });
});

describe("a client user", () => {
  it("keeps, lists, opens and changes no view, whatever is asked", async () => {
    const { a } = await world();
    const made = await save(a.neha, "Neha's");
    if (made.status !== "saved") throw new Error("not saved");
    expect(await listSavedViews(a.client, "TASKS", db)).toBeNull();
    expect(await getSavedView(a.client, "TASKS", made.view.id, db)).toBeNull();
    expect(await save(a.client, "Mine")).toEqual({ status: "denied" });
    expect(await renameView(a.client, made.view.id, "Mine", db)).toEqual({ status: "denied" });
    expect(await updateView(a.client, made.view.id, "group=client", db)).toEqual({ status: "denied" });
    expect(await saveCopy(a.client, made.view.id, "Copy", db)).toEqual({ status: "denied" });
    expect(await deleteView(a.client, made.view.id, db)).toEqual({ status: "denied" });
    expect(await db.savedView.count({ where: { ownerId: a.client.membershipId } })).toBe(0);
  });

  it("a Member and a Guest may keep personal views; only Admin and Manager the Dashboard's", async () => {
    const { a } = await world();
    expect((await save(a.guest, "Guest view")).status).toBe("saved");
    expect((await save(a.guest, "Guest work", "group=status", "MY_WORK")).status).toBe("saved");
    expect(await listSavedViews(a.neha, "DASHBOARD", db)).toBeNull();
    expect(await listSavedViews(a.guest, "DASHBOARD", db)).toBeNull();
    expect(await listSavedViews(a.manager, "DASHBOARD", db)).toEqual([]);
    expect(await listSavedViews(a.admin, "DASHBOARD", db)).toEqual([]);
  });
});

// ---- S53: sharing with the team ----

// Wednesday 9 Dec 2026.
const NOW = new Date("2026-12-09T04:30:00Z");

let taskNumber = 0;

/** A workspace with two companies, two Managers (one each), a Member, a Guest and a client user. */
async function office() {
  const seeded = await seedTwoWorkspaces(db);
  const { workspaceId } = seeded.a;
  const admin = await person(workspaceId, "ADMIN", "Priya Sharma");
  const arjun = await person(workspaceId, "MANAGER", "Arjun Mehta");
  const rahul = await person(workspaceId, "MANAGER", "Rahul Verma");
  const neha = await person(workspaceId, "MEMBER", "Neha Iyer");
  const farah = await person(workspaceId, "GUEST", "Farah Khan");
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  const north = await data.clients.create("Northstar Clinics");
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  await data.clients.addManagers(north.id, [rahul.membershipId]);
  const client = await person(workspaceId, "CLIENT", "Asha");
  const statuses = await workspaceStatuses(data);
  const add = (title: string, clientId: string, owner: WorkActor) =>
    db.task.create({
      data: {
        workspaceId,
        number: ++taskNumber,
        title,
        ownerId: owner.membershipId,
        assignedById: admin.membershipId,
        statusId: statuses[0].id,
        priority: "MEDIUM",
        clientId,
      },
    });
  await add("Acme for Neha", acme.id, neha);
  await add("Acme for Farah", acme.id, farah);
  await add("Acme for Arjun", acme.id, arjun);
  await add("North for Neha", north.id, neha);
  await add("North for Rahul", north.id, rahul);
  return { seeded, admin, arjun, rahul, neha, farah, client, acme, north };
}

/** What the viewer's own list holds for a view's stored query. */
async function opened(actor: WorkActor, query: string) {
  return (await filteredTasks(actor, new URLSearchParams(query), NOW, db))!.list.rows
    .map((row) => row.title)
    .sort();
}

const shareQuery = (o: Awaited<ReturnType<typeof office>>) =>
  `client=${o.acme.id}&client=${o.north.id}&group=client`;

describe("who may share", () => {
  it("an Admin or Manager shares; a Member or Guest cannot, in either way", async () => {
    const o = await office();
    for (const who of [o.admin, o.arjun]) {
      expect(
        await saveView(who, "TASKS", `Shared by ${who.role}`, "group=client", db, true),
      ).toMatchObject({ status: "saved", view: { shared: true, mine: true, canUnshare: true } });
      const mine = await save(who, `Personal ${who.role}`);
      if (mine.status !== "saved") throw new Error("not saved");
      expect(mine.view).toMatchObject({ shared: false, canShare: true });
      expect(await shareView(who, mine.view.id, db)).toMatchObject({
        status: "saved",
        view: { shared: true, canShare: false, canUnshare: true },
      });
    }
    for (const who of [o.neha, o.farah]) {
      expect(await saveView(who, "TASKS", "Try", "group=client", db, true)).toEqual({
        status: "denied",
      });
      const mine = await save(who, "Personal");
      if (mine.status !== "saved") throw new Error("not saved");
      expect(mine.view).toMatchObject({ shared: false, canShare: false });
      expect(await shareView(who, mine.view.id, db)).toEqual({ status: "denied" });
      expect((await db.savedView.findUniqueOrThrow({ where: { id: mine.view.id } })).shared).toBe(false);
    }
  });

  it("only the creator shares or stops sharing a view, an Admin included", async () => {
    const o = await office();
    const made = await save(o.arjun, "Arjun's");
    if (made.status !== "saved") throw new Error("not saved");
    expect(await shareView(o.admin, made.view.id, db)).toMatchObject({ error: "gone" });
    expect(await shareView(o.rahul, made.view.id, db)).toMatchObject({ error: "gone" });
    expect(await shareView(o.arjun, made.view.id, db)).toMatchObject({ status: "saved" });
    // Sharing again is as asked.
    expect(await shareView(o.arjun, made.view.id, db)).toMatchObject({ view: { shared: true } });
    for (const other of [o.admin, o.rahul, o.neha]) {
      expect(await unshareView(other, made.view.id, db)).toMatchObject({ error: "gone" });
    }
    expect((await db.savedView.findUniqueOrThrow({ where: { id: made.view.id } })).shared).toBe(true);
    expect(await unshareView(o.arjun, made.view.id, db)).toMatchObject({
      status: "saved",
      view: { shared: false },
    });
  });

  it("a creator who is no longer a Manager can still stop sharing", async () => {
    const o = await office();
    const made = await saveView(o.arjun, "TASKS", "Shared", "group=client", db, true);
    if (made.status !== "saved") throw new Error("not saved");
    const demoted: WorkActor = { ...o.arjun, role: "MEMBER" };
    expect(await shareView(demoted, made.view.id, db)).toEqual({ status: "denied" });
    expect(await unshareView(demoted, made.view.id, db)).toMatchObject({
      status: "saved",
      view: { shared: false },
    });
  });
});

describe("who sees and opens a shared view", () => {
  it("lists others' shared views after one's own, with who shared it; never their personal ones", async () => {
    const o = await office();
    await saveView(o.rahul, "TASKS", "Rahul shared", "group=status", db, true);
    await save(o.rahul, "Rahul private", "group=client");
    await save(o.neha, "Neha mine", "group=client");
    const list = (await listSavedViews(o.neha, "TASKS", db))!;
    expect(list.map((v) => [v.name, v.mine, v.shared])).toEqual([
      ["Neha mine", true, false],
      ["Rahul shared", false, true],
    ]);
    expect(list[1]).toMatchObject({
      ownerName: "Rahul Verma",
      canChange: false,
      canShare: false,
      canUnshare: false,
    });
    // Rahul sees his own, both, and not Neha's.
    const own = (await listSavedViews(o.rahul, "TASKS", db))!;
    expect(own.map((v) => v.name)).toEqual(["Rahul private", "Rahul shared"]);
    // Other pages have their own lists.
    expect(await listSavedViews(o.neha, "MY_WORK", db)).toEqual([]);
  });

  it("opens by id for anyone who may use the page, and for nobody else", async () => {
    const o = await office();
    const shared = await saveView(o.admin, "TASKS", "For all", "group=client", db, true);
    const personal = await save(o.admin, "Just mine");
    if (shared.status !== "saved" || personal.status !== "saved") throw new Error("not saved");
    for (const who of [o.arjun, o.rahul, o.neha, o.farah]) {
      expect(await getSavedView(who, "TASKS", shared.view.id, db), who.role).toMatchObject({
        name: "For all",
        ownerName: "Priya Sharma",
        mine: false,
      });
      expect(await getSavedView(who, "TASKS", personal.view.id, db)).toBeNull();
      // On another page the same id is not found.
      expect(await getSavedView(who, "MY_WORK", shared.view.id, db)).toBeNull();
    }
  });

  it("a Member does not get Dashboard views even when shared; a Manager does", async () => {
    const o = await office();
    await saveView(o.admin, "DASHBOARD", "Dash for all", "group=client", db, true);
    const row = await db.savedView.findFirstOrThrow({
      where: { workspaceId: o.admin.workspaceId, name: "Dash for all" },
    });
    expect(await listSavedViews(o.neha, "DASHBOARD", db)).toBeNull();
    expect(await getSavedView(o.neha, "DASHBOARD", row.id, db)).toBeNull();
    expect(await getSavedView(o.farah, "DASHBOARD", row.id, db)).toBeNull();
    expect((await listSavedViews(o.arjun, "DASHBOARD", db))!.map((v) => v.name)).toEqual([
      "Dash for all",
    ]);
  });

  it("never reaches another workspace's shared views", async () => {
    const one = await office();
    const two = await office();
    const theirs = await saveView(two.admin, "TASKS", "Theirs", "group=client", db, true);
    if (theirs.status !== "saved") throw new Error("not saved");
    expect(await listSavedViews(one.neha, "TASKS", db)).toEqual([]);
    expect(await getSavedView(one.admin, "TASKS", theirs.view.id, db)).toBeNull();
    expect(await saveCopy(one.arjun, theirs.view.id, "Copy", db)).toMatchObject({ error: "gone" });
    expect(await renameView(one.admin, theirs.view.id, "Mine", db)).toMatchObject({ error: "gone" });
    expect(await deleteView(one.admin, theirs.view.id, db)).toEqual({ status: "gone" });
    expect(await unshareView(one.admin, theirs.view.id, db)).toMatchObject({ error: "gone" });
    expect((await db.savedView.findUniqueOrThrow({ where: { id: theirs.view.id } })).shared).toBe(true);
  });
});

describe("a shared view is read with the viewer's own permissions", () => {
  it("returns each viewer only their own permitted tasks, never the creator's", async () => {
    const o = await office();
    // Rahul has Northstar; Arjun has Acme; the query names both.
    const query = shareQuery(o);
    const made = await saveView(o.rahul, "TASKS", "Both clients", query, db, true);
    if (made.status !== "saved") throw new Error("not saved");
    const stored = made.view.query;
    // The creator sees what he may: Northstar only.
    expect(await opened(o.rahul, stored)).toEqual(["North for Neha", "North for Rahul"]);
    // Arjun (narrower on Northstar) sees only Acme; the stored id he cannot use returns nothing of Northstar.
    expect(await opened(o.arjun, stored)).toEqual(["Acme for Arjun", "Acme for Farah", "Acme for Neha"]);
    // An Admin sees both companies.
    expect(await opened(o.admin, stored)).toHaveLength(5);
    // A Member sees only the tasks she owns. A Guest has no client list to
    // filter by, so those ids are ones she cannot use; with a filter she may
    // use she gets only her own task, never anyone else's.
    expect(await opened(o.neha, stored)).toEqual(["Acme for Neha", "North for Neha"]);
    expect(await opened(o.farah, stored)).toEqual([]);
    expect(await opened(o.farah, "group=assignee")).toEqual(["Acme for Farah"]);
  });

  it("a Member's and a Guest's own scope holds for a grouped, unfiltered view too", async () => {
    const o = await office();
    const made = await saveView(o.admin, "TASKS", "By assignee", "group=assignee", db, true);
    if (made.status !== "saved") throw new Error("not saved");
    const found = (await filteredTasks(o.neha, new URLSearchParams(made.view.query), NOW, db))!;
    expect(found.list.rows.map((row) => row.title).sort()).toEqual(["Acme for Neha", "North for Neha"]);
    expect(found.list.total).toBe(2);
    expect(found.list.grouping?.groups).toBe(1);
  });
});

describe("changing a shared view", () => {
  it("the creator or an Admin renames, updates and deletes; others only copy", async () => {
    const o = await office();
    const made = await saveView(o.arjun, "TASKS", "Weekly review", "group=client", db, true);
    if (made.status !== "saved") throw new Error("not saved");
    const id = made.view.id;
    for (const other of [o.rahul, o.neha, o.farah]) {
      expect(await renameView(other, id, "Mine now", db), other.role).toMatchObject({ error: "gone" });
      expect(await updateView(other, id, "group=status", db)).toMatchObject({ error: "gone" });
      expect(await deleteView(other, id, db)).toEqual({ status: "gone" });
      expect((await getSavedView(other, "TASKS", id, db))!.canChange).toBe(false);
    }
    expect(await getSavedView(o.admin, "TASKS", id, db)).toMatchObject({
      canChange: true,
      canUnshare: false,
      canShare: false,
    });
    expect(await renameView(o.admin, id, "Renamed by Admin", db)).toMatchObject({
      status: "saved",
      view: { name: "Renamed by Admin", ownerName: "Arjun Mehta", shared: true },
    });
    expect(await updateView(o.admin, id, "group=status", db)).toMatchObject({
      view: { query: "group=status", shared: true },
    });
    // The owner is the same, and the Admin could not take it back from the team.
    expect(await unshareView(o.admin, id, db)).toMatchObject({ error: "gone" });
    expect((await db.savedView.findUniqueOrThrow({ where: { id } })).ownerId).toBe(o.arjun.membershipId);
    expect(await deleteView(o.admin, id, db)).toEqual({ status: "deleted" });
    expect(await getSavedView(o.neha, "TASKS", id, db)).toBeNull();
  });

  it("an Admin has no way into an unshared view of someone else's", async () => {
    const o = await office();
    const made = await saveView(o.arjun, "TASKS", "Back to personal", "group=client", db, true);
    if (made.status !== "saved") throw new Error("not saved");
    await unshareView(o.arjun, made.view.id, db);
    expect(await getSavedView(o.admin, "TASKS", made.view.id, db)).toBeNull();
    expect(await deleteView(o.admin, made.view.id, db)).toEqual({ status: "gone" });
    expect(await renameView(o.admin, made.view.id, "X", db)).toMatchObject({ error: "gone" });
    expect(await saveCopy(o.neha, made.view.id, "Copy", db)).toMatchObject({ error: "gone" });
  });

  it("a copy of a shared view is the copier's own personal view and leaves the original alone", async () => {
    const o = await office();
    const made = await saveView(o.rahul, "TASKS", "Weekly review", "group=client&priority=high", db, true);
    if (made.status !== "saved") throw new Error("not saved");
    const copy = await saveCopy(o.neha, made.view.id, "Weekly review", db);
    // Same name is fine: names are per person.
    expect(copy).toMatchObject({
      status: "saved",
      view: { name: "Weekly review", shared: false, mine: true, query: "priority=high&group=client" },
    });
    expect(await saveCopy(o.neha, made.view.id, "WEEKLY  review", db)).toMatchObject({ error: "taken" });
    expect(await saveCopy(o.farah, made.view.id, "Farah's copy", db)).toMatchObject({ status: "saved" });
    const original = await db.savedView.findUniqueOrThrow({ where: { id: made.view.id } });
    expect(original).toMatchObject({ shared: true, ownerId: o.rahul.membershipId, name: "Weekly review" });
    // The copier can now change theirs, and it is not visible to others.
    expect(await listSavedViews(o.arjun, "TASKS", db)).toHaveLength(1);
  });

  it("stopping sharing or deleting makes the view not available to others, with no difference between them", async () => {
    const o = await office();
    const made = await saveView(o.admin, "TASKS", "Temporary", "group=client", db, true);
    if (made.status !== "saved") throw new Error("not saved");
    expect(await getSavedView(o.neha, "TASKS", made.view.id, db)).not.toBeNull();
    await unshareView(o.admin, made.view.id, db);
    expect(await getSavedView(o.neha, "TASKS", made.view.id, db)).toBeNull();
    expect(await listSavedViews(o.neha, "TASKS", db)).toEqual([]);
    expect(await getSavedView(o.neha, "TASKS", "sv_never_was", db)).toBeNull();
    await shareView(o.admin, made.view.id, db);
    expect(await getSavedView(o.neha, "TASKS", made.view.id, db)).not.toBeNull();
    await deleteView(o.admin, made.view.id, db);
    expect(await getSavedView(o.neha, "TASKS", made.view.id, db)).toBeNull();
  });

  it("a shared view outlives a deactivated creator, and an Admin can still remove it", async () => {
    const o = await office();
    const made = await saveView(o.rahul, "TASKS", "Rahul's weekly", "group=client", db, true);
    if (made.status !== "saved") throw new Error("not saved");
    await db.membership.update({
      where: { id: o.rahul.membershipId },
      data: { deactivatedAt: new Date() },
    });
    const seen = (await listSavedViews(o.neha, "TASKS", db))!;
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ name: "Rahul's weekly", ownerName: "Rahul Verma", canChange: false });
    expect(await getSavedView(o.neha, "TASKS", made.view.id, db)).not.toBeNull();
    expect(await deleteView(o.neha, made.view.id, db)).toEqual({ status: "gone" });
    expect(await deleteView(o.admin, made.view.id, db)).toEqual({ status: "deleted" });
    expect(await listSavedViews(o.neha, "TASKS", db)).toEqual([]);
  });
});

describe("a client user and shared views", () => {
  it("lists, opens, copies, shares and changes nothing, however it is shared", async () => {
    const o = await office();
    const made = await saveView(o.admin, "TASKS", "For the team", "group=client", db, true);
    if (made.status !== "saved") throw new Error("not saved");
    const id = made.view.id;
    expect(await listSavedViews(o.client, "TASKS", db)).toBeNull();
    expect(await getSavedView(o.client, "TASKS", id, db)).toBeNull();
    expect(await saveCopy(o.client, id, "Copy", db)).toEqual({ status: "denied" });
    expect(await shareView(o.client, id, db)).toEqual({ status: "denied" });
    expect(await unshareView(o.client, id, db)).toEqual({ status: "denied" });
    expect(await saveView(o.client, "TASKS", "Mine", "group=client", db, true)).toEqual({ status: "denied" });
    expect(await renameView(o.client, id, "Mine", db)).toEqual({ status: "denied" });
    expect(await updateView(o.client, id, "group=status", db)).toEqual({ status: "denied" });
    expect(await deleteView(o.client, id, db)).toEqual({ status: "denied" });
    const row = await db.savedView.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ name: "For the team", shared: true });
    expect(await db.savedView.count({ where: { ownerId: o.client.membershipId } })).toBe(0);
  });
});
