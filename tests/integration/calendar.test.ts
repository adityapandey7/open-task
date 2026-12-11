// S56: the Calendar. Tasks sit on their due dates across the whole visible grid
// (spill-over days included), read from the same permitted query as the list
// (the viewer's own scope ANDed last); day totals are exact, each day carries at
// most three chips, and a day's full list is read on demand. Tasks of another
// workspace or of a client a Manager is not assigned to never appear on a day,
// in a count or in the no-due-date line. Each test builds its own workspaces.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { DAY_CHIPS } from "../../src/lib/calendar";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import {
  calendarDay,
  calendarMonth,
  type CalendarMonth,
} from "../../src/server/work/calendar";
import { getDashboardCalendar, getDashboardList } from "../../src/server/work/dashboard";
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

// Fri 11 Dec 2026, 12:00 in Kolkata.
const NOW = new Date("2026-12-11T06:30:00Z");
const q = (search: string) => new URLSearchParams(search);
type Role = WorkActor["role"];

async function person(workspaceId: string, role: Role, name: string): Promise<WorkActor> {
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
  return { admin, arjun, neha, farah, asha, acme, northstar, id, number: 0 };
}
type World = Awaited<ReturnType<typeof build>>;

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

async function task(
  w: World,
  owner: WorkActor,
  options: {
    status?: string;
    client?: { id: string } | null;
    due?: string;
    title?: string;
  } = {},
) {
  const n = ++w.number;
  const row = await db.task.create({
    data: {
      workspaceId: w.admin.workspaceId,
      number: n,
      title: options.title ?? `Task ${n}`,
      ownerId: owner.membershipId,
      assignedById: w.admin.membershipId,
      statusId: w.id(options.status ?? "Not started"),
      clientId: options.client === null ? null : (options.client ?? w.acme).id,
      dueDate: options.due ? new Date(`${options.due}T00:00:00Z`) : null,
    },
  });
  return { key: `T-${n}`, id: row.id };
}

const day = (month: CalendarMonth | null, iso: string) =>
  month!.days.find((one) => one.iso === iso);
const keysOn = (month: CalendarMonth | null) =>
  month!.days.flatMap((one) => one.chips.map((chip) => chip.key));

describe("tasks on their due dates", () => {
  it("places each task on its day across the whole grid, Monday first, with exact totals", async () => {
    const { a: w } = await world();
    // The December 2026 grid runs Mon 30 Nov to Sun 3 Jan.
    const before = await task(w, w.neha, { due: "2026-11-29" });
    const spillStart = await task(w, w.neha, { due: "2026-11-30" });
    const first = await task(w, w.neha, { due: "2026-12-01", status: "In progress" });
    const busy = [];
    for (let i = 0; i < 5; i++) busy.push(await task(w, w.neha, { due: "2026-12-11" }));
    const spillEnd = await task(w, w.neha, { due: "2027-01-03", status: "Completed" });
    const after = await task(w, w.neha, { due: "2027-01-04" });
    await task(w, w.neha);
    await task(w, w.neha);

    const month = await calendarMonth(w.admin, q("view=calendar"), NOW, db);
    expect(month!.month).toBe("2026-12");
    expect(month!.today).toBe("2026-12-11");
    const keys = keysOn(month);
    expect(keys).toEqual(expect.arrayContaining([spillStart.key, first.key, spillEnd.key]));
    expect(keys).not.toContain(before.key);
    expect(keys).not.toContain(after.key);
    // Spill-over days show their tasks; "in December" counts December only.
    expect(day(month, "2026-11-30")!.total).toBe(1);
    expect(day(month, "2027-01-03")!.total).toBe(1);
    expect(month!.inMonth).toBe(6);
    // At most three chips a day, by number, with the day's full total.
    const eleventh = day(month, "2026-12-11")!;
    expect(eleventh.total).toBe(5);
    expect(eleventh.chips.map((chip) => chip.key)).toEqual(
      busy.slice(0, DAY_CHIPS).map((one) => one.key),
    );
    // Chips carry what they are drawn with.
    expect(day(month, "2026-12-01")!.chips[0]).toMatchObject({
      key: first.key,
      dueIso: "2026-12-01",
      client: "Acme Retail",
      owner: "Neha Iyer",
      status: { name: "In progress", category: "ACTIVE" },
      overdue: true,
    });
    expect(day(month, "2027-01-03")!.chips[0].overdue).toBe(false);
    // Every matching task, and those of them without a due date.
    expect(month!.total).toBe(12);
    expect(month!.noDue).toBe(2);
    const list = await getDashboardList(w.admin, q(""), NOW, db);
    expect(month!.total).toBe(list!.list.total);
    // The phone's day opens on today, with its tasks.
    expect(month!.selected.iso).toBe("2026-12-11");
    expect(month!.selected.total).toBe(5);
    expect(month!.selected.tasks.map((t) => t.key)).toEqual(busy.map((one) => one.key));
  });

  it("shows another month when asked, and the current month when the month is malformed", async () => {
    const { a: w } = await world();
    const jan = await task(w, w.neha, { due: "2027-01-08" });
    const feb = await task(w, w.neha, { due: "2027-02-15" });
    const january = await calendarMonth(w.admin, q("view=calendar&month=2027-01"), NOW, db);
    expect(january!.month).toBe("2027-01");
    expect(keysOn(january)).toEqual([jan.key]);
    // Not today's month: the phone opens on the first day with tasks.
    expect(january!.selected.iso).toBe("2027-01-08");
    const bad = await calendarMonth(w.admin, q("view=calendar&month=2026-13"), NOW, db);
    expect(bad!.month).toBe("2026-12");
    expect(bad!.ignored).toEqual(["month"]);
    expect(keysOn(bad)).not.toContain(feb.key);
  });

  it("decides today and the default month in Asia/Kolkata", async () => {
    const { a: w } = await world();
    const newYear = await task(w, w.neha, { due: "2027-01-01" });
    // 1 Jan 2027, 00:10 in Kolkata is still 31 Dec in UTC.
    const at = new Date("2026-12-31T18:40:00Z");
    const month = await calendarMonth(w.admin, q("view=calendar"), at, db);
    expect(month!.month).toBe("2027-01");
    expect(month!.today).toBe("2027-01-01");
    expect(month!.selected.iso).toBe("2027-01-01");
    expect(keysOn(month)).toContain(newYear.key);
  });
});

describe("filters", () => {
  it("apply to every day, the counts and the no-due-date line, as they do to the list", async () => {
    const { a: w } = await world();
    const hit = await task(w, w.neha, { due: "2026-12-14", status: "Under review" });
    await task(w, w.neha, { due: "2026-12-14", status: "Not started" });
    await task(w, w.neha, { due: "2026-12-15", status: "Under review", client: w.northstar });
    await task(w, w.neha, { status: "Under review" });
    await task(w, w.neha, { status: "Not started" });
    const search = `view=calendar&client=${w.acme.id}&status=${w.id("Under review")}`;
    const month = await calendarMonth(w.admin, q(search), NOW, db);
    expect(keysOn(month)).toEqual([hit.key]);
    expect(month!.inMonth).toBe(1);
    expect(month!.total).toBe(2);
    expect(month!.noDue).toBe(1);
    expect(month!.everything).toBe(5);
    const list = await getDashboardList(w.admin, q(search.replace("view=calendar&", "")), NOW, db);
    expect(month!.total).toBe(list!.list.total);
  });

  it("narrows to a due filter: overdue days only, and no undated tasks", async () => {
    const { a: w } = await world();
    const late = await task(w, w.neha, { due: "2026-12-09", status: "In progress" });
    await task(w, w.neha, { due: "2026-12-09", status: "Completed" });
    await task(w, w.neha, { due: "2026-12-20", status: "In progress" });
    await task(w, w.neha);
    const month = await calendarMonth(w.admin, q("view=calendar&due=overdue"), NOW, db);
    expect(keysOn(month)).toEqual([late.key]);
    expect(month!.noDue).toBe(0);
    // A range outside the grid matches nothing in it.
    const outside = await calendarMonth(
      w.admin,
      q("view=calendar&dueFrom=2027-03-01&dueTo=2027-03-31"),
      NOW,
      db,
    );
    expect(outside!.days).toEqual([]);
    expect(outside!.inMonth).toBe(0);
  });

  it("reads a whole day on demand, with the same filters", async () => {
    const { a: w } = await world();
    const made = [];
    for (let i = 0; i < 6; i++) made.push(await task(w, w.neha, { due: "2026-12-18" }));
    await task(w, w.neha, { due: "2026-12-18", client: w.northstar });
    const all = await calendarDay(w.admin, q("view=calendar"), "2026-12-18", NOW, db);
    expect(all).toMatchObject({ status: "ok", iso: "2026-12-18", total: 7 });
    const acme = await calendarDay(
      w.admin,
      q(`view=calendar&client=${w.acme.id}`),
      "2026-12-18",
      NOW,
      db,
    );
    expect(acme.status).toBe("ok");
    if (acme.status !== "ok") return;
    expect(acme.total).toBe(6);
    expect(acme.tasks.map((t) => t.key)).toEqual(made.map((one) => one.key));
    // A day that is not one, or outside the years a month may be in.
    for (const bad of ["2026-02-30", "18 Dec", 20261218, null, "1999-12-31", "2101-01-01"]) {
      expect(await calendarDay(w.admin, q("view=calendar"), bad, NOW, db)).toEqual({
        status: "denied",
      });
    }
  });
});

describe("who sees which tasks", () => {
  it("gives a Manager only the assigned clients' tasks, on days and in every count", async () => {
    const { a: w } = await world();
    const mine = await task(w, w.neha, { due: "2026-12-16" });
    const other = await task(w, w.neha, { due: "2026-12-16", client: w.northstar });
    const loose = await task(w, w.neha, { due: "2026-12-16", client: null });
    await task(w, w.neha, { client: w.northstar });
    await task(w, w.neha, { client: null });
    const month = await calendarMonth(w.arjun, q("view=calendar"), NOW, db);
    expect(keysOn(month)).toEqual([mine.key]);
    expect(day(month, "2026-12-16")!.total).toBe(1);
    expect(month!.total).toBe(1);
    expect(month!.noDue).toBe(0);
    const dayList = await calendarDay(w.arjun, q("view=calendar"), "2026-12-16", NOW, db);
    expect(dayList).toMatchObject({ status: "ok", total: 1 });
    if (dayList.status === "ok") {
      expect(dayList.tasks.map((t) => t.key)).not.toContain(other.key);
      expect(dayList.tasks.map((t) => t.key)).not.toContain(loose.key);
    }
    // Asking for the unassigned client by id gives nothing, not its tasks.
    const forced = await calendarMonth(w.arjun, q(`view=calendar&client=${w.northstar.id}`), NOW, db);
    expect(forced!.days).toEqual([]);
    expect(forced!.forcedEmpty).toBe(true);
    expect(forced!.total).toBe(0);
    expect(await getDashboardCalendar(w.arjun, q("view=calendar"), NOW, db)).not.toBeNull();
  });

  it("gives a Member and a Guest their own and watched tasks only, and no dashboard calendar", async () => {
    const { a: w } = await world();
    const own = await task(w, w.neha, { due: "2026-12-17" });
    const watched = await task(w, w.arjun, { due: "2026-12-17" });
    await db.taskWatcher.create({
      data: { workspaceId: w.admin.workspaceId, taskId: watched.id, membershipId: w.neha.membershipId },
    });
    const unrelated = await task(w, w.arjun, { due: "2026-12-17" });
    const guests = await task(w, w.farah, { due: "2026-12-17" });
    const neha = await calendarMonth(w.neha, q("view=calendar"), NOW, db);
    expect(keysOn(neha).sort()).toEqual([own.key, watched.key].sort());
    expect(keysOn(neha)).not.toContain(unrelated.key);
    expect(day(neha, "2026-12-17")!.total).toBe(2);
    const farah = await calendarMonth(w.farah, q("view=calendar"), NOW, db);
    expect(keysOn(farah)).toEqual([guests.key]);
    expect(await getDashboardCalendar(w.neha, q("view=calendar"), NOW, db)).toBeNull();
    expect(await getDashboardCalendar(w.farah, q("view=calendar"), NOW, db)).toBeNull();
  });

  it("gives a client user no calendar and no day", async () => {
    const { a: w } = await world();
    await task(w, w.neha, { due: "2026-12-16" });
    expect(await calendarMonth(w.asha, q("view=calendar"), NOW, db)).toBeNull();
    expect(await calendarDay(w.asha, q("view=calendar"), "2026-12-16", NOW, db)).toEqual({
      status: "denied",
    });
    expect(await getDashboardCalendar(w.asha, q("view=calendar"), NOW, db)).toBeNull();
  });

  it("never shows another workspace's tasks on a day or in a count, even asked for by id", async () => {
    const { a, b } = await world();
    const own = await task(a, a.neha, { due: "2026-12-16" });
    await task(b, b.neha, { due: "2026-12-16", title: "Foreign calendar" });
    await task(b, b.neha, { title: "Foreign undated" });
    const month = await calendarMonth(a.admin, q("view=calendar"), NOW, db);
    expect(keysOn(month)).toEqual([own.key]);
    expect(day(month, "2026-12-16")!.total).toBe(1);
    expect(month!.total).toBe(1);
    expect(month!.noDue).toBe(0);
    const dayList = await calendarDay(a.admin, q("view=calendar"), "2026-12-16", NOW, db);
    expect(dayList).toMatchObject({ status: "ok", total: 1 });
    if (dayList.status === "ok") {
      expect(dayList.tasks.some((t) => t.title === "Foreign calendar")).toBe(false);
    }
    // Another workspace's client and status ids match nothing.
    for (const search of [`client=${b.acme.id}`, `status=${b.id("Not started")}`]) {
      const asked = await calendarMonth(a.admin, q(`view=calendar&${search}`), NOW, db);
      expect(asked!.days, search).toEqual([]);
      expect(asked!.total, search).toBe(0);
    }
  });
});
