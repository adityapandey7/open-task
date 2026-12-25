// S25: My Work, by role, by status category, and across workspaces.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import {
  getMyWork,
  getWorkSection,
  SECTION_LIMIT,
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

// 13:30 in Asia/Kolkata on Wed 9 Dec 2026.
const NOW = new Date("2026-12-09T08:00:00Z");
const D = (iso: string) => new Date(`${iso}T00:00:00Z`);

type Role = WorkActor["role"];

async function person(
  workspaceId: string,
  role: Role,
  name: string,
  deactivated = false,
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
      deactivatedAt: deactivated ? new Date() : null,
    },
  });
  return { workspaceId, membershipId: id, role };
}

async function build(seeded: { workspaceId: string; membershipId: string }) {
  const { workspaceId } = seeded;
  const admin: WorkActor = { ...seeded, role: "ADMIN" };
  const arjun = await person(workspaceId, "MANAGER", "Arjun");
  const neha = await person(workspaceId, "MEMBER", "Neha");
  const dev = await person(workspaceId, "MEMBER", "Dev");
  const farah = await person(workspaceId, "GUEST", "Farah");
  const asha = await person(workspaceId, "CLIENT", "Asha");
  const gone = await person(workspaceId, "MEMBER", "Gone", true);
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  const other = await data.clients.create("Northstar");
  const statuses = await workspaceStatuses(data);
  const status = (name: string) => statuses.find((s) => s.name === name)!.id;
  return { admin, arjun, neha, dev, farah, asha, gone, acme, other, status };
}
type World = Awaited<ReturnType<typeof build>>;

let number = 0;
async function task(
  w: World,
  owner: WorkActor,
  title: string,
  due: string | null,
  options: { status?: string; clientId?: string | null } = {},
) {
  await db.task.create({
    data: {
      workspaceId: w.admin.workspaceId,
      number: ++number,
      title,
      ownerId: owner.membershipId,
      assignedById: w.admin.membershipId,
      statusId: w.status(options.status ?? "Not started"),
      clientId: options.clientId === undefined ? null : options.clientId,
      dueDate: due ? D(due) : null,
    },
  });
}

const titles = (rows: { title: string }[]) => rows.map((r) => r.title);

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

describe("getMyWork", () => {
  it("puts overdue (oldest first), due today and the next 7 days apart", async () => {
    const { a } = await world();
    const mine = a.admin;
    await task(a, mine, "today", "2026-12-09");
    await task(a, mine, "old", "2026-12-01");
    await task(a, mine, "yesterday", "2026-12-08");
    await task(a, mine, "tomorrow", "2026-12-10");
    await task(a, mine, "edge", "2026-12-16");
    await task(a, mine, "beyond", "2026-12-17");
    await task(a, mine, "undated", null);
    const work = (await getMyWork(mine, NOW, db))!;
    expect(titles(work.overdue)).toEqual(["old", "yesterday"]);
    expect(titles(work.today)).toEqual(["today"]);
    expect([...work.overdue, ...work.today].map((r) => r.overdueDays)).toEqual([8, 1, 0]);
    expect(work.upcoming.map((d) => [d.label, titles(d.rows)])).toEqual([
      ["Thu 10 Dec", ["tomorrow"]],
      ["Wed 16 Dec", ["edge"]],
    ]);
    expect(work.horizon).toBe("Wed 16 Dec");
  });

  it("uses the workspace day: 18:30 UTC is already tomorrow in Kolkata", async () => {
    const { a } = await world();
    await task(a, a.admin, "the 9th", "2026-12-09");
    await task(a, a.admin, "the 10th", "2026-12-10");
    const before = (await getMyWork(
      a.admin,
      new Date("2026-12-09T18:29:00Z"),
      db,
    ))!;
    expect(titles(before.today)).toEqual(["the 9th"]);
    const after = (await getMyWork(
      a.admin,
      new Date("2026-12-09T18:30:00Z"),
      db,
    ))!;
    expect(titles(after.overdue)).toEqual(["the 9th"]);
    expect(titles(after.today)).toEqual(["the 10th"]);
  });

  it("buckets by status category, so a renamed status still counts", async () => {
    const { a } = await world();
    await db.taskStatus.updateMany({
      where: { workspaceId: a.admin.workspaceId, name: "Completed" },
      data: { name: "Shipped" },
    });
    await db.taskStatus.updateMany({
      where: { workspaceId: a.admin.workspaceId, name: "Parked" },
      data: { name: "On ice" },
    });
    await db.taskStatus.updateMany({
      where: { workspaceId: a.admin.workspaceId, name: "Waiting for client" },
      data: { name: "Completed" },
    });
    const statuses = await workspaceStatuses(forWorkspace(a.admin, db));
    const id = (name: string) => statuses.find((s) => s.name === name)!.id;
    const make = (title: string, statusName: string) =>
      db.task.create({
        data: {
          workspaceId: a.admin.workspaceId,
          number: ++number,
          title,
          ownerId: a.admin.membershipId,
          assignedById: a.admin.membershipId,
          statusId: id(statusName),
          dueDate: D("2026-12-09"),
        },
      });
    await make("really done", "Shipped");
    await make("parked", "On ice");
    // Named like a finished status, but it is a WAITING one.
    await make("looks done, is waiting", "Completed");
    await make("active", "In progress");
    const work = (await getMyWork(a.admin, NOW, db))!;
    expect(titles(work.today).sort()).toEqual([
      "active",
      "looks done, is waiting",
    ]);
  });

  it("shows only the actor's own tasks, not others' or a deactivated person's", async () => {
    const { a } = await world();
    await task(a, a.neha, "neha's", "2026-12-09");
    await task(a, a.dev, "dev's", "2026-12-09");
    await task(a, a.gone, "gone's", "2026-12-09");
    await task(a, a.admin, "admin's", "2026-12-09");
    expect(titles((await getMyWork(a.neha, NOW, db))!.today)).toEqual([
      "neha's",
    ]);
    expect(titles((await getMyWork(a.admin, NOW, db))!.today)).toEqual([
      "admin's",
    ]);
  });

  it("a Member does not get a task they merely watch", async () => {
    const { a } = await world();
    await task(a, a.dev, "dev's", "2026-12-09");
    const row = await db.task.findFirstOrThrow({
      where: { workspaceId: a.admin.workspaceId, title: "dev's" },
    });
    await db.taskWatcher.create({
      data: {
        workspaceId: a.admin.workspaceId,
        taskId: row.id,
        membershipId: a.neha.membershipId,
      },
    });
    expect((await getMyWork(a.neha, NOW, db))!.today).toEqual([]);
  });

  it("a Manager sees own tasks only in assigned clients; a Guest sees no client names", async () => {
    const { a } = await world();
    await task(a, a.arjun, "in acme", "2026-12-09", { clientId: a.acme.id });
    await task(a, a.arjun, "elsewhere", "2026-12-09", { clientId: a.other.id });
    await task(a, a.arjun, "no client", "2026-12-09");
    const manager = (await getMyWork(a.arjun, NOW, db))!;
    expect(titles(manager.today)).toEqual(["in acme"]);
    expect(manager.today[0].client).toBe("Acme Retail");
    expect(manager.showClient).toBe(true);

    await task(a, a.farah, "guest's", "2026-12-08", { clientId: a.acme.id });
    const guest = (await getMyWork(a.farah, NOW, db))!;
    expect(titles(guest.overdue)).toEqual(["guest's"]);
    expect(guest.showClient).toBe(false);
    expect(guest.overdue[0].client).toBeNull();
    expect(guest.overdue[0].project).toBeNull();
  });

  it("an Admin sees their own tasks of any client or none", async () => {
    const { a } = await world();
    await task(a, a.admin, "one", "2026-12-09", { clientId: a.other.id });
    await task(a, a.admin, "two", "2026-12-10");
    const work = (await getMyWork(a.admin, NOW, db))!;
    expect(titles(work.today)).toEqual(["one"]);
    expect(work.upcoming.map((d) => d.label)).toEqual(["Thu 10 Dec"]);
  });

  it("gives the real totals when a section is cut, and shows the tasks due first (S110)", async () => {
    const { a } = await world();
    const many = (count: number, due: string, priority: "HIGH" | "LOW") =>
      db.task.createMany({
        data: Array.from({ length: count }, () => ({
          workspaceId: a.admin.workspaceId,
          number: ++number,
          title: `due ${due}`,
          ownerId: a.neha.membershipId,
          assignedById: a.admin.membershipId,
          statusId: a.status("Waiting for client"),
          dueDate: D(due),
          priority,
        })),
      });
    await many(3, "2026-12-09", "HIGH");
    await many(SECTION_LIMIT, "2026-12-01", "LOW");
    await many(SECTION_LIMIT, "2026-12-11", "LOW");

    const work = (await getMyWork(a.neha, NOW, db, {}))!;
    expect(work.overdue).toHaveLength(SECTION_LIMIT);
    expect(new Set(titles(work.overdue))).toEqual(new Set(["due 2026-12-01"]));
    expect(work.overdueTotal).toBe(SECTION_LIMIT);
    expect(work.todayTotal).toBe(3);
    // Exactly full is not cut.
    expect(work.upcoming[0].rows).toHaveLength(SECTION_LIMIT);
    expect(work.upcomingTotal).toBe(SECTION_LIMIT);
    expect(work.everything).toBe(2 * SECTION_LIMIT + 3);

    // A filter narrows the total as it narrows the rows.
    const high = (await getMyWork(a.neha, NOW, db, { priority: "high" }))!;
    expect([high.today.length, high.todayTotal, high.upcomingTotal]).toEqual([3, 3, 0]);
    expect(high.everything).toBe(2 * SECTION_LIMIT + 3);

    for (const [who, id] of [[a.neha, "waiting"], [a.admin, "assigned"]] as const) {
      const section = (await getWorkSection(who, id, NOW, db))!;
      expect(section.rows, id).toHaveLength(SECTION_LIMIT);
      expect(section.total, id).toBe(2 * SECTION_LIMIT + 3);
    }
  });

  it("has nothing for a Client user", async () => {
    const { a } = await world();
    expect(await getMyWork(a.asha, NOW, db)).toBeNull();
  });

  it("never shows another workspace's tasks", async () => {
    const { a, b } = await world();
    await task(b, b.admin, "theirs", "2026-12-09");
    await task(a, a.admin, "ours", "2026-12-09");
    expect(titles((await getMyWork(a.admin, NOW, db))!.today)).toEqual([
      "ours",
    ]);
    // Even with the other workspace's membership id on this workspace's actor.
    const crossed = { ...a.admin, membershipId: b.admin.membershipId };
    expect((await getMyWork(crossed, NOW, db))!.today).toEqual([]);
  });
});
