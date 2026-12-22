// S47: the dashboard's counts against a real database. A count is the total of
// the list its card opens, for every preset and every role that may open the
// dashboard; nobody else gets a number. Every assertion is on rows this file
// created, in workspaces it made.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { presetHref } from "../../src/lib/dashboard";
import { SUMMARY_PRESETS, type SummaryPreset } from "../../src/lib/task-query";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import {
  getDashboardList,
  getDashboardSummary,
} from "../../src/server/work/dashboard";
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

const NOW = new Date("2026-12-09T04:30:00Z"); // Wed 9 Dec 2026, 10:00 IST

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
  const rahul = await person(workspaceId, "MANAGER", "Rahul");
  const lone = await person(workspaceId, "MANAGER", "Lone");
  const neha = await person(workspaceId, "MEMBER", "Neha");
  const farah = await person(workspaceId, "GUEST", "Farah");
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  const north = await data.clients.create("Northstar");
  await data.clients.addManagers(north.id, [rahul.membershipId]);
  const client = await person(workspaceId, "CLIENT", "Asha", acme.id);
  const statuses = await workspaceStatuses(data);
  const by = (category: string) => statuses.find((s) => s.category === category)!;
  return {
    workspaceId,
    admin,
    arjun,
    rahul,
    lone,
    neha,
    farah,
    client,
    acme,
    north,
    active: by("ACTIVE"),
    done: by("DONE"),
    parked: by("PARKED"),
  };
}
type World = Awaited<ReturnType<typeof build>>;

interface Seed {
  clientId: string | null;
  status: "active" | "done" | "parked";
  due?: string;
  changed?: string;
  approval?: "PENDING" | "APPROVED";
}

async function task(w: World, seed: Seed) {
  return db.task.create({
    data: {
      workspaceId: w.workspaceId,
      number: ++counter,
      title: `Task ${counter}`,
      ownerId: w.neha.membershipId,
      assignedById: w.admin.membershipId,
      statusId: w[seed.status].id,
      clientId: seed.clientId,
      dueDate: seed.due ? new Date(`${seed.due}T00:00:00Z`) : null,
      ...(seed.changed && { statusChangedAt: new Date(seed.changed) }),
      ...(seed.approval && { approvalState: seed.approval }),
    },
  });
}

/** The same shape of tasks in a workspace, so a leak would show as a count. */
async function seedTasks(w: World, extra = 0) {
  const { acme, north } = w;
  const seeds: Seed[] = [
    { clientId: acme.id, status: "active", due: "2026-12-09" }, // due today
    { clientId: acme.id, status: "active", due: "2026-12-08" }, // overdue
    { clientId: north.id, status: "active", due: "2026-12-01" }, // overdue
    { clientId: acme.id, status: "parked", due: "2026-12-01" }, // not open
    {
      clientId: acme.id,
      status: "done",
      due: "2026-12-01",
      changed: "2026-12-08T05:00:00Z",
    }, // completed this week
    {
      clientId: north.id,
      status: "done",
      changed: "2026-12-02T05:00:00Z",
    }, // completed last week
    { clientId: acme.id, status: "active", approval: "PENDING" }, // waiting
    {
      clientId: north.id,
      status: "done",
      changed: "2026-12-08T09:00:00Z",
      approval: "APPROVED",
    }, // completed this week
    { clientId: null, status: "active" }, // no client: Admin only
  ];
  for (const seed of seeds) await task(w, seed);
  for (let i = 0; i < extra; i++) {
    await task(w, { clientId: acme.id, status: "active", due: "2026-12-01" });
  }
}

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  const a = await build(seeded.a);
  const b = await build(seeded.b);
  await seedTasks(a);
  // The other workspace has more of everything, overdue most of all.
  await seedTasks(b, 7);
  return { a, b };
}

const raw = (preset: SummaryPreset) =>
  new URLSearchParams(presetHref(preset).split("?")[1]);

describe("the summary counts", () => {
  it("an Admin counts every permitted task, and only this workspace's", async () => {
    const { a } = await world();
    expect(await getDashboardSummary(a.admin, NOW, db)).toEqual({
      open: 5,
      "due-today": 1,
      overdue: 2,
      waiting: 1,
      "completed-week": 2,
    });
  });

  it("a Manager counts only the tasks of assigned clients", async () => {
    const { a } = await world();
    expect(await getDashboardSummary(a.arjun, NOW, db)).toEqual({
      open: 3,
      "due-today": 1,
      overdue: 1,
      waiting: 1,
      "completed-week": 1,
    });
    expect(await getDashboardSummary(a.rahul, NOW, db)).toEqual({
      open: 1,
      "due-today": 0,
      overdue: 1,
      waiting: 0,
      "completed-week": 1,
    });
  });

  it("a Manager with no client has real zeros", async () => {
    const { a } = await world();
    expect(await getDashboardSummary(a.lone, NOW, db)).toEqual({
      open: 0,
      "due-today": 0,
      overdue: 0,
      waiting: 0,
      "completed-week": 0,
    });
  });

  it("gives a Member, a Guest and a Client user no numbers", async () => {
    const { a } = await world();
    for (const actor of [a.neha, a.farah, a.client]) {
      expect(await getDashboardSummary(actor, NOW, db)).toBeNull();
      expect(await getDashboardList(actor, new URLSearchParams(""), NOW, db)).toBeNull();
    }
  });

  it("does not move the day in Kolkata: just before and after its midnight", async () => {
    const { a } = await world();
    // 23:59 IST on the 9th (18:29 UTC): still the 9th.
    const before = await getDashboardSummary(a.admin, new Date("2026-12-09T18:29:00Z"), db);
    expect(before?.["due-today"]).toBe(1);
    // 00:01 IST on the 10th: nothing is due on the 10th, and the 9th's task is overdue.
    const after = await getDashboardSummary(a.admin, new Date("2026-12-09T18:31:00Z"), db);
    expect(after?.["due-today"]).toBe(0);
    expect(after?.overdue).toBe(3);
  });
});

describe("a count is the total of the list it opens", () => {
  it.each(["admin", "arjun", "rahul", "lone"] as const)(
    "%s: every preset",
    async (who) => {
      const { a } = await world();
      const actor = a[who];
      const counts = await getDashboardSummary(actor, NOW, db);
      expect(counts).not.toBeNull();
      for (const preset of SUMMARY_PRESETS) {
        const shown = await getDashboardList(actor, raw(preset), NOW, db);
        expect(shown?.list.total, `${who} ${preset}`).toBe(counts![preset]);
        expect(shown?.list.rows).toHaveLength(counts![preset]);
      }
    },
  );

  it("the card's own address is what the list reads", async () => {
    const { a } = await world();
    const shown = await getDashboardList(a.admin, raw("overdue"), NOW, db);
    expect(shown?.query.due).toBe("overdue");
    expect(shown?.query.open).toBe(true);
    expect(shown?.everything).toBe(9);
    // No filter: the list is everything, and nothing extra is counted.
    const all = await getDashboardList(a.admin, new URLSearchParams(""), NOW, db);
    expect(all?.list.total).toBe(9);
    expect(all?.everything).toBe(9);
  });

  it("only open tasks past their date say how many days late they are", async () => {
    const { a } = await world();
    for (const search of ["", "group=status"]) {
      const { list } = (await getDashboardList(
        a.admin,
        new URLSearchParams(search),
        NOW,
        db,
      ))!;
      // Not the one due today, nor the parked and completed ones due on 1 December.
      expect(list.rows).toHaveLength(9);
      expect(
        list.rows.flatMap((row) => ("late" in row ? [row.late] : [])).sort(),
        search,
      ).toEqual([1, 8]);
    }
  });

  it("a hand-made filter cannot widen a Manager's scope", async () => {
    const { a } = await world();
    const shown = await getDashboardList(
      a.arjun,
      new URLSearchParams(`open=1&client=${a.north.id}`),
      NOW,
      db,
    );
    expect(shown?.list.total).toBe(0);
    // Arjun's own scope: the five Acme tasks, nothing of Northstar's.
    expect(shown?.everything).toBe(5);
  });
});
