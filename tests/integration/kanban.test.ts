// S55: the Kanban board. Columns are the workspace's statuses in its order, read
// from the same permitted query as the list (the viewer's own scope ANDed
// last), with totals from one groupBy; each column shows 50 cards and "Show 50
// more" reads that column only. Tasks of another workspace or of a client a
// Manager is not assigned to never appear in a column or a count. Moves go
// through setStatus, so its rules decide; the board only says who may try.
// Assertions are on this file's own workspaces.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { COLUMN_PAGE } from "../../src/lib/kanban";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import { getDashboardBoard, getDashboardList } from "../../src/server/work/dashboard";
import {
  kanbanBoard,
  kanbanColumn,
  type KanbanBoard,
} from "../../src/server/work/kanban";
import { workspaceStatuses } from "../../src/server/work/statuses";
import { setStatus } from "../../src/server/work/task-status";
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

const NOW = new Date("2026-12-11T06:30:00Z");
const q = (search: string) => new URLSearchParams(search);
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

async function build(seeded: { workspaceId: string; membershipId: string }) {
  const { workspaceId } = seeded;
  const admin: WorkActor = { ...seeded, role: "ADMIN" };
  const arjun = await person(workspaceId, "MANAGER", "Arjun Mehta");
  const neha = await person(workspaceId, "MEMBER", "Neha Iyer");
  const farah = await person(workspaceId, "GUEST", "Farah Khan");
  const asha = await person(workspaceId, "CLIENT", "Asha Rao");
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  const northstar = await data.clients.create("Northstar");
  const statuses = await workspaceStatuses(data);
  const id = (name: string) => statuses.find((s) => s.name === name)!.id;
  return { admin, arjun, neha, farah, asha, acme, northstar, statuses, id };
}
type World = Awaited<ReturnType<typeof build>>;

let number = 0;
async function task(
  w: World,
  owner: WorkActor,
  options: {
    status?: string;
    client?: { id: string } | null;
    due?: string;
    deliverable?: boolean;
    title?: string;
  } = {},
) {
  const n = ++number;
  const row = await db.task.create({
    data: {
      workspaceId: w.admin.workspaceId,
      number: n,
      title: options.title ?? `Task ${n}`,
      ownerId: owner.membershipId,
      assignedById: w.admin.membershipId,
      statusId: w.id(options.status ?? "Not started"),
      clientId: options.client === null ? null : (options.client ?? w.acme).id,
      dueDate: options.due ? new Date(options.due) : null,
    },
  });
  if (options.deliverable) {
    await db.deliverable.create({
      data: {
        workspaceId: w.admin.workspaceId,
        taskId: row.id,
        addedById: owner.membershipId,
        kind: "LINK",
        url: "https://example.com/work",
      },
    });
  }
  return { key: `T-${n}`, id: row.id };
}

const watch = (w: World, taskId: string, who: WorkActor) =>
  db.taskWatcher.create({
    data: { workspaceId: w.admin.workspaceId, taskId, membershipId: who.membershipId },
  });

/** Every key on the board, column by column. */
const keysOf = (board: KanbanBoard | null) =>
  board!.columns.flatMap((column) => column.cards.map((card) => card.key));
const column = (board: KanbanBoard | null, name: string) =>
  board!.columns.find((one) => one.name === name)!;

let a: World;
let b: World;
beforeAll(async () => {
  const seeded = await seedTwoWorkspaces(db);
  a = await build(seeded.a);
  b = await build(seeded.b);
});

describe("the board's columns", () => {
  it("follow the workspace's status order, with every status present and totals that add up", async () => {
    const w = a;
    const made = [
      await task(w, w.neha, { status: "In progress", due: "2026-12-15" }),
      await task(w, w.neha, { status: "In progress", due: "2026-12-12" }),
      await task(w, w.neha, { status: "In progress" }),
      await task(w, w.arjun, { status: "Completed", due: "2026-12-01" }),
    ];
    const board = await kanbanBoard(w.admin, q("view=kanban"), NOW, db);
    expect(board!.columns.map((c) => c.name)).toEqual(
      w.statuses.map((s) => s.name),
    );
    // Totals are the groupBy's, and add up to the list total of the same query.
    const list = await getDashboardList(w.admin, q(""), NOW, db);
    expect(board!.total).toBe(list!.list.total);
    expect(board!.columns.reduce((sum, c) => sum + c.total, 0)).toBe(board!.total);
    // Inside a column: due date first, no date last, then ID.
    const progress = column(board, "In progress").cards.map((c) => c.key);
    expect(progress.filter((key) => made.some((m) => m.key === key))).toEqual([
      made[1].key,
      made[0].key,
      made[2].key,
    ]);
    // A column with nothing in it is still drawn, in its place.
    expect(column(board, "Parked")).toMatchObject({ total: 0, cards: [] });
    // Overdue is before today (Kolkata) and not Completed or Parked.
    const done = column(board, "Completed").cards.find((c) => c.key === made[3].key)!;
    expect(done.overdue).toBe(false);
  });

  it("use the same filters as the list, and an empty filter result is an empty board", async () => {
    const w = a;
    const acmeTask = await task(w, w.neha, { status: "Under review", title: "Kanban acme filter" });
    await task(w, w.neha, { status: "Under review", client: w.northstar });
    const search = `view=kanban&client=${w.acme.id}&status=${w.id("Under review")}`;
    const board = await kanbanBoard(w.admin, q(search), NOW, db);
    const list = await getDashboardList(w.admin, q(search), NOW, db);
    expect(board!.total).toBe(list!.list.total);
    expect(keysOf(board)).toContain(acmeTask.key);
    expect(
      board!.columns.filter((c) => c.name !== "Under review").every((c) => c.total === 0),
    ).toBe(true);
    expect(board!.everything).toBeGreaterThan(board!.total);
    // A filter that matches nothing.
    const none = await kanbanBoard(w.admin, q(`view=kanban&due=today&client=${w.northstar.id}&status=${w.id("Parked")}`), NOW, db);
    expect(none!.total).toBe(0);
    expect(none!.columns).toHaveLength(w.statuses.length);
  });

  it("marks an open task due before today as overdue", async () => {
    const w = a;
    const late = await task(w, w.neha, { status: "In progress", due: "2026-12-10" });
    const today = await task(w, w.neha, { status: "In progress", due: "2026-12-11" });
    const board = await kanbanBoard(w.admin, q("view=kanban"), NOW, db);
    const cards = column(board, "In progress").cards;
    expect(cards.find((c) => c.key === late.key)!.overdue).toBe(true);
    expect(cards.find((c) => c.key === today.key)!.overdue).toBe(false);
  });
});

describe("who sees which cards and may move them", () => {
  it("gives a Manager only the assigned clients' tasks, in columns and in counts", async () => {
    const w = b;
    const mine = await task(w, w.neha, { status: "In progress" });
    const other = await task(w, w.neha, { status: "In progress", client: w.northstar });
    const loose = await task(w, w.neha, { status: "In progress", client: null });
    const board = await kanbanBoard(w.arjun, q("view=kanban"), NOW, db);
    const keys = keysOf(board);
    expect(keys).toContain(mine.key);
    expect(keys).not.toContain(other.key);
    expect(keys).not.toContain(loose.key);
    const scoped = await db.task.count({
      where: { workspaceId: w.admin.workspaceId, clientId: w.acme.id },
    });
    expect(board!.total).toBe(scoped);
    // Asking for the unassigned client by id gives nothing, not its tasks.
    const forced = await kanbanBoard(w.arjun, q(`view=kanban&client=${w.northstar.id}`), NOW, db);
    expect(forced!.total).toBe(0);
    expect(forced!.forcedEmpty).toBe(true);
    // Every card a Manager sees is theirs to move.
    expect(board!.columns.every((c) => c.cards.every((card) => card.movable))).toBe(true);
  });

  it("gives a Member their own and watched tasks, and only their own to move", async () => {
    const w = b;
    const own = await task(w, w.neha, { status: "Not started" });
    const watched = await task(w, w.arjun, { status: "Not started" });
    await watch(w, watched.id, w.neha);
    const unrelated = await task(w, w.arjun, { status: "Not started" });
    const board = await kanbanBoard(w.neha, q("view=kanban"), NOW, db);
    const cards = board!.columns.flatMap((c) => c.cards);
    expect(cards.map((c) => c.key)).not.toContain(unrelated.key);
    expect(cards.find((c) => c.key === own.key)).toMatchObject({ movable: true, watching: false });
    expect(cards.find((c) => c.key === watched.key)).toMatchObject({ movable: false, watching: true });
    // The server agrees: the watched task cannot be moved.
    expect(await setStatus(w.neha, watched.key, w.id("In progress"), 0, db)).toEqual({
      status: "denied",
    });
  });

  it("gives a Guest only their own and watched tasks", async () => {
    const w = b;
    const own = await task(w, w.farah, { status: "Parked" });
    const board = await kanbanBoard(w.farah, q("view=kanban"), NOW, db);
    expect(keysOf(board)).toEqual([own.key]);
    expect(board!.total).toBe(1);
  });

  it("gives a client user no board and no column, and no dashboard board to a Member", async () => {
    const w = b;
    expect(await kanbanBoard(w.asha, q("view=kanban"), NOW, db)).toBeNull();
    expect(await kanbanColumn(w.asha, q("view=kanban"), w.id("Parked"), 0, NOW, db)).toEqual({
      status: "denied",
    });
    expect(await getDashboardBoard(w.neha, q("view=kanban"), NOW, db)).toBeNull();
    expect(await getDashboardBoard(w.farah, q("view=kanban"), NOW, db)).toBeNull();
    expect(await getDashboardBoard(w.arjun, q("view=kanban"), NOW, db)).not.toBeNull();
  });

  it("never shows another workspace's tasks, even asked for by id", async () => {
    const foreign = await task(b, b.neha, { status: "In progress", title: "Foreign kanban" });
    const board = await kanbanBoard(a.admin, q("view=kanban"), NOW, db);
    expect(keysOf(board)).not.toContain(foreign.key);
    expect(board!.columns.flatMap((c) => c.cards).some((c) => c.title === "Foreign kanban")).toBe(false);
    const total = await db.task.count({ where: { workspaceId: a.admin.workspaceId } });
    expect(board!.total).toBe(total);
    // Another workspace's client and status ids match nothing.
    const asked = await kanbanBoard(a.admin, q(`view=kanban&client=${b.acme.id}`), NOW, db);
    expect(asked!.total).toBe(0);
    expect(
      await kanbanColumn(a.admin, q("view=kanban"), b.id("In progress"), 0, NOW, db),
    ).toEqual({ status: "denied" });
  });
});

describe("a column over 50 cards", () => {
  it("shows the first 50, then the next ones of that column only", async () => {
    const seeded = await seedTwoWorkspaces(db);
    const w = await build(seeded.a);
    const start = 10_000;
    await db.task.createMany({
      data: Array.from({ length: 57 }, (_, i) => ({
        workspaceId: w.admin.workspaceId,
        number: start + i,
        title: `Bulk ${i}`,
        ownerId: w.neha.membershipId,
        assignedById: w.admin.membershipId,
        statusId: w.id("In progress"),
        clientId: w.acme.id,
        dueDate: new Date(Date.UTC(2026, 11, 1 + (i % 28))),
      })),
    });
    await task(w, w.neha, { status: "Not started" });
    const board = await kanbanBoard(w.admin, q("view=kanban"), NOW, db);
    const progress = column(board, "In progress");
    expect(progress.total).toBe(57);
    expect(progress.cards).toHaveLength(COLUMN_PAGE);
    expect(column(board, "Not started").cards).toHaveLength(1);

    const more = await kanbanColumn(w.admin, q("view=kanban"), w.id("In progress"), 50, NOW, db);
    expect(more.status).toBe("ok");
    if (more.status !== "ok") return;
    expect(more.total).toBe(57);
    expect(more.cards).toHaveLength(7);
    // Together, each task once, in column order.
    const all = [...progress.cards, ...more.cards].map((c) => c.key);
    expect(new Set(all).size).toBe(57);
    const dues = [...progress.cards, ...more.cards].map((c) => c.dueIso!);
    expect([...dues].sort()).toEqual(dues);
    // Only "In progress" cards.
    expect([...progress.cards, ...more.cards].every((c) => c.status.name === "In progress")).toBe(true);

    // A hostile offset or status is refused.
    for (const skip of [-1, 1.5, "50", 10_001]) {
      expect(await kanbanColumn(w.admin, q("view=kanban"), w.id("In progress"), skip, NOW, db)).toEqual({
        status: "denied",
      });
    }
    expect(await kanbanColumn(w.admin, q("view=kanban"), randomUUID(), 0, NOW, db)).toEqual({
      status: "denied",
    });
    // The filters of the address apply to the column too.
    const filtered = await kanbanColumn(
      w.admin,
      q(`view=kanban&client=${w.northstar.id}`),
      w.id("In progress"),
      0,
      NOW,
      db,
    );
    expect(filtered).toEqual({ status: "ok", total: 0, cards: [] });
  });
});

describe("moving a card", () => {
  it("is setStatus: it saves, and refuses without a deliverable or when a review is pending", async () => {
    const w = a;
    const plain = await task(w, w.arjun, { status: "Not started" });
    expect(await setStatus(w.arjun, plain.key, w.id("In progress"), 0, db)).toEqual({
      status: "ok",
      name: "In progress",
    });
    const board = await kanbanBoard(w.admin, q("view=kanban"), NOW, db);
    expect(column(board, "In progress").cards.map((c) => c.key)).toContain(plain.key);
    // Under review needs a deliverable.
    const bare = await task(w, w.arjun, { status: "In progress" });
    expect(await setStatus(w.arjun, bare.key, w.id("Under review"), 0, db)).toEqual({
      status: "needs-deliverable",
    });
    // A Manager does not complete their own task under review.
    const own = await task(w, w.arjun, { status: "Under review", deliverable: true });
    expect(await setStatus(w.arjun, own.key, w.id("Completed"), 0, db)).toEqual({
      status: "review-pending",
    });
    // A single move to Completed needs no confirmation.
    const done = await task(w, w.arjun, { status: "In progress" });
    expect(await setStatus(w.admin, done.key, w.id("Completed"), 0, db)).toEqual({
      status: "ok",
      name: "Completed",
    });
  });
});
