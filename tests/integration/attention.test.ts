// S48: the attention panel against a real database. Each group's count is the
// total of the list its "View all" opens, for every role that may open the
// dashboard; the worst five come first; Completed and Parked are in no group;
// one group failing leaves the others. Every assertion is on rows this file
// created, in workspaces it made.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  ATTENTION_RULES,
  attentionQuery,
  serialiseTaskQuery,
  type AttentionRule,
} from "../../src/lib/task-query";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import {
  getAttention,
  getDashboardList,
  type AttentionPanel,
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
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const before = (ms: number) => new Date(NOW.getTime() - ms);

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
    review: statuses.find((s) => s.role === "REVIEW")!,
  };
}
type World = Awaited<ReturnType<typeof build>>;

interface Seed {
  title: string;
  clientId?: string;
  status?: "active" | "done" | "parked" | "review";
  due?: string;
  /** Hours since the status last changed. */
  changedHoursAgo?: number;
  /** Milliseconds since the task was last updated. */
  updatedAgo?: number;
  /** Days since a request was sent to the client. */
  requestedDaysAgo?: number;
}

async function task(w: World, seed: Seed) {
  const row = await db.task.create({
    data: {
      workspaceId: w.workspaceId,
      number: ++counter,
      title: seed.title,
      ownerId: w.neha.membershipId,
      assignedById: w.admin.membershipId,
      statusId: w[seed.status ?? "active"].id,
      clientId: seed.clientId ?? w.acme.id,
      dueDate: seed.due ? new Date(`${seed.due}T00:00:00Z`) : null,
      ...(seed.changedHoursAgo !== undefined && {
        statusChangedAt: before(seed.changedHoursAgo * HOUR),
      }),
    },
  });
  if (seed.updatedAgo !== undefined) {
    // updatedAt is set by the client library; write it directly.
    await db.$executeRaw`UPDATE tasks SET updated_at = ${before(seed.updatedAgo)} WHERE id = ${row.id}`;
  }
  if (seed.requestedDaysAgo !== undefined) {
    const version = await db.deliverable.create({
      data: {
        workspaceId: w.workspaceId,
        taskId: row.id,
        addedById: w.neha.membershipId,
        kind: "LINK",
        url: `https://example.com/${row.id}`,
      },
    });
    await db.approval.create({
      data: {
        workspaceId: w.workspaceId,
        taskId: row.id,
        deliverableId: version.id,
        requestedById: w.admin.membershipId,
        status: "PENDING",
        requestedAt: before(seed.requestedDaysAgo * DAY),
      },
    });
  }
  return row;
}

/** Tasks in every group, and tasks that are in none. */
async function seedAttention(w: World) {
  for (let day = 1; day <= 7; day++) {
    await task(w, { title: `over-${day}`, due: `2026-12-0${day}` });
  }
  await task(w, { title: "over-north", clientId: w.north.id, due: "2026-12-08" });
  // Overdue and long in review: in two groups.
  await task(w, {
    title: "multi",
    status: "review",
    due: "2026-12-01",
    changedHoursAgo: 110,
  });
  await task(w, { title: "done-late", status: "done", due: "2026-12-01" });
  await task(w, { title: "parked-late", status: "parked", due: "2026-12-01" });
  await task(w, { title: "due-today", due: "2026-12-09" });

  await task(w, { title: "rv-100h", status: "review", changedHoursAgo: 100 });
  await task(w, {
    title: "rv-80h",
    status: "review",
    clientId: w.north.id,
    changedHoursAgo: 80,
  });
  await task(w, { title: "rv-72h", status: "review", changedHoursAgo: 72 });
  await task(w, { title: "rv-71h", status: "review", changedHoursAgo: 71 });

  for (let days = 1; days <= 6; days++) {
    await task(w, { title: `wait-${days}`, requestedDaysAgo: days });
  }
  await task(w, { title: "wait-done", status: "done", requestedDaysAgo: 20 });

  await task(w, { title: "stale-20d", updatedAgo: 20 * DAY });
  await task(w, { title: "stale-8d", updatedAgo: 8 * DAY });
  await task(w, { title: "stale-7d", updatedAgo: 7 * DAY });
  await task(w, { title: "stale-6d", updatedAgo: 6 * DAY });
  await task(w, { title: "stale-done", status: "done", updatedAgo: 30 * DAY });
  await task(w, { title: "stale-parked", status: "parked", updatedAgo: 30 * DAY });
}

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  const a = await build(seeded.a);
  const b = await build(seeded.b);
  await seedAttention(a);
  // The other workspace has the same tasks, so a leak would double a count.
  await seedAttention(b);
  return { a, b };
}

type Ok = Extract<AttentionPanel["groups"][number], { ok: true }>;

async function panel(actor: WorkActor) {
  const found = await getAttention(actor, NOW, db);
  expect(found).not.toBeNull();
  return found!;
}

function groupsOf(found: AttentionPanel) {
  const out = {} as Record<AttentionRule, Ok["group"]>;
  for (const result of found.groups) {
    expect(result.ok, result.rule).toBe(true);
    if (result.ok) out[result.rule] = result.group;
  }
  return out;
}

const counts = (found: AttentionPanel) => {
  const groups = groupsOf(found);
  return ATTENTION_RULES.map((rule) => groups[rule].count);
};

describe("the four groups", () => {
  it("an Admin: counts, worst five first, only this workspace's", async () => {
    const { a } = await world();
    const found = await panel(a.admin);
    expect(found.groups.map((result) => result.rule)).toEqual([
      "overdue",
      "in-review",
      "pending-approval",
      "not-updated",
    ]);
    // over-1..7, over-north, multi; rv-100h, rv-80h, multi; wait-1..6; two stale.
    expect(counts(found)).toEqual([9, 3, 6, 2]);
    const groups = groupsOf(found);
    // Longest overdue first; ties by number.
    expect(groups.overdue.rows.map((row) => row.title)).toEqual([
      "over-1",
      "multi",
      "over-2",
      "over-3",
      "over-4",
    ]);
    expect(groups["in-review"].rows.map((row) => row.title)).toEqual([
      "multi",
      "rv-100h",
      "rv-80h",
    ]);
    // Oldest request first, five of six.
    expect(groups["pending-approval"].rows.map((row) => row.title)).toEqual([
      "wait-6",
      "wait-5",
      "wait-4",
      "wait-3",
      "wait-2",
    ]);
    expect(groups["not-updated"].rows.map((row) => row.title)).toEqual([
      "stale-20d",
      "stale-8d",
    ]);
  });

  it("the reason line carries the real elapsed time", async () => {
    const { a } = await world();
    const groups = groupsOf(await panel(a.admin));
    expect(groups.overdue.rows[0].why).toBe("Due 1 Dec, 8 days overdue");
    expect(groups["in-review"].rows[0].why).toBe("In review for 4 days 14 hours");
    expect(groups["pending-approval"].rows[0].why).toBe(
      "Sent Thu 3 Dec, waiting 6 days",
    );
    expect(groups["not-updated"].rows[0].why).toBe(
      "Last updated Thu 19 Nov, 20 days ago",
    );
  });

  it("a task may be in several groups", async () => {
    const { a } = await world();
    const groups = groupsOf(await panel(a.admin));
    const of = (rule: AttentionRule) => groups[rule].rows.map((row) => row.title);
    expect(of("overdue")).toContain("multi");
    expect(of("in-review")).toContain("multi");
  });

  it("Completed and Parked tasks are in no group", async () => {
    const { a } = await world();
    const groups = groupsOf(await panel(a.admin));
    const every = ATTENTION_RULES.flatMap((rule) =>
      groups[rule].rows.map((row) => row.title),
    );
    for (const title of [
      "done-late",
      "parked-late",
      "wait-done",
      "stale-done",
      "stale-parked",
    ]) {
      expect(every, title).not.toContain(title);
    }
  });

  it("exactly 72 hours and exactly 7 days are not yet 'more than'", async () => {
    const { a } = await world();
    const groups = groupsOf(await panel(a.admin));
    const reviews = groups["in-review"].rows.map((row) => row.title);
    expect(reviews).not.toContain("rv-72h");
    expect(reviews).not.toContain("rv-71h");
    const stale = groups["not-updated"].rows.map((row) => row.title);
    expect(stale).not.toContain("stale-7d");
    expect(stale).not.toContain("stale-6d");
  });

  it("a comment does not count as an update", async () => {
    const { a } = await world();
    const stale = await db.task.findFirstOrThrow({
      where: { workspaceId: a.workspaceId, title: "stale-8d" },
    });
    await db.comment.create({
      data: {
        workspaceId: a.workspaceId,
        taskId: stale.id,
        authorId: a.neha.membershipId,
        body: "Just checking in",
      },
    });
    const groups = groupsOf(await panel(a.admin));
    expect(groups["not-updated"].rows.map((row) => row.title)).toContain(
      "stale-8d",
    );
  });
});

describe("scope", () => {
  it("a Manager sees only the groups of assigned clients", async () => {
    const { a } = await world();
    // Acme: over-1..7, multi; multi, rv-100h; wait-1..6; two stale.
    expect(counts(await panel(a.arjun))).toEqual([8, 2, 6, 2]);
    // Northstar: over-north; rv-80h.
    expect(counts(await panel(a.rahul))).toEqual([1, 1, 0, 0]);
    expect(counts(await panel(a.lone))).toEqual([0, 0, 0, 0]);
    const groups = groupsOf(await panel(a.arjun));
    const titles = ATTENTION_RULES.flatMap((rule) =>
      groups[rule].rows.map((row) => row.title),
    );
    expect(titles).not.toContain("over-north");
    expect(titles).not.toContain("rv-80h");
  });

  it("gives a Member, a Guest and a Client user nothing", async () => {
    const { a } = await world();
    for (const actor of [a.neha, a.farah, a.client]) {
      expect(await getAttention(actor, NOW, db)).toBeNull();
    }
  });
});

describe("a group's count is the total of the list View all opens", () => {
  it.each(["admin", "arjun", "rahul", "lone"] as const)(
    "%s: every group",
    async (who) => {
      const { a } = await world();
      const actor = a[who];
      const found = await panel(actor);
      const groups = groupsOf(found);
      for (const rule of ATTENTION_RULES) {
        const link = new URLSearchParams(
          serialiseTaskQuery(attentionQuery(rule)),
        );
        const shown = await getDashboardList(actor, link, NOW, db);
        expect(shown?.list.total, `${who} ${rule}`).toBe(groups[rule].count);
        // Every panel row is in that list (all of these lists fit a page).
        const listed = new Set(shown?.list.rows.map((row) => row.key));
        for (const row of groups[rule].rows) {
          expect(listed.has(row.key), `${who} ${rule} ${row.key}`).toBe(true);
        }
      }
    },
  );
});

describe("empty and all clear", () => {
  it("tells no tasks yet from nothing needs attention", async () => {
    const seeded = await seedTwoWorkspaces(db);
    const w = await build(seeded.a);
    const empty = await panel(w.admin);
    expect(counts(empty)).toEqual([0, 0, 0, 0]);
    expect(empty.tasks).toBe(0);
    await task(w, { title: "fine" });
    const clear = await panel(w.admin);
    expect(counts(clear)).toEqual([0, 0, 0, 0]);
    expect(clear.tasks).toBe(1);
    // A Manager with no client has no tasks to show.
    const lone = await panel(w.lone);
    expect(lone.tasks).toBe(0);
  });

  it("does not count the whole workspace unless it has to", async () => {
    const { a } = await world();
    expect((await panel(a.admin)).tasks).toBeNull();
  });
});

describe("one group failing", () => {
  it("leaves the others, and says which could not be read", async () => {
    const { a } = await world();
    // A request time the database holds but the client library cannot read:
    // only the pending approval group reads it.
    await db.$executeRaw`UPDATE approvals SET requested_at = 'infinity' WHERE workspace_id = ${a.workspaceId}`;
    const found = await panel(a.admin).catch(() => null);
    expect(found).not.toBeNull();
    const byRule = Object.fromEntries(
      found!.groups.map((result) => [result.rule, result.ok]),
    );
    expect(byRule).toEqual({
      overdue: true,
      "in-review": true,
      "pending-approval": false,
      "not-updated": true,
    });
    // A failed group has no count at all, so no zero can be drawn for it.
    const failed = found!.groups.find((result) => !result.ok)!;
    expect("group" in failed).toBe(false);
    expect(found!.tasks).toBeNull();
  });
});
