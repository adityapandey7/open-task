// E09 S78: exporting a view. The file holds exactly the tasks the list shows
// this viewer for this address (the permitted filter, the viewer's own scope
// ANDed last), in the list's order, read by keyset in pages of 1,000 and cut at
// 5,000. Admin and Manager only; a Manager's file holds assigned clients only;
// another workspace's tasks never appear. Assertions are on this file's own
// workspaces and clients.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { EXPORT_CAP, EXPORT_PAGE_SIZE, capNotice, type ExportSource } from "../../src/lib/export-file";
import { parseCsv } from "../../src/lib/tabular";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { csvStream } from "../../src/server/export/write-file";
import type { WorkActor } from "../../src/server/work/actor";
import { mayExport, openExport } from "../../src/server/work/export";
import { filteredTasks } from "../../src/server/work/task-query";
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
beforeAll(() => createMigratedDatabase(url, configured), 120_000);
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
});

const NOW = new Date("2026-12-11T06:30:00Z");
const q = (search: string) => new URLSearchParams(search);
type Role = WorkActor["role"];

async function person(workspaceId: string, role: Role, name: string): Promise<WorkActor> {
  const user = await db.user.create({
    data: { email: `${randomUUID()}@example.test`, name },
  });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId: await companyFor(db, workspaceId, role) },
  });
  return { workspaceId, membershipId: id, role };
}

async function build(seeded: { workspaceId: string; membershipId: string }) {
  const { workspaceId } = seeded;
  const admin: WorkActor = { ...seeded, role: "ADMIN" };
  const manager = await person(workspaceId, "MANAGER", "Arjun Mehta");
  const member = await person(workspaceId, "MEMBER", "Neha Iyer");
  const guest = await person(workspaceId, "GUEST", "Farah Khan");
  const clientUser = await person(workspaceId, "CLIENT", "Asha Rao");
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create(`Acme ${randomUUID().slice(0, 12)}`);
  await data.clients.addManagers(acme.id, [manager.membershipId]);
  const northstar = await data.clients.create(`Northstar ${randomUUID().slice(0, 12)}`);
  const bulk = await data.clients.create(`Bulk ${randomUUID().slice(0, 12)}`);
  const statuses = await workspaceStatuses(data);
  return { admin, manager, member, guest, clientUser, acme, northstar, bulk, statuses };
}
type World = Awaited<ReturnType<typeof build>>;

let next = 1;
async function task(
  w: World,
  client: { id: string } | null,
  over: { title?: string; priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT"; due?: string | null; owner?: WorkActor } = {},
) {
  const number = next++;
  await db.task.create({
    data: {
      workspaceId: w.admin.workspaceId,
      number,
      title: over.title ?? `Task ${number}`,
      priority: over.priority ?? "MEDIUM",
      ownerId: (over.owner ?? w.admin).membershipId,
      assignedById: w.admin.membershipId,
      statusId: w.statuses[0].id,
      clientId: client?.id ?? null,
      dueDate: over.due ? new Date(over.due) : null,
    },
  });
  return `T-${number}`;
}

/** Every exported number of a view, in file order. */
async function exported(actor: WorkActor, search: string) {
  const opened = await openExport(actor, q(search), NOW, db);
  if (opened.status !== "ok") return null;
  const numbers: number[] = [];
  const sizes: number[] = [];
  for await (const page of opened.pages()) {
    sizes.push(page.length);
    numbers.push(...page.map((row) => row.number));
  }
  return { numbers, sizes, opened };
}
const keys = (numbers: number[]) => numbers.map((n) => `T-${n}`);

let a: World;
let b: World;
beforeAll(async () => {
  const seeded = await seedTwoWorkspaces(db);
  a = await build(seeded.a);
  b = await build(seeded.b);
}, 60_000);

describe("who may export", () => {
  it("is an Admin or a Manager; a Member, Guest or client user is denied, whatever the view", async () => {
    expect([a.admin, a.manager].map(mayExport)).toEqual([true, true]);
    expect([a.member, a.guest, a.clientUser].map(mayExport)).toEqual([false, false, false]);
    for (const who of [a.member, a.guest, a.clientUser]) {
      expect(await openExport(who, q("format=csv"), NOW, db)).toEqual({ status: "denied" });
      expect(await openExport(who, q(`client=${a.acme.id}`), NOW, db)).toEqual({ status: "denied" });
    }
  });
});

describe("what a view exports", () => {
  it("is exactly the tasks the list shows for the same address, for an Admin", async () => {
    const hi = [
      await task(a, a.acme, { priority: "HIGH", due: "2026-12-14" }),
      await task(a, a.northstar, { priority: "HIGH", due: "2026-12-12" }),
      await task(a, null, { priority: "HIGH" }),
    ];
    await task(a, a.acme, { priority: "LOW", due: "2026-12-13" });
    // Another workspace's high task is never in a's file.
    const foreign = await task(b, b.acme, { priority: "HIGH", due: "2026-12-15" });
    const search = `priority=high&client=${a.acme.id}&client=${a.northstar.id}`;
    const got = await exported(a.admin, search);
    const list = await filteredTasks(a.admin, q(search), NOW, db);
    expect(got!.opened.total).toBe(list!.list.total);
    expect(keys(got!.numbers)).toEqual(list!.list.rows.map((row) => row.key));
    expect(keys(got!.numbers)).toEqual([hi[1], hi[0]]);
    const all = await exported(a.admin, "priority=high");
    expect(keys(all!.numbers)).toEqual([hi[1], hi[0], hi[2]]);
    expect(keys(all!.numbers)).not.toContain(foreign);
  });

  it("is limited to assigned clients for a Manager, even when the address names another client", async () => {
    const mine = await task(a, a.acme, { title: "Mine to see", due: "2026-12-20" });
    const theirs = await task(a, a.northstar, { title: "Not assigned", due: "2026-12-20" });
    const own = keys((await exported(a.manager, ""))!.numbers);
    expect(own).toContain(mine);
    expect(own).not.toContain(theirs);
    const asked = await exported(a.manager, `client=${a.northstar.id}`);
    expect(asked!.numbers).toEqual([]);
    expect(asked!.opened.total).toBe(0);
    const both = keys((await exported(a.manager, `client=${a.northstar.id}&client=${a.acme.id}`))!.numbers);
    expect(both).toContain(mine);
    expect(both).not.toContain(theirs);
    const list = await filteredTasks(a.manager, q(""), NOW, db);
    expect(own.length).toBe(list!.list.total);
    // An Admin's file has both.
    const admin = keys((await exported(a.admin, ""))!.numbers);
    expect(admin).toEqual(expect.arrayContaining([mine, theirs]));
  });

  it("holds the columns of each task", async () => {
    const owner = a.manager;
    const key = await task(a, a.acme, { title: "=Column check", priority: "URGENT", due: "2026-12-30", owner });
    const number = Number(key.slice(2));
    const row = await db.task.findFirstOrThrow({ where: { workspaceId: a.admin.workspaceId, number } });
    const tag = await db.tag.create({ data: { workspaceId: a.admin.workspaceId, name: `tag-${randomUUID().slice(0, 12)}` } });
    await db.taskTag.create({ data: { workspaceId: a.admin.workspaceId, taskId: row.id, tagId: tag.id } });
    await db.task.update({ where: { id: row.id }, data: { startDate: new Date("2026-12-28"), visibility: "INTERNAL" } });
    const opened = await openExport(a.admin, q(`client=${a.acme.id}&priority=urgent`), NOW, db);
    if (opened.status !== "ok") throw new Error("denied");
    const first = await opened.pages().next();
    const rows: ExportSource[] = first.done ? [] : first.value;
    const found = rows.find((r) => r.number === number)!;
    expect(found).toMatchObject({
      title: "=Column check",
      priority: "URGENT",
      visibility: "INTERNAL",
      approvalState: "NONE",
      client: { name: a.acme.name },
      project: null,
      tags: [tag.name],
    });
    expect(found.startDate!.toISOString().slice(0, 10)).toBe("2026-12-28");
    expect(found.dueDate!.toISOString().slice(0, 10)).toBe("2026-12-30");
    expect(found.owner.name).toBe("Arjun Mehta");
  });
});

describe("paging by keyset", () => {
  it("reads more than 1,000 tasks in pages of 1,000, each once, in the list's order, both ways", async () => {
    const base = next;
    const data = Array.from({ length: 2300 }, (_, i) => ({
      workspaceId: a.admin.workspaceId,
      number: base + i,
      title: `Bulk ${i}`,
      ownerId: a.admin.membershipId,
      assignedById: a.admin.membershipId,
      statusId: a.statuses[0].id,
      clientId: a.bulk.id,
      // Many tasks share a due date, and some have none.
      dueDate: i % 7 === 0 ? null : new Date(Date.UTC(2027, 0, 1 + (i % 40))),
    }));
    next += data.length;
    await db.task.createMany({ data });
    const asc = [...data].sort(
      (x, y) =>
        (x.dueDate === null ? 1 : 0) - (y.dueDate === null ? 1 : 0) ||
        (x.dueDate?.getTime() ?? 0) - (y.dueDate?.getTime() ?? 0) ||
        x.number - y.number,
    );
    const desc = [...data].sort(
      (x, y) =>
        (x.dueDate === null ? 1 : 0) - (y.dueDate === null ? 1 : 0) ||
        (y.dueDate?.getTime() ?? 0) - (x.dueDate?.getTime() ?? 0) ||
        y.number - x.number,
    );
    const soonest = await exported(a.admin, `client=${a.bulk.id}`);
    expect(soonest!.sizes).toEqual([EXPORT_PAGE_SIZE, EXPORT_PAGE_SIZE, 300]);
    expect(soonest!.numbers).toEqual(asc.map((t) => t.number));
    const latest = await exported(a.admin, `client=${a.bulk.id}&order=latest`);
    expect(latest!.numbers).toEqual(desc.map((t) => t.number));
    expect(new Set(latest!.numbers).size).toBe(2300);
    // The list agrees on where it starts.
    const list = await filteredTasks(a.admin, q(`client=${a.bulk.id}`), NOW, db);
    expect(list!.list.rows[0].key).toBe(`T-${asc[0].number}`);
  });
});

describe("the cap", () => {
  it("cuts a view of more than 5,000 at 5,000 and says so on the last line of the file", async () => {
    const workspaceId = b.admin.workspaceId;
    const base = next;
    next += EXPORT_CAP + 50;
    await db.task.createMany({
      data: Array.from({ length: EXPORT_CAP + 50 }, (_, i) => ({
        workspaceId,
        number: base + i,
        title: `Capped ${i}`,
        ownerId: b.admin.membershipId,
        assignedById: b.admin.membershipId,
        statusId: b.statuses[0].id,
        clientId: b.bulk.id,
        dueDate: new Date(Date.UTC(2027, 1, 1 + (i % 28))),
      })),
    });
    const got = await exported(b.admin, `client=${b.bulk.id}`);
    expect(got!.opened).toMatchObject({ total: EXPORT_CAP + 50, count: EXPORT_CAP, capped: true });
    expect(got!.numbers).toHaveLength(EXPORT_CAP);
    expect(new Set(got!.numbers).size).toBe(EXPORT_CAP);
    expect(got!.sizes).toEqual([1000, 1000, 1000, 1000, 1000]);

    const again = await openExport(b.admin, q(`client=${b.bulk.id}`), NOW, db);
    if (again.status !== "ok") throw new Error("denied");
    const text = await readAll(await csvStream(again.pages(), capNotice(again.total)));
    const rows = parseCsv(text.slice(1));
    expect(rows).toHaveLength(1 + EXPORT_CAP + 1);
    expect(rows[rows.length - 1]).toEqual([capNotice(EXPORT_CAP + 50)]);
  });

  it("does not cap a view under the cap", async () => {
    await task(b, b.acme, { due: "2026-12-31" });
    const got = await exported(b.admin, `client=${b.acme.id}`);
    expect(got!.opened).toMatchObject({ total: 2, count: 2, capped: false });
  });
});

async function readAll(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const parts: Buffer[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(Buffer.from(value));
  }
  return Buffer.concat(parts).toString("utf8");
}
