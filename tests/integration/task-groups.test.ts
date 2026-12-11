// S51: grouping a task list against a real database. Headings carry the full
// count of the group after every filter, rows are ordered by group and then by
// due date and paged 25 at a time (a group may continue onto the next page),
// and a group name is only ever read for a task the viewer may see. Every
// assertion is on rows this file created, in workspaces it made.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { forWorkspace, type ScopedData } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import { workspaceStatuses } from "../../src/server/work/statuses";
import { filteredTasks } from "../../src/server/work/task-query";
import { taskPage } from "../../src/server/work/tasks";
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

const NOW = new Date("2026-12-09T04:30:00Z");
type Role = WorkActor["role"];

async function person(
  workspaceId: string,
  role: Role,
  name: string,
  clientId: string | null = null,
): Promise<WorkActor> {
  const user = await db.user.create({
    data: { email: `${randomUUID()}@example.test`, name },
  });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId },
  });
  return { workspaceId, membershipId: id, role, clientId };
}

let counter = 0;

async function build(seeded: { workspaceId: string; membershipId: string }) {
  const { workspaceId } = seeded;
  const admin: WorkActor = { ...seeded, role: "ADMIN" };
  const arjun = await person(workspaceId, "MANAGER", "Arjun");
  const neha = await person(workspaceId, "MEMBER", "Neha");
  const rahul = await person(workspaceId, "MEMBER", "Rahul");
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  const north = await data.clients.create("Northstar");
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  const launch = await data.projects.create(acme.id, "Store launch");
  const statuses = await workspaceStatuses(data);
  const status = (name: string) => statuses.find((s) => s.name === name)!;

  const add = (
    title: string,
    extra: {
      client?: string | null;
      project?: string;
      owner?: WorkActor;
      status?: string;
      due?: string;
    } = {},
  ) =>
    db.task.create({
      data: {
        workspaceId,
        number: ++counter,
        title,
        ownerId: (extra.owner ?? neha).membershipId,
        assignedById: admin.membershipId,
        statusId: status(extra.status ?? "In progress").id,
        priority: "MEDIUM",
        clientId: extra.client === undefined ? acme.id : extra.client,
        projectId: extra.project ?? null,
        dueDate: extra.due ? new Date(`${extra.due}T00:00:00Z`) : null,
      },
    });

  await add("A late", { due: "2026-12-05", project: launch.id });
  await add("A early", { due: "2026-12-01", project: launch.id });
  await add("A undated", { owner: rahul, status: "Completed" });
  await add("N one", { client: north.id, due: "2026-12-03", owner: rahul });
  await add("N two", { client: north.id, due: "2026-12-02" });
  await add("Loose", { client: null, due: "2026-12-04" });
  return { workspaceId, admin, arjun, neha, rahul, acme, north, launch, data, add };
}
type World = Awaited<ReturnType<typeof build>>;

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

const q = (search: string) => new URLSearchParams(search);
const grouped = async (actor: WorkActor, search: string) =>
  (await filteredTasks(actor, q(search), NOW, db))!.list;
const headings = (list: Awaited<ReturnType<typeof grouped>>) =>
  list.grouping!.sections.map((s) => [s.name, s.count]);

describe("grouping a task list", () => {
  it("by client: names A to Z, no client last, full counts, due date inside", async () => {
    const { a } = await world();
    const list = await grouped(a.admin, "group=client");
    expect(headings(list)).toEqual([
      ["Acme Retail", 3],
      ["Northstar", 2],
      ["No client", 1],
    ]);
    expect(list.total).toBe(6);
    expect(list.rows.map((row) => row.title)).toEqual([
      "A early",
      "A late",
      "A undated",
      "N two",
      "N one",
      "Loose",
    ]);
    // Later first flips the rows inside each group, not the groups.
    const latest = await grouped(a.admin, "group=client&order=latest");
    expect(headings(latest).map(([name]) => name)).toEqual([
      "Acme Retail",
      "Northstar",
      "No client",
    ]);
    expect(latest.rows.map((row) => row.title)).toEqual([
      "A late",
      "A early",
      "A undated",
      "N one",
      "N two",
      "Loose",
    ]);
  });

  it("by assignee, status and project", async () => {
    const { a } = await world();
    expect(headings(await grouped(a.admin, "group=assignee"))).toEqual([
      ["Neha", 4],
      ["Rahul", 2],
    ]);
    // Workflow order, not A to Z: In progress comes before Completed.
    expect(headings(await grouped(a.admin, "group=status"))).toEqual([
      ["In progress", 5],
      ["Completed", 1],
    ]);
    const byProject = await grouped(a.admin, "group=project");
    expect(headings(byProject)).toEqual([
      ["Store launch", 2],
      ["No project", 4],
    ]);
    // The client sits beside the project's name.
    expect(byProject.grouping!.sections[0].sub).toBe("Acme Retail");
  });

  it("filters still apply: counts are of the filtered tasks", async () => {
    const { a } = await world();
    const list = await grouped(
      a.admin,
      `group=client&client=${a.north.id}&client=${a.acme.id}&due=overdue&open=1`,
    );
    // Overdue and open: everything dated before 9 Dec except the Completed one.
    expect(headings(list)).toEqual([
      ["Acme Retail", 2],
      ["Northstar", 2],
    ]);
    expect(list.total).toBe(4);
    const none = await grouped(a.admin, `group=client&client=${randomUUID()}`);
    expect(none.total).toBe(0);
    expect(none.grouping!.sections).toEqual([]);
  });

  it("a group continues across pages, with the same full count", async () => {
    const { a } = await world();
    // 30 more Acme tasks: 33 in all, so Acme runs from page 1 into page 2.
    for (let i = 0; i < 30; i++) {
      await a.add(`Bulk ${String(i).padStart(2, "0")}`, {
        due: `2026-11-${String((i % 28) + 1).padStart(2, "0")}`,
      });
    }
    const first = await grouped(a.admin, "group=client");
    const second = await grouped(a.admin, "group=client&page=2");
    expect(first.total).toBe(36);
    expect(first.pages).toBe(2);
    expect(first.rows).toHaveLength(25);
    expect(first.grouping!.sections).toHaveLength(1);
    expect(first.grouping!.sections[0]).toMatchObject({
      name: "Acme Retail",
      count: 33,
      before: 0,
    });
    expect(first.grouping!.sections[0].rows).toHaveLength(25);
    expect(headings(second)).toEqual([
      ["Acme Retail", 33],
      ["Northstar", 2],
      ["No client", 1],
    ]);
    expect(second.grouping!.sections[0].before).toBe(25);
    expect(second.grouping!.sections[0].rows).toHaveLength(8);
    // Every task shows up exactly once across the pages.
    const keys = [...first.rows, ...second.rows].map((row) => row.key);
    expect(new Set(keys).size).toBe(36);
    // No grouping: the same address without it is the flat list.
    expect((await grouped(a.admin, "page=2")).grouping).toBeUndefined();
  });

  it("a bad grouping falls back to a flat list and is named", async () => {
    const { a } = await world();
    const found = (await filteredTasks(a.admin, q("group=owner"), NOW, db))!;
    expect(found.list.grouping).toBeUndefined();
    expect(found.query.group).toBeNull();
    expect(found.ignored).toEqual(["grouping"]);
    expect(found.list.total).toBe(6);
  });
});

describe("what a group may name", () => {
  it("a Manager never sees an unassigned client's name or tasks as a group", async () => {
    const { a, b } = await world();
    const list = await grouped(a.arjun, "group=client");
    expect(headings(list)).toEqual([["Acme Retail", 3]]);
    expect(JSON.stringify(list)).not.toContain("Northstar");
    expect(JSON.stringify(list)).not.toContain(b.acme.id);
    // Asking for the unassigned client by id changes nothing for them.
    const forced = await grouped(a.arjun, `group=client&client=${a.north.id}`);
    expect(forced.grouping!.sections).toEqual([]);
    const people = await grouped(a.arjun, "group=assignee");
    expect(headings(people)).toEqual([
      ["Neha", 2],
      ["Rahul", 1],
    ]);
  });

  it("a Member sees only the groups of their own tasks", async () => {
    const { a } = await world();
    const list = await grouped(a.rahul, "group=client");
    expect(headings(list)).toEqual([
      ["Acme Retail", 1],
      ["Northstar", 1],
    ]);
    expect(headings(await grouped(a.rahul, "group=assignee"))).toEqual([
      ["Rahul", 2],
    ]);
  });

  it("another workspace's rows and names never appear", async () => {
    const { a, b } = await world();
    await b.add("Only in B", { client: (await b.data.clients.create("B secret")).id });
    const list = await grouped(a.admin, "group=client");
    expect(JSON.stringify(list)).not.toContain("B secret");
    expect(list.total).toBe(6);
  });

  it("a client user has no list, grouped or not", async () => {
    const { a } = await world();
    const user = await person(a.workspaceId, "CLIENT", "Asha", a.acme.id);
    expect(await filteredTasks(user, q("group=client"), NOW, db)).toBeNull();
  });
});

describe("count and rows must agree", () => {
  const fake = (counts: unknown, rows: number): Pick<ScopedData, "tasks"> =>
    ({
      tasks: {
        count: async () => 3,
        groupCounts: async () => counts,
        page: async () =>
          Array.from({ length: rows }, () => {
            throw new Error("not used");
          }),
      },
    }) as unknown as Pick<ScopedData, "tasks">;

  const asked = { page: 1, order: "soonest" } as const;

  it("throws when the headings do not add up to the total", async () => {
    const data = fake(
      [{ key: "x", name: "X", sub: null, position: 0, count: 2 }],
      0,
    );
    await expect(taskPage(data, {}, asked, "client")).rejects.toThrow(
      /do not add up/,
    );
  });

  it("throws when a group yields fewer rows than counted", async () => {
    const data = fake(
      [{ key: "x", name: "X", sub: null, position: 0, count: 3 }],
      0,
    );
    await expect(taskPage(data, {}, asked, "client")).rejects.toThrow(
      /fewer tasks/,
    );
  });
});
