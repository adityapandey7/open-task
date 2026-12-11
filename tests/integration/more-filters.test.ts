// S50: the due-date, approval-state and tag filters against a real database.
// They combine with the S49 filters (OR within a field, AND across), the tag
// options are only tags on tasks the viewer can see, and a tag id the viewer may
// not use (another workspace's, or one that only a Manager's unassigned client
// carries) returns nothing and names nothing. Every assertion is on rows this
// file created, in workspaces it made.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { ignoredFilters } from "../../src/lib/task-query";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import { workspaceStatuses } from "../../src/server/work/statuses";
import {
  countMatching,
  filteredTasks,
  filterOptions,
} from "../../src/server/work/task-query";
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

// Wednesday 9 Dec 2026, 10:00 in the workspace's Asia/Kolkata: the week is
// Monday 7 to Sunday 13 December.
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
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  const client = await person(workspaceId, "CLIENT", "Asha", acme.id);
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  const north = await data.clients.create("Northstar");
  const statuses = await workspaceStatuses(data);
  const status = (name: string) => statuses.find((s) => s.name === name)!;

  const add = async (
    title: string,
    clientId: string,
    extra: {
      due?: string;
      status?: string;
      approval?: "NONE" | "PENDING" | "APPROVED" | "CHANGES_REQUESTED";
      tags?: string[];
      owner?: WorkActor;
      priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
    } = {},
  ) => {
    const task = await db.task.create({
      data: {
        workspaceId,
        number: ++counter,
        title,
        ownerId: (extra.owner ?? neha).membershipId,
        assignedById: admin.membershipId,
        statusId: status(extra.status ?? "In progress").id,
        priority: extra.priority ?? "MEDIUM",
        clientId,
        dueDate: extra.due ? new Date(`${extra.due}T00:00:00Z`) : null,
      },
    });
    if (extra.approval) {
      await db.task.update({
        where: { id: task.id },
        data: { approvalState: extra.approval },
      });
    }
    for (const name of extra.tags ?? []) {
      const tag = await data.tags.ensure(name);
      await data.tags.attach(task.id, tag.id);
    }
    return task;
  };

  // Acme (Arjun's): six tasks. Northstar (not his): two.
  await add("Sunday before", acme.id, { due: "2026-12-06", tags: ["print"] });
  await add("Monday", acme.id, {
    due: "2026-12-07",
    approval: "PENDING",
    tags: ["print", "urgent-fix"],
    priority: "HIGH",
  });
  await add("Sunday end", acme.id, {
    due: "2026-12-13",
    approval: "APPROVED",
    tags: ["social"],
  });
  await add("Monday next", acme.id, {
    due: "2026-12-14",
    approval: "CHANGES_REQUESTED",
  });
  await add("Undated", acme.id);
  await add("Done on Monday", acme.id, { due: "2026-12-07", status: "Completed" });
  await add("North pending", north.id, {
    due: "2026-12-10",
    approval: "PENDING",
    tags: ["north-only", "print"],
  });
  await add("North plain", north.id, { due: "2026-12-01" });
  // A tag nothing carries.
  await data.tags.ensure("unused");
  return { workspaceId, admin, arjun, neha, client, acme, north, data };
}
type World = Awaited<ReturnType<typeof build>>;

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

const q = (search: string) => new URLSearchParams(search);
const titles = async (actor: WorkActor, search: string) =>
  (await filteredTasks(actor, q(search), NOW, db))!.list.rows
    .map((row) => row.title)
    .sort();
const tagId = async (w: World, name: string) =>
  (await w.data.tags.ensure(name)).id;

describe("the due date filter", () => {
  it("this week is Monday to Sunday, both ends included", async () => {
    const { a } = await world();
    expect(await titles(a.admin, "due=this-week")).toEqual([
      "Done on Monday",
      "Monday",
      "North pending",
      "Sunday end",
    ]);
    // The same days as a custom range.
    expect(await titles(a.admin, "dueFrom=2026-12-07&dueTo=2026-12-13")).toEqual(
      await titles(a.admin, "due=this-week"),
    );
    // One day past either end is out.
    expect(await titles(a.admin, "dueFrom=2026-12-08&dueTo=2026-12-12")).toEqual([
      "North pending",
    ]);
  });

  it("overdue is before today and not Completed or Parked", async () => {
    const { a } = await world();
    expect(await titles(a.admin, "due=overdue")).toEqual([
      "Monday",
      "North plain",
      "Sunday before",
    ]);
  });

  it("a custom range may leave either end empty; undated tasks never match", async () => {
    const { a } = await world();
    expect(await titles(a.admin, "dueFrom=2026-12-13")).toEqual([
      "Monday next",
      "Sunday end",
    ]);
    expect(await titles(a.admin, "dueTo=2026-12-06")).toEqual([
      "North plain",
      "Sunday before",
    ]);
    expect(await titles(a.admin, "dueFrom=2020-01-01")).not.toContain("Undated");
  });

  it("a reversed or unreadable range is dropped, and the notice names it", async () => {
    const { a } = await world();
    const reversed = "dueFrom=2026-12-13&dueTo=2026-12-07";
    const all = await titles(a.admin, "");
    expect(await titles(a.admin, reversed)).toEqual(all);
    expect(ignoredFilters(q(reversed))).toEqual(["date range"]);
    expect(ignoredFilters(q("dueFrom=31-31-2026"))).toEqual(["date range"]);
    expect(ignoredFilters(q("due=next-year"))).toEqual(["date range"]);
    expect(ignoredFilters(q("dueFrom=2026-12-07&dueTo=2026-12-13"))).toEqual([]);
  });
});

describe("the approval state filter", () => {
  it("matches any chosen state, and none means no approval at all", async () => {
    const { a } = await world();
    expect(await titles(a.admin, "approval=pending")).toEqual([
      "Monday",
      "North pending",
    ]);
    expect(await titles(a.admin, "approval=approved&approval=changes-requested")).toEqual([
      "Monday next",
      "Sunday end",
    ]);
    expect((await titles(a.admin, "approval=none")).length).toBe(4);
    expect(await titles(a.admin, "approval=none")).not.toContain("Monday");
  });

  it("an unknown state is dropped with a notice", async () => {
    const { a } = await world();
    expect(await titles(a.admin, "approval=bogus")).toEqual(await titles(a.admin, ""));
    expect(ignoredFilters(q("approval=bogus&approval=pending"))).toEqual([
      "approval filter",
    ]);
  });

  it("the list rows carry the state and the tags in the order added", async () => {
    const { a } = await world();
    const found = (await filteredTasks(a.admin, q("approval=pending&client=" + a.acme.id), NOW, db))!;
    expect(found.list.rows.map(({ title, approval, tags }) => ({ title, approval, tags }))).toEqual([
      { title: "Monday", approval: "PENDING", tags: ["print", "urgent-fix"] },
    ]);
  });
});

describe("combining with the other filters", () => {
  it("ANDs the three new fields with each other and with the S49 fields", async () => {
    const { a } = await world();
    const print = await tagId(a, "print");
    const social = await tagId(a, "social");
    // Tags are OR within the field.
    expect(await titles(a.admin, `tag=${print}&tag=${social}`)).toEqual([
      "Monday",
      "North pending",
      "Sunday before",
      "Sunday end",
    ]);
    // AND across: tag + due + approval + client.
    expect(await titles(a.admin, `tag=${print}&due=overdue`)).toEqual([
      "Monday",
      "Sunday before",
    ]);
    expect(await titles(a.admin, `tag=${print}&due=overdue&approval=pending`)).toEqual([
      "Monday",
    ]);
    expect(
      await titles(a.admin, `tag=${print}&approval=pending&client=${a.north.id}`),
    ).toEqual(["North pending"]);
    expect(
      await titles(a.admin, `tag=${print}&due=this-week&client=${a.acme.id}&priority=high`),
    ).toEqual(["Monday"]);
    expect(await titles(a.admin, `tag=${social}&approval=pending`)).toEqual([]);
  });

  it("counts the same as the list", async () => {
    const { a } = await world();
    const search = `tag=${await tagId(a, "print")}&due=this-week&approval=pending&page=4`;
    expect(await countMatching(a.admin, q(search), NOW, db)).toBe(
      (await filteredTasks(a.admin, q(search), NOW, db))!.list.total,
    );
  });
});

describe("the tag options", () => {
  it("are tags on tasks the viewer can see, A to Z, and none for a tag nothing carries", async () => {
    const { a } = await world();
    const admin = (await filterOptions(a.admin, db))!;
    expect(admin.tags.map((t) => t.label)).toEqual([
      "north-only",
      "print",
      "social",
      "urgent-fix",
    ]);
    // A Manager sees tags only of Acme's tasks: "north-only" is not named.
    const manager = (await filterOptions(a.arjun, db))!;
    expect(manager.tags.map((t) => t.label)).toEqual(["print", "social", "urgent-fix"]);
    // A Member sees tags of the tasks they own or watch: all are Neha's here.
    const member = (await filterOptions(a.neha, db))!;
    expect(member.tags.map((t) => t.label)).toEqual([
      "north-only",
      "print",
      "social",
      "urgent-fix",
    ]);
    // Take a Member who owns one task: only that task's tags.
    const omar = await person(a.workspaceId, "MEMBER", "Omar");
    expect((await filterOptions(omar, db))!.tags).toEqual([]);
    await db.task.updateMany({
      where: { workspaceId: a.workspaceId, title: "Sunday end" },
      data: { ownerId: omar.membershipId },
    });
    expect((await filterOptions(omar, db))!.tags.map((t) => t.label)).toEqual(["social"]);
    // A Client user is offered nothing.
    expect(await filterOptions(a.client, db)).toBeNull();
  });

  it("never include another workspace's tags", async () => {
    const { a, b } = await world();
    const foreign = new Set((await filterOptions(b.admin, db))!.tags.map((t) => t.id));
    for (const actor of [a.admin, a.arjun, a.neha]) {
      const ids = (await filterOptions(actor, db))!.tags.map((t) => t.id);
      for (const id of ids) expect(foreign.has(id)).toBe(false);
    }
  });

  it("the approval options are the four states", async () => {
    const { a } = await world();
    expect((await filterOptions(a.admin, db))!.approvals.map((o) => o.id)).toEqual([
      "none",
      "pending",
      "approved",
      "changes-requested",
    ]);
  });
});

describe("a tag the viewer may not use", () => {
  it("another workspace's tag returns nothing for an Admin and is not named", async () => {
    const { a, b } = await world();
    const foreign = await tagId(b, "print");
    const found = (await filteredTasks(a.admin, q(`tag=${foreign}`), NOW, db))!;
    expect(found.list.total).toBe(0);
    expect(found.list.rows).toEqual([]);
    expect(found.forcedEmpty).toBe(true);
    expect(JSON.stringify(found.list)).not.toContain("print");
    expect(await countMatching(a.admin, q(`tag=${foreign}`), NOW, db)).toBe(0);
    // Beside a usable filter it still matches nothing.
    expect(await titles(a.admin, `tag=${foreign}&due=this-week`)).toEqual([]);
  });

  it("a tag only a Manager's unassigned client carries returns nothing", async () => {
    const { a } = await world();
    const secret = await tagId(a, "north-only");
    expect(await titles(a.admin, `tag=${secret}`)).toEqual(["North pending"]);
    const found = (await filteredTasks(a.arjun, q(`tag=${secret}`), NOW, db))!;
    expect(found.list.total).toBe(0);
    expect(found.forcedEmpty).toBe(true);
    expect(found.options.tags.map((t) => t.label)).not.toContain("north-only");
    expect(JSON.stringify(found.list)).not.toContain("North");
    expect(await countMatching(a.arjun, q(`tag=${secret}`), NOW, db)).toBe(0);
  });

  it("a tag on visible and hidden tasks yields only the visible ones", async () => {
    const { a } = await world();
    const print = await tagId(a, "print");
    // "North pending" carries print too, and is not the Manager's.
    expect(await titles(a.admin, `tag=${print}`)).toEqual([
      "Monday",
      "North pending",
      "Sunday before",
    ]);
    expect(await titles(a.arjun, `tag=${print}`)).toEqual(["Monday", "Sunday before"]);
    // A usable tag beside an unusable one still filters by the usable one.
    const secret = await tagId(a, "north-only");
    const found = (await filteredTasks(a.arjun, q(`tag=${print}&tag=${secret}`), NOW, db))!;
    expect(found.list.rows.map((r) => r.title).sort()).toEqual(["Monday", "Sunday before"]);
    expect(found.forcedEmpty).toBe(false);
  });

  it("a malformed tag id is dropped with a notice, not an error", async () => {
    const { a } = await world();
    expect(await titles(a.admin, "tag=%00&tag=" + "x".repeat(500))).toEqual(
      await titles(a.admin, ""),
    );
    expect(ignoredFilters(q("tag=%00"))).toEqual(["tag filter"]);
  });
});
