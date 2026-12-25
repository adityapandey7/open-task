// S52: My Work with filters and grouping. The query is ANDed onto the 7-day base
// list and onto each section, never replacing it: a filter only narrows, the
// Assignee filter does not exist here, a value the viewer may not use matches
// nothing, and the counts agree with the lists. Rows are this file's own, in
// workspaces it made.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import {
  countMyWork,
  getMyWork,
  getWorkSection,
} from "../../src/server/work/my-work";
import { workspaceStatuses } from "../../src/server/work/statuses";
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

// 13:30 in Asia/Kolkata on Wed 9 Dec 2026: Monday is the 7th, Sunday the 13th.
const NOW = new Date("2026-12-09T08:00:00Z");
type Role = WorkActor["role"];

async function person(workspaceId: string, role: Role, name: string): Promise<WorkActor> {
  const user = await db.user.create({
    data: { email: `${randomUUID()}@example.test`, name },
  });
  const clientId = await companyFor(db, workspaceId, role);
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId },
  });
  return { workspaceId, membershipId: id, role, clientId };
}

let counter = 0;

async function build(seeded: { workspaceId: string; membershipId: string }) {
  const { workspaceId } = seeded;
  const admin: WorkActor = { ...seeded, role: "ADMIN" };
  const neha = await person(workspaceId, "MEMBER", "Neha");
  const rahul = await person(workspaceId, "MEMBER", "Rahul");
  const farah = await person(workspaceId, "GUEST", "Farah");
  const arjun = await person(workspaceId, "MANAGER", "Arjun");
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  const north = await data.clients.create("Northstar");
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  const statuses = await workspaceStatuses(data);
  const status = (name: string) => statuses.find((s) => s.name === name)!;
  const add = (
    title: string,
    extra: {
      owner?: WorkActor;
      by?: WorkActor;
      client?: string | null;
      status?: string;
      priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
      due?: string;
    } = {},
  ) =>
    db.task.create({
      data: {
        workspaceId,
        number: ++counter,
        title,
        ownerId: (extra.owner ?? neha).membershipId,
        assignedById: (extra.by ?? admin).membershipId,
        statusId: status(extra.status ?? "In progress").id,
        priority: extra.priority ?? "MEDIUM",
        clientId: extra.client === undefined ? acme.id : extra.client,
        dueDate: new Date(`${extra.due ?? "2026-12-09"}T00:00:00Z`),
      },
    });
  // Neha's own list: two overdue/today, three upcoming, one beyond the week.
  await add("Overdue high", { due: "2026-12-04", priority: "HIGH" });
  await add("Today medium", { due: "2026-12-09" });
  await add("Thursday high north", { due: "2026-12-10", priority: "HIGH", client: north.id });
  await add("Friday urgent loose", { due: "2026-12-11", priority: "URGENT", client: null, status: "Not started" });
  await add("Next Tuesday low", { due: "2026-12-15", priority: "LOW", status: "Not started" });
  await add("Beyond the horizon", { due: "2026-12-30", priority: "HIGH" });
  await add("Done already", { due: "2026-12-05", priority: "HIGH", status: "Completed" });
  await add("Rahul's", { owner: rahul, due: "2026-12-09", priority: "HIGH" });
  // Waiting on others, owned by Neha; and one she gave to Rahul.
  await add("Waiting high", { status: "Waiting for client", priority: "HIGH", due: "2026-12-20" });
  await add("Waiting low", { status: "Waiting for client", priority: "LOW", due: "2026-12-21" });
  await add("Gave away", { owner: rahul, by: neha, priority: "HIGH", due: "2026-12-12" });
  return { workspaceId, admin, neha, rahul, farah, arjun, acme, north, data, add };
}

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

const q = (search: string) => new URLSearchParams(search);
const titles = (rows: { title: string }[]) => rows.map((r) => r.title);
const all = (work: NonNullable<Awaited<ReturnType<typeof getMyWork>>>) => [
  ...titles(work.overdue),
  ...titles(work.today),
  ...work.upcoming.flatMap((day) => titles(day.rows)),
];

describe("My Work with filters", () => {
  it("without a query is the unchanged 7-day list", async () => {
    const { a } = await world();
    const work = (await getMyWork(a.neha, NOW, db))!;
    expect(titles(work.overdue)).toEqual(["Overdue high"]);
    expect(titles(work.today)).toEqual(["Today medium"]);
    expect(all(work)).toEqual([
      "Overdue high",
      "Today medium",
      "Thursday high north",
      "Friday urgent loose",
      "Next Tuesday low",
    ]);
    expect(work.groups).toBeNull();
    expect(work.everything).toBe(5);
  });

  it("ANDs a filter onto the base list: the 7 days, the owner and open tasks stay", async () => {
    const { a } = await world();
    const work = (await getMyWork(a.neha, NOW, db, q("priority=high")))!;
    // Not Rahul's high task, not the one beyond the week, not the Completed one.
    expect(all(work)).toEqual(["Overdue high", "Thursday high north"]);
    expect(work.everything).toBe(5);
    expect(work.forcedEmpty).toBe(false);
    const north = (await getMyWork(a.neha, NOW, db, q(`client=${a.north.id}`)))!;
    expect(all(north)).toEqual(["Thursday high north"]);
    // Combined fields narrow further; the preset presets stay inside the base.
    const both = (await getMyWork(a.neha, NOW, db, q("priority=high&priority=urgent&open=1")))!;
    expect(all(both)).toEqual(["Overdue high", "Thursday high north", "Friday urgent loose"]);
  });

  it("intersects a due filter with the window of each section", async () => {
    const { a } = await world();
    const overdue = (await getMyWork(a.neha, NOW, db, q("due=overdue")))!;
    expect(titles(overdue.overdue)).toEqual(["Overdue high"]);
    expect(overdue.today).toEqual([]);
    expect(overdue.upcoming).toEqual([]);
    const week = (await getMyWork(a.neha, NOW, db, q("due=this-week")))!;
    // Monday to Sunday is the 7th to the 13th: Next Tuesday is out.
    expect(all(week)).toEqual([
      "Today medium",
      "Thursday high north",
      "Friday urgent loose",
    ]);
    const range = (await getMyWork(a.neha, NOW, db, q("dueFrom=2026-12-10&dueTo=2026-12-12")))!;
    expect(all(range)).toEqual(["Thursday high north", "Friday urgent loose"]);
    // A range wholly beyond the window is empty rather than widening it.
    const far = (await getMyWork(a.neha, NOW, db, q("dueFrom=2026-12-25&dueTo=2026-12-31")))!;
    expect(all(far)).toEqual([]);
  });

  it("has no Assignee filter: it is ignored, and so is grouping by person", async () => {
    const { a } = await world();
    const work = (await getMyWork(a.neha, NOW, db, q(`assignee=${a.rahul.membershipId}&group=assignee`)))!;
    expect(all(work)).toHaveLength(5);
    expect(work.query.assignees).toEqual([]);
    expect(work.query.group).toBeNull();
    expect(work.groups).toBeNull();
  });

  it("groups by client, project-less tasks and status in order", async () => {
    const { a } = await world();
    const byClient = (await getMyWork(a.neha, NOW, db, q("group=client")))!;
    expect(byClient.groups!.map((g) => [g.label, titles(g.rows)])).toEqual([
      ["Acme Retail", ["Overdue high", "Today medium", "Next Tuesday low"]],
      ["Northstar", ["Thursday high north"]],
      ["No client", ["Friday urgent loose"]],
    ]);
    const byStatus = (await getMyWork(a.neha, NOW, db, q("group=status")))!;
    expect(byStatus.groups!.map((g) => g.label)).toEqual(["Not started", "In progress"]);
    const byProject = (await getMyWork(a.neha, NOW, db, q("group=project&priority=high")))!;
    expect(byProject.groups!.map((g) => [g.label, g.rows.length])).toEqual([["No project", 2]]);
  });

  it("a Guest is not shown client names, so cannot group by them", async () => {
    const { a } = await world();
    await a.add("Guest task", { owner: a.farah, due: "2026-12-09" });
    const work = (await getMyWork(a.farah, NOW, db, q("group=client")))!;
    expect(work.query.group).toBeNull();
    expect(work.groups).toBeNull();
    expect((await getMyWork(a.farah, NOW, db, q("group=status")))!.groups).toHaveLength(1);
  });

  it("a value the viewer may not use matches nothing, and a foreign id says no more", async () => {
    const { a, b } = await world();
    // Arjun manages only Acme; Northstar's id is not his to use.
    await a.add("Arjun's", { owner: a.arjun, client: a.north.id, due: "2026-12-09" }).catch(() => null);
    const mine = (await getMyWork(a.arjun, NOW, db, q(`client=${a.north.id}`)))!;
    expect(all(mine)).toEqual([]);
    expect(mine.forcedEmpty).toBe(true);
    const foreign = (await getMyWork(a.neha, NOW, db, q(`client=${b.acme.id}&tag=${randomUUID()}`)))!;
    expect(all(foreign)).toEqual([]);
    expect(foreign.forcedEmpty).toBe(true);
    // The unfiltered count and the base list are untouched by it.
    expect(foreign.everything).toBe(5);
  });

  it("counts what the list shows", async () => {
    const { a } = await world();
    for (const search of ["", "priority=high", "due=overdue", "group=status&priority=low", `client=${a.north.id}`]) {
      const work = (await getMyWork(a.neha, NOW, db, q(search)))!;
      expect(await countMyWork(a.neha, q(search), NOW, db), search).toBe(all(work).length);
    }
  });

  it("does not leak another workspace's tasks into counts or lists", async () => {
    const { a, b } = await world();
    const mine = (await getMyWork(a.neha, NOW, db, q("priority=high")))!;
    const theirs = (await getMyWork(b.neha, NOW, db, q("priority=high")))!;
    expect(all(mine)).toEqual(all(theirs));
    expect(await db.task.count({ where: { workspaceId: a.workspaceId } })).toBe(
      await db.task.count({ where: { workspaceId: b.workspaceId } }),
    );
    expect(await countMyWork(a.neha, q("priority=high"), NOW, db)).toBe(2);
  });
});

describe("My Work sections with filters", () => {
  const section = async (actor: WorkActor, id: "waiting" | "review" | "assigned", search: string) =>
    titles((await getWorkSection(actor, id, NOW, db, q(search)))!.rows);

  it("ANDs the query onto each section's own conditions", async () => {
    const { a } = await world();
    expect(await section(a.neha, "waiting", "")).toEqual(["Waiting high", "Waiting low"]);
    expect(await section(a.neha, "waiting", "priority=high")).toEqual(["Waiting high"]);
    // A filter that conflicts with the section's own matches nothing, never widens it.
    expect(await section(a.neha, "waiting", "done=this-week")).toEqual([]);
    expect(await section(a.neha, "waiting", "attention=in-review-3d")).toEqual([]);
  });

  it("assigned by me narrows by priority and due, and ignores assignee", async () => {
    const { a } = await world();
    // The Admin gave out every task but "Gave away" (Neha's) and the Completed one.
    expect(await section(a.admin, "assigned", "priority=low")).toEqual([
      "Next Tuesday low",
      "Waiting low",
    ]);
    expect(await section(a.admin, "assigned", "priority=urgent")).toEqual(["Friday urgent loose"]);
    expect(await section(a.admin, "assigned", "priority=high&due=this-week")).toEqual([
      "Rahul's",
      "Thursday high north",
    ]);
    expect(await section(a.admin, "assigned", "dueFrom=2026-12-29")).toEqual(["Beyond the horizon"]);
    // Done tasks stay out of the section whatever is asked.
    expect(await section(a.admin, "assigned", "done=this-week")).toEqual([]);
  });

  it("gives a client user no section, with or without a query", async () => {
    const { a } = await world();
    const asha = await person(a.workspaceId, "CLIENT", "Asha");
    expect(await getWorkSection(asha, "waiting", NOW, db, q("priority=high"))).toBeNull();
    expect(await getMyWork(asha, NOW, db, q("priority=high"))).toBeNull();
    expect(await countMyWork(asha, q("priority=high"), NOW, db)).toBeNull();
  });
});
