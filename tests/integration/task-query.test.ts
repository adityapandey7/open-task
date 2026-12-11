// S121: the dashboard's query core against a real database: the viewer's scope
// ANDed with the user filter, isolation, statusChangedAt and approvalState.
// Every assertion is on rows this file created, in workspaces it made.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  attentionConditions,
  parseTaskQuery,
  presetConditions,
} from "../../src/lib/task-query";
import { forWorkspace, type TaskFilter } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { FakeEmailProvider } from "../../src/server/email";
import { FakeWhatsAppProvider } from "../../src/server/whatsapp";
import type { WorkActor } from "../../src/server/work/actor";
import {
  sendToClient,
  withdrawApproval,
} from "../../src/server/work/client-approval";
import { workspaceStatuses } from "../../src/server/work/statuses";
import {
  permittedFilter,
  taskFilterFromUrl,
  taskQueryFilter,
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

type Role = WorkActor["role"];
const NOW = new Date("2026-12-09T04:30:00Z"); // Wed 9 Dec 2026, 10:00 IST
const HOUR = 3_600_000;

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
  const rahul = await person(workspaceId, "MANAGER", "Rahul");
  const neha = await person(workspaceId, "MEMBER", "Neha");
  const omar = await person(workspaceId, "MEMBER", "Omar");
  const farah = await person(workspaceId, "GUEST", "Farah");
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  const north = await data.clients.create("Northstar");
  await data.clients.addManagers(north.id, [rahul.membershipId]);
  const client = await person(workspaceId, "CLIENT", "Asha", acme.id);
  const launch = await data.projects.create(acme.id, "Launch");
  const camp = await data.projects.create(north.id, "Camp");
  const statuses = await workspaceStatuses(data);
  const by = (category: string) => statuses.find((s) => s.category === category)!;
  const review = statuses.find((s) => s.role === "REVIEW")!;
  return {
    workspaceId,
    admin,
    arjun,
    rahul,
    neha,
    omar,
    farah,
    client,
    data,
    acme,
    north,
    launch,
    camp,
    statuses,
    active: by("ACTIVE"),
    done: by("DONE"),
    parked: by("PARKED"),
    review,
  };
}
type World = Awaited<ReturnType<typeof build>>;

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

interface TaskSeed {
  title?: string;
  owner?: WorkActor;
  clientId?: string | null;
  projectId?: string | null;
  statusId?: string;
  priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  dueDate?: string | null;
  assignedBy?: WorkActor;
}

async function task(w: World, seed: TaskSeed = {}) {
  return db.task.create({
    data: {
      workspaceId: w.workspaceId,
      number: ++counter,
      title: seed.title ?? `Task ${counter}`,
      ownerId: (seed.owner ?? w.neha).membershipId,
      assignedById: (seed.assignedBy ?? w.admin).membershipId,
      statusId: seed.statusId ?? w.active.id,
      clientId: seed.clientId === undefined ? w.acme.id : seed.clientId,
      projectId: seed.projectId === undefined ? null : seed.projectId,
      priority: seed.priority ?? "MEDIUM",
      dueDate: seed.dueDate ? new Date(`${seed.dueDate}T00:00:00Z`) : null,
    },
  });
}

/** The titles of the tasks a filter selects, in this workspace. */
async function titles(w: World, filter: TaskFilter | null) {
  expect(filter).not.toBeNull();
  const lines = await w.data.tasks.page(filter!, {
    latestFirst: false,
    skip: 0,
    take: 500,
  });
  expect(await w.data.tasks.count(filter!)).toBe(lines.length);
  return lines.map((line) => line.title).sort();
}

const query = (text: string) => parseTaskQuery(new URLSearchParams(text));
const filterFor = (w: World, actor: WorkActor, text: string, now = NOW) =>
  taskQueryFilter(actor, query(text), now, forWorkspace(actor, db));

describe("the filter builder ANDs the viewer's scope with the user filter", () => {
  it("per role: admin all, manager assigned clients, member own or watched, guest the same, client none", async () => {
    const { a } = await world();
    const mine = await task(a, { title: "acme-neha", owner: a.neha });
    await task(a, { title: "acme-omar", owner: a.omar });
    await task(a, {
      title: "north-omar",
      owner: a.omar,
      clientId: a.north.id,
    });
    const watched = await task(a, {
      title: "acme-omar-watched-by-neha",
      owner: a.omar,
    });
    await db.taskWatcher.create({
      data: {
        workspaceId: a.workspaceId,
        taskId: watched.id,
        membershipId: a.neha.membershipId,
      },
    });
    expect(mine.id).toBeTruthy();
    const everyone = [
      "acme-neha",
      "acme-omar",
      "acme-omar-watched-by-neha",
      "north-omar",
    ];
    expect(await titles(a, await filterFor(a, a.admin, ""))).toEqual(everyone);
    expect(await titles(a, await filterFor(a, a.arjun, ""))).toEqual([
      "acme-neha",
      "acme-omar",
      "acme-omar-watched-by-neha",
    ]);
    expect(await titles(a, await filterFor(a, a.rahul, ""))).toEqual(["north-omar"]);
    expect(await titles(a, await filterFor(a, a.neha, ""))).toEqual([
      "acme-neha",
      "acme-omar-watched-by-neha",
    ]);
    expect(await titles(a, await filterFor(a, a.farah, ""))).toEqual([]);
    // Client users have no staff list.
    expect(await filterFor(a, a.client, "")).toBeNull();
  });

  it("combines with a user filter instead of replacing the scope", async () => {
    const { a } = await world();
    await task(a, { title: "acme-neha", owner: a.neha });
    await task(a, { title: "acme-omar", owner: a.omar });
    await task(a, { title: "north-neha", owner: a.neha, clientId: a.north.id });
    // A member's "involving" OR is not widened by an owner filter on someone else.
    expect(
      await titles(a, await filterFor(a, a.neha, `assignee=${a.omar.membershipId}`)),
    ).toEqual([]);
    expect(
      await titles(a, await filterFor(a, a.neha, `assignee=${a.neha.membershipId}`)),
    ).toEqual(["acme-neha", "north-neha"]);
    // A manager's clients, narrowed by the user's own pick of clients.
    expect(
      await titles(
        a,
        await filterFor(a, a.arjun, `client=${a.acme.id}&client=${a.north.id}`),
      ),
    ).toEqual(["acme-neha", "acme-omar"]);
    // An id outside the viewer's scope returns no rows, not an error.
    expect(
      await titles(a, await filterFor(a, a.arjun, `client=${a.north.id}`)),
    ).toEqual([]);
    expect(
      await titles(a, await filterFor(a, a.arjun, `project=${a.camp.id}`)),
    ).toEqual([]);
    // The scope wins even if conditions try to name the same field.
    const forced = await permittedFilter(
      a.arjun,
      { inClients: [a.north.id] },
      forWorkspace(a.arjun, db),
    );
    expect(await titles(a, forced)).toEqual([]);
  });

  it("ANDs across fields and ORs within one", async () => {
    const { a } = await world();
    await task(a, { title: "urgent-acme", priority: "URGENT", projectId: a.launch.id });
    await task(a, { title: "low-acme", priority: "LOW", projectId: a.launch.id });
    await task(a, { title: "urgent-north", priority: "URGENT", clientId: a.north.id, projectId: a.camp.id });
    await task(a, { title: "high-none", priority: "HIGH", clientId: null });
    expect(await titles(a, await filterFor(a, a.admin, "priority=urgent&priority=high"))).toEqual([
      "high-none",
      "urgent-acme",
      "urgent-north",
    ]);
    expect(
      await titles(a, await filterFor(a, a.admin, `priority=urgent&client=${a.acme.id}`)),
    ).toEqual(["urgent-acme"]);
    expect(
      await titles(a, await filterFor(a, a.admin, `project=${a.launch.id}&project=${a.camp.id}`)),
    ).toEqual(["low-acme", "urgent-acme", "urgent-north"]);
    expect(
      await titles(a, await filterFor(a, a.admin, `assignedBy=${a.neha.membershipId}`)),
    ).toEqual([]);
  });

  it("filters by status, tag and approval state", async () => {
    const { a } = await world();
    const open = await task(a, { title: "open" });
    const finished = await task(a, { title: "finished", statusId: a.done.id });
    const tag = await a.data.tags.ensure("rush");
    await a.data.tags.attach(open.id, tag.id);
    expect(await titles(a, await filterFor(a, a.admin, `status=${a.done.id}`))).toEqual(["finished"]);
    expect(await titles(a, await filterFor(a, a.admin, `tag=${tag.id}`))).toEqual(["open"]);
    expect(await titles(a, await filterFor(a, a.admin, "approval=none&status=" + a.done.id))).toEqual([
      "finished",
    ]);
    expect(await titles(a, await filterFor(a, a.admin, "approval=pending"))).toEqual([]);
    expect(finished.id).toBeTruthy();
  });

  it("filters by due preset in the workspace-local day", async () => {
    const { a } = await world();
    await task(a, { title: "yesterday", dueDate: "2026-12-08" });
    await task(a, { title: "today", dueDate: "2026-12-09" });
    await task(a, { title: "friday", dueDate: "2026-12-11" });
    await task(a, { title: "next-week", dueDate: "2026-12-14" });
    await task(a, { title: "undated" });
    await task(a, { title: "done-yesterday", dueDate: "2026-12-08", statusId: a.done.id });
    await task(a, { title: "parked-yesterday", dueDate: "2026-12-08", statusId: a.parked.id });
    const run = async (text: string, now = NOW) => titles(a, await filterFor(a, a.admin, text, now));
    expect(await run("due=overdue")).toEqual(["yesterday"]);
    expect(await run("due=today")).toEqual(["today"]);
    expect(await run("due=this-week")).toEqual(["done-yesterday", "friday", "parked-yesterday", "today", "yesterday"]);
    expect(await run("dueFrom=2026-12-09&dueTo=2026-12-11")).toEqual(["friday", "today"]);
    expect(await run("dueFrom=2026-12-14")).toEqual(["next-week"]);
    // Just after the IST rollover, "today" has moved on.
    expect(await run("due=today", new Date("2026-12-09T18:30:00Z"))).toEqual([]);
    expect(await run("due=overdue", new Date("2026-12-09T18:30:00Z"))).toEqual(["today", "yesterday"]);
  });

  it("the summary presets select what their counts say", async () => {
    const { a } = await world();
    await task(a, { title: "open-late", dueDate: "2026-12-01" });
    await task(a, { title: "open-today", dueDate: "2026-12-09" });
    await task(a, { title: "parked", statusId: a.parked.id });
    const justDone = await task(a, { title: "done-now", statusId: a.done.id });
    const oldDone = await task(a, { title: "done-last-week", statusId: a.done.id });
    await db.task.update({
      where: { id: oldDone.id },
      data: { statusChangedAt: new Date("2026-12-06T18:29:59Z") },
    });
    await db.task.update({
      where: { id: justDone.id },
      data: { statusChangedAt: new Date("2026-12-06T18:30:00Z") },
    });
    const preset = async (name: Parameters<typeof presetConditions>[0]) =>
      titles(a, await permittedFilter(a.admin, presetConditions(name, NOW), a.data));
    expect(await preset("open")).toEqual(["open-late", "open-today"]);
    expect(await preset("due-today")).toEqual(["open-today"]);
    expect(await preset("overdue")).toEqual(["open-late"]);
    expect(await preset("waiting")).toEqual([]);
    // Monday 00:00 IST is the first instant of the week.
    expect(await preset("completed-week")).toEqual(["done-now"]);
  });

  it("attention: more than 72 hours in review, and 7 days without an update, are strict", async () => {
    const { a } = await world();
    const inReview = async (title: string, hours: number, ms = 0) => {
      const row = await task(a, { title, statusId: a.review.id });
      await db.task.update({
        where: { id: row.id },
        data: { statusChangedAt: new Date(NOW.getTime() - hours * HOUR - ms) },
      });
    };
    await inReview("review-71h", 71);
    await inReview("review-exactly-72h", 72);
    await inReview("review-72h-and-1ms", 72, 1);
    const stale = async (title: string, ms: number) => {
      const row = await task(a, { title });
      // updatedAt is client-set; write it directly.
      await db.$executeRaw`UPDATE tasks SET updated_at = ${new Date(NOW.getTime() - ms)} WHERE id = ${row.id}`;
    };
    await stale("fresh-6d", 6 * 24 * HOUR);
    await stale("exactly-7d", 7 * 24 * HOUR);
    await stale("7d-and-1ms", 7 * 24 * HOUR + 1);
    const rule = async (name: Parameters<typeof attentionConditions>[0]) =>
      titles(a, await permittedFilter(a.admin, attentionConditions(name, NOW), a.data));
    expect(await rule("in-review")).toEqual(["review-72h-and-1ms"]);
    const notUpdated = await rule("not-updated");
    expect(notUpdated).toContain("7d-and-1ms");
    expect(notUpdated).not.toContain("exactly-7d");
    expect(notUpdated).not.toContain("fresh-6d");
  });
});

describe("isolation", () => {
  it("another workspace's ids and tasks never appear, for any role", async () => {
    const { a, b } = await world();
    await task(a, { title: "a-task" });
    await task(b, { title: "b-task", clientId: b.acme.id, projectId: b.launch.id });
    const url = (text: string) => query(text);
    // A's admin filtering by B's client, project, owner, status or tag.
    const tagB = await b.data.tags.ensure("b-tag");
    for (const text of [
      `client=${b.acme.id}`,
      `project=${b.launch.id}`,
      `assignee=${b.neha.membershipId}`,
      `assignedBy=${b.admin.membershipId}`,
      `status=${b.active.id}`,
      `tag=${tagB.id}`,
    ]) {
      const filter = await taskQueryFilter(a.admin, url(text), NOW, a.data);
      expect(await titles(a, filter), text).toEqual([]);
    }
    expect(await titles(a, await filterFor(a, a.admin, ""))).toEqual(["a-task"]);
    // And B's data layer does not see A's task through the same filter.
    expect(await titles(b, await filterFor(b, b.admin, ""))).toEqual(["b-task"]);
  });

  it("across clients: a manager never reaches another client's tasks by id", async () => {
    const { a } = await world();
    await task(a, { title: "acme", clientId: a.acme.id, projectId: a.launch.id });
    await task(a, { title: "north", clientId: a.north.id, projectId: a.camp.id });
    const arjun = (text: string) =>
      taskFilterFromUrl(a.arjun, new URLSearchParams(text), NOW, forWorkspace(a.arjun, db));
    expect(await titles(a, await arjun(""))).toEqual(["acme"]);
    expect(await titles(a, await arjun(`client=${a.north.id}`))).toEqual([]);
    expect(await titles(a, await arjun(`project=${a.camp.id}`))).toEqual([]);
    expect(await titles(a, await arjun(`client=${a.north.id}&client=${a.acme.id}`))).toEqual(["acme"]);
    // Garbage in the URL is dropped, not an error and not a widening.
    expect(await titles(a, await arjun("client=%00&client=" + "x".repeat(200)))).toEqual(["acme"]);
  });

  it("the data layer refuses a malformed id rather than dropping it", async () => {
    const { a } = await world();
    await task(a, { title: "one" });
    await expect(a.data.tasks.count({ inClients: [undefined as never] })).rejects.toThrow();
    await expect(
      a.data.tasks.count({ statusChangedFrom: new Date("nope") }),
    ).rejects.toThrow();
    // An empty list matches nothing.
    expect(await a.data.tasks.count({ inClients: [] })).toBe(0);
  });
});

describe("statusChangedAt", () => {
  it("starts at creation and moves only when the status does", async () => {
    const { a } = await world();
    const before = Date.now();
    const row = await task(a, { title: "stamped" });
    expect(row.statusChangedAt.getTime()).toBeGreaterThanOrEqual(before - 5000);
    const old = new Date("2026-01-01T00:00:00Z");
    await db.task.update({ where: { id: row.id }, data: { statusChangedAt: old } });

    // Another field: untouched.
    await a.data.tasks.update(row.id, row.version, {
      ...rowUpdate(row),
      title: "renamed",
    });
    let now = await db.task.findUniqueOrThrow({ where: { id: row.id } });
    expect(now.statusChangedAt).toEqual(old);

    // The status: moves.
    expect(
      await a.data.tasks.update(row.id, now.version, {
        ...rowUpdate(now),
        statusId: a.done.id,
      }),
    ).toBe(true);
    now = await db.task.findUniqueOrThrow({ where: { id: row.id } });
    expect(now.statusChangedAt.getTime()).toBeGreaterThan(old.getTime() + 1000);
    expect(now.statusId).toBe(a.done.id);
  });

  it("moves for every task of a removed status, too", async () => {
    const { a } = await world();
    const row = await task(a, { title: "bulk-moved", statusId: a.parked.id });
    const old = new Date("2026-01-01T00:00:00Z");
    await db.task.update({ where: { id: row.id }, data: { statusChangedAt: old } });
    await a.data.tasks.moveStatus(a.parked.id, row.version, a.active.id);
    const now = await db.task.findUniqueOrThrow({ where: { id: row.id } });
    expect(now.statusId).toBe(a.active.id);
    expect(now.statusChangedAt.getTime()).toBeGreaterThan(old.getTime() + 1000);
  });

  it("is back-filled from updatedAt for rows that existed before the migration", async () => {
    // Re-run the migration's own backfill statement on a task with a distinct
    // updated_at, to prove it does what the migration says.
    const { a } = await world();
    const row = await task(a, { title: "legacy" });
    const longAgo = new Date("2026-03-03T03:03:03.000Z");
    await db.$executeRaw`UPDATE tasks SET updated_at = ${longAgo} WHERE id = ${row.id}`;
    await db.$executeRaw`UPDATE tasks SET status_changed_at = updated_at WHERE id = ${row.id}`;
    const now = await db.task.findUniqueOrThrow({ where: { id: row.id } });
    expect(now.statusChangedAt).toEqual(longAgo);
  });
});

function rowUpdate(row: {
  title: string;
  description: string;
  ownerId: string;
  assignedById: string;
  statusId: string;
  priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  visibility: "INTERNAL" | "SHARED";
  startDate: Date | null;
  dueDate: Date | null;
}) {
  return {
    title: row.title,
    description: row.description,
    ownerId: row.ownerId,
    assignedById: row.assignedById,
    statusId: row.statusId,
    priority: row.priority,
    visibility: row.visibility,
    startDate: row.startDate,
    dueDate: row.dueDate,
  };
}

describe("approvalState", () => {
  async function drift(taskId: string) {
    const approvals = await db.approval.findMany({
      where: { taskId },
      orderBy: [{ requestedAt: "desc" }, { id: "desc" }],
    });
    const latest = approvals.find((approval) => approval.status !== "SUPERSEDED");
    const expected = latest?.status ?? "NONE";
    const { approvalState } = await db.task.findUniqueOrThrow({ where: { id: taskId } });
    expect(approvalState).toBe(expected);
    return approvalState;
  }

  async function version(w: World, taskId: string, n: number) {
    return db.deliverable.create({
      data: {
        workspaceId: w.workspaceId,
        taskId,
        addedById: w.neha.membershipId,
        kind: "LINK",
        url: `https://example.com/file-${randomUUID()}`,
        version: n,
      },
    });
  }

  it("matches the latest non-superseded approval through send, decide, withdraw and supersede", async () => {
    const { a } = await world();
    const row = await task(a, { title: "approvals" });
    expect(await drift(row.id)).toBe("NONE");

    const send = async (n: number) => {
      const deliverable = await version(a, row.id, n);
      const { id } = await a.data.approvals.create({
        taskId: row.id,
        deliverableId: deliverable.id,
        requestedById: a.admin.membershipId,
        statusBeforeId: a.active.id,
      });
      return id;
    };
    const decider = a.client.membershipId;

    const first = await send(1);
    expect(await drift(row.id)).toBe("PENDING");
    expect(
      await a.data.approvals.decide(first, {
        status: "APPROVED",
        decidedById: decider,
        note: null,
      }),
    ).toBe(true);
    expect(await drift(row.id)).toBe("APPROVED");

    const second = await send(2);
    expect(await drift(row.id)).toBe("PENDING");
    expect(await a.data.approvals.withdraw(second)).toBe(true);
    // Withdrawn: back to the earlier answer.
    expect(await drift(row.id)).toBe("APPROVED");

    const third = await send(3);
    expect(await drift(row.id)).toBe("PENDING");
    // A new version supersedes an unanswered request.
    await db.approval.update({
      where: { id: third },
      data: { status: "SUPERSEDED", supersededByVersion: 4 },
    });
    expect(await drift(row.id)).toBe("APPROVED");

    const fourth = await send(4);
    await a.data.approvals.decide(fourth, {
      status: "CHANGES_REQUESTED",
      decidedById: decider,
      note: "Logo larger",
    });
    expect(await drift(row.id)).toBe("CHANGES_REQUESTED");

    // Only the withdrawn / superseded ones left: NONE.
    const lone = await task(a, { title: "withdrawn-only" });
    const onlyId = await (async () => {
      const deliverable = await version(a, lone.id, 1);
      return a.data.approvals.create({
        taskId: lone.id,
        deliverableId: deliverable.id,
        requestedById: a.admin.membershipId,
        statusBeforeId: null,
      });
    })();
    expect(await drift(lone.id)).toBe("PENDING");
    await a.data.approvals.withdraw(onlyId.id);
    expect(await drift(lone.id)).toBe("NONE");

    // The filter sees the same states.
    const states = (text: string) => filterFor(a, a.admin, text).then((f) => titles(a, f));
    expect(await states("approval=changes-requested")).toEqual(["approvals"]);
    expect(await states("approval=none")).toEqual(["withdrawn-only"]);
    expect(await states("approval=pending")).toEqual([]);
  });

  it("follows the real send and withdraw paths, not only the data layer", async () => {
    const { a } = await world();
    const row = await task(a, { title: "real-paths", owner: a.neha, clientId: a.acme.id });
    await db.task.update({ where: { id: row.id }, data: { visibility: "SHARED" } });
    const deliverable = await version(a, row.id, 1);
    const deps = {
      email: { provider: new FakeEmailProvider() },
      whatsapp: { provider: new FakeWhatsAppProvider() },
    };
    const key = `T-${row.number}`;
    const sent = await sendToClient(a.admin, key, deliverable.id, db, deps);
    expect(sent.status).toBe("ok");
    expect(await drift(row.id)).toBe("PENDING");
    const pending = await db.approval.findFirstOrThrow({
      where: { taskId: row.id, status: "PENDING" },
    });
    const withdrawn = await withdrawApproval(a.admin, key, pending.id, db);
    expect(withdrawn.status).toBe("ok");
    expect(await drift(row.id)).toBe("NONE");
  });

  it("never leaks between tasks or workspaces", async () => {
    const { a, b } = await world();
    const one = await task(a, { title: "one" });
    const other = await task(a, { title: "other" });
    const foreign = await task(b, { title: "foreign" });
    const deliverable = await version(a, one.id, 1);
    await a.data.approvals.create({
      taskId: one.id,
      deliverableId: deliverable.id,
      requestedById: a.admin.membershipId,
      statusBeforeId: null,
    });
    expect(await drift(one.id)).toBe("PENDING");
    expect(await drift(other.id)).toBe("NONE");
    expect(await drift(foreign.id)).toBe("NONE");
  });
});
