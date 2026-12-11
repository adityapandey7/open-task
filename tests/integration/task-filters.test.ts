// S49: the six core filters against a real database. They combine (AND across
// fields, OR within one), and the viewer's own scope always holds: a value the
// viewer may not use, such as another workspace's client or a client a Manager
// is not assigned to, matches nothing and is never named. Every assertion is on
// rows this file created, in workspaces it made.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import {
  countMatching,
  filteredTasks,
  filterOptions,
} from "../../src/server/work/task-query";
import { workspaceStatuses } from "../../src/server/work/statuses";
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
  const farah = await person(workspaceId, "GUEST", "Farah");
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  const north = await data.clients.create("Northstar");
  const client = await person(workspaceId, "CLIENT", "Asha", acme.id);
  const launch = await db.project.create({
    data: { workspaceId, clientId: acme.id, name: "Launch" },
  });
  const statuses = await workspaceStatuses(data);
  const status = (name: string) => statuses.find((s) => s.name === name)!;
  const add = (
    clientId: string | null,
    extra: {
      owner?: WorkActor;
      by?: WorkActor;
      status?: string;
      priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
      projectId?: string;
    } = {},
  ) =>
    db.task.create({
      data: {
        workspaceId,
        number: ++counter,
        title: `Task ${counter}`,
        ownerId: (extra.owner ?? neha).membershipId,
        assignedById: (extra.by ?? admin).membershipId,
        statusId: status(extra.status ?? "Not started").id,
        priority: extra.priority ?? "MEDIUM",
        clientId,
        projectId: extra.projectId ?? null,
      },
    });
  // Acme: five tasks; Northstar: two; no client: one.
  await add(acme.id, { priority: "HIGH", status: "In progress", projectId: launch.id });
  await add(acme.id, { priority: "HIGH", status: "Under review", by: arjun });
  await add(acme.id, { priority: "URGENT", status: "In progress", owner: arjun });
  await add(acme.id, { priority: "LOW" });
  await add(acme.id, { priority: "HIGH", status: "In progress", by: arjun });
  await add(north.id, { priority: "HIGH", status: "In progress" });
  await add(north.id, { priority: "LOW", owner: arjun });
  await add(null, { priority: "MEDIUM" });
  return { workspaceId, admin, arjun, neha, farah, client, acme, north, launch, statuses };
}
type World = Awaited<ReturnType<typeof build>>;

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

const q = (search: string) => new URLSearchParams(search);
const total = async (actor: WorkActor, search: string) =>
  (await filteredTasks(actor, q(search), NOW, db))!.list.total;
const id = (w: World, name: string) => w.statuses.find((s) => s.name === name)!.id;

describe("combining the six filters", () => {
  it("shows only tasks matching all of them", async () => {
    const { a } = await world();
    const { admin, acme, north, launch, neha, arjun } = a;
    expect(await total(admin, "")).toBe(8);
    expect(await total(admin, `client=${acme.id}`)).toBe(5);
    // OR within a field.
    expect(await total(admin, `client=${acme.id}&client=${north.id}`)).toBe(7);
    // AND across fields.
    expect(await total(admin, `client=${acme.id}&priority=high`)).toBe(3);
    expect(
      await total(admin, `client=${acme.id}&priority=high&status=${id(a, "In progress")}`),
    ).toBe(2);
    expect(
      await total(
        admin,
        `client=${acme.id}&priority=high&status=${id(a, "In progress")}&assignedBy=${arjun.membershipId}`,
      ),
    ).toBe(1);
    expect(await total(admin, `project=${launch.id}`)).toBe(1);
    expect(await total(admin, `assignee=${arjun.membershipId}`)).toBe(2);
    expect(
      await total(admin, `assignee=${neha.membershipId}&priority=urgent`),
    ).toBe(0);
    expect(
      await total(admin, `priority=urgent&priority=low`),
    ).toBe(3);
  });

  it("returns to the first page's rows and reports the unfiltered total", async () => {
    const { a } = await world();
    const found = (await filteredTasks(a.admin, q(`client=${a.north.id}&page=9`), NOW, db))!;
    expect(found.list.total).toBe(2);
    expect(found.list.page).toBe(1);
    expect(found.everything).toBe(8);
    expect(found.forcedEmpty).toBe(false);
  });

  it("counts the same as the list, whatever the page", async () => {
    const { a } = await world();
    const search = `client=${a.acme.id}&priority=high&page=3`;
    expect(await countMatching(a.admin, q(search), NOW, db)).toBe(
      await total(a.admin, search),
    );
  });
});

describe("a value the viewer may not use", () => {
  it("another workspace's client returns nothing, even for an Admin", async () => {
    const { a, b } = await world();
    const found = (await filteredTasks(a.admin, q(`client=${b.acme.id}`), NOW, db))!;
    expect(found.list.total).toBe(0);
    expect(found.list.rows).toEqual([]);
    expect(found.forcedEmpty).toBe(true);
    // Same for a project, a person and a status of the other workspace.
    for (const search of [
      `project=${b.launch.id}`,
      `assignee=${b.neha.membershipId}`,
      `assignedBy=${b.admin.membershipId}`,
      `status=${id(b, "In progress")}`,
    ]) {
      expect(await total(a.admin, search)).toBe(0);
    }
    expect(await countMatching(a.admin, q(`client=${b.acme.id}`), NOW, db)).toBe(0);
  });

  it("a Manager is shown nothing of a client they are not assigned to", async () => {
    const { a } = await world();
    const found = (await filteredTasks(a.arjun, q(`client=${a.north.id}`), NOW, db))!;
    expect(found.list.total).toBe(0);
    expect(found.forcedEmpty).toBe(true);
    // A usable value beside it still filters; the other one adds nothing.
    expect(await total(a.arjun, `client=${a.acme.id}&client=${a.north.id}`)).toBe(5);
    // The Manager's own scope is five tasks, however the query is built.
    expect(await total(a.arjun, "")).toBe(5);
    expect(await total(a.arjun, `priority=low&priority=high&priority=urgent&priority=medium`)).toBe(5);
  });

  it("a Member and a Guest keep to their own tasks", async () => {
    const { a, b } = await world();
    expect(await total(a.neha, "")).toBe(6);
    expect(await total(a.neha, `client=${a.north.id}`)).toBe(1);
    expect(await total(a.neha, `client=${b.north.id}`)).toBe(0);
    expect((await filteredTasks(a.neha, q(`client=${b.north.id}`), NOW, db))!.forcedEmpty).toBe(true);
    // Arjun's tasks are not Neha's to see, filter or no filter.
    expect(await total(a.neha, `assignee=${a.arjun.membershipId}`)).toBe(0);
    expect(await total(a.farah, "")).toBe(0);
    expect(await total(a.farah, `client=${a.acme.id}`)).toBe(0);
  });

  it("gives a Client user no list at all", async () => {
    const { a } = await world();
    expect(await filteredTasks(a.client, q(`client=${a.acme.id}`), NOW, db)).toBeNull();
    expect(await countMatching(a.client, q(""), NOW, db)).toBeNull();
  });

  it("hostile values are dropped, not errors", async () => {
    const { a } = await world();
    expect(
      await total(a.admin, "client=%00&client=" + "x".repeat(500) + "&priority=nope&status="),
    ).toBe(8);
  });
});

describe("the options a viewer is offered", () => {
  it("come only from what they can see", async () => {
    const { a, b } = await world();
    const admin = (await filterOptions(a.admin, db))!;
    expect(admin.clients.map((c) => c.id).sort()).toEqual(
      [a.acme.id, a.north.id].sort(),
    );
    const manager = (await filterOptions(a.arjun, db))!;
    expect(manager.clients.map((c) => c.id)).toEqual([a.acme.id]);
    expect(manager.projects.map((p) => p.id)).toEqual([a.launch.id]);
    const member = (await filterOptions(a.neha, db))!;
    expect(await filterOptions(a.client, db)).toBeNull();
    expect(member.clients.map((c) => c.id).sort()).toEqual(
      [a.acme.id, a.north.id].sort(),
    );
    // Nothing of the other workspace appears for anyone.
    for (const options of [admin, manager, member]) {
      const ids = [
        ...options.clients,
        ...options.projects,
        ...options.assignees,
        ...options.assignedBy,
        ...options.statuses,
      ].map((option) => option.id);
      for (const foreign of [
        b.acme.id,
        b.north.id,
        b.launch.id,
        b.admin.membershipId,
        b.neha.membershipId,
        id(b, "In progress"),
      ]) {
        expect(ids).not.toContain(foreign);
      }
      expect(options.assignees.map((o) => o.id)).not.toContain(a.client.membershipId);
    }
    expect(manager.projects[0].note).toBe("Acme Retail");
    // Only an Admin is offered everyone; others, the people on their own tasks.
    expect(admin.assignees.map((o) => o.id)).toContain(a.farah.membershipId);
    expect(member.assignees.map((o) => o.id).sort()).toEqual(
      [a.admin.membershipId, a.arjun.membershipId, a.neha.membershipId].sort(),
    );
    expect(member.assignees.map((o) => o.id)).not.toContain(a.farah.membershipId);
    expect(manager.assignees.map((o) => o.id)).not.toContain(a.farah.membershipId);
  });
});
