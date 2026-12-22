// S117: the portal Activity log is paged in the query. Over a mixed history with
// many events at the same moment, every page of the query equals the page cut
// from the whole feed as S39 built it (tests/support/portal-feed-full.ts), for
// several page sizes, for any cursor, and when the log changes between pages.
// And what a page reads does not grow with the history behind it.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { Prisma } from "../../src/generated/prisma/client";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import {
  ACTIVITY_KINDS,
  ACTIVITY_PAGE,
  parseCursor,
  type PortalActivityEvent,
} from "../../src/lib/portal-activity";
import { getPortalActivity } from "../../src/server/portal/read";
import type { WorkActor } from "../../src/server/work/actor";
import { workspaceStatuses } from "../../src/server/work/statuses";
import { seedTwoWorkspaces } from "../support/isolation";
import { fullFeedPage, readFullFeed } from "../support/portal-feed-full";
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

const NOW = new Date("2026-12-09T08:00:00Z");
const START = Date.UTC(2026, 10, 2, 4);
const MINUTE = 60_000;

/** The same numbers on every run (mulberry32), so that a failure repeats. */
function dice(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const upTo = (n: number) => Math.floor(next() * n);
  return { upTo, chance: (p: number) => next() < p, pick: <T>(of: readonly T[]) => of[upTo(of.length)] };
}

interface World {
  workspaceId: string;
  staff: string[];
  statusId: string;
  /** Company name to its client users. */
  viewers: Record<string, WorkActor[]>;
}

async function world(seeded: { workspaceId: string; membershipId: string }, companies: string[]): Promise<World> {
  const { workspaceId } = seeded;
  const data = forWorkspace(seeded, db);
  const statuses = await workspaceStatuses(data);
  const member = async (name: string | null, role: WorkActor["role"], clientId: string | null = null) => {
    const user = await db.user.create({ data: { email: `${randomUUID()}@example.test`, name } });
    return (await db.membership.create({ data: { workspaceId, userId: user.id, role, clientId } })).id;
  };
  const viewers: World["viewers"] = {};
  for (const company of companies) {
    const { id } = await data.clients.create(company);
    viewers[company] = [];
    for (const name of ["Anita Rao", " Rohan Kulkarni ", null]) {
      viewers[company].push({ workspaceId, membershipId: await member(name, "CLIENT", id), role: "CLIENT", clientId: id });
    }
  }
  return {
    workspaceId,
    staff: [await member("Neha Iyer", "MEMBER"), await member("  ", "MEMBER"), await member(null, "MANAGER")],
    statusId: statuses.find((s) => s.name === "In progress")!.id,
    viewers,
  };
}

// Statuses as the log may hold them: current ones, in another case, and one that
// the workspace no longer has.
const NAMES = [
  "Not started", "In progress", "IN PROGRESS", "Under review", "under review",
  "Waiting for client", "Changes requested", "Completed", "Gone status",
];

let lastNumber = 0;

/**
 * `tasks` tasks of a company with a history on `instants` different minutes, so
 * that most moments hold several events. The visibility log is random: repeats,
 * losing track, being made Internal and Shared at once, or saying nothing.
 */
async function history(w: World, company: string, tasks: number, instants: number, seed: number) {
  const { upTo, chance, pick } = dice(seed);
  const { workspaceId, staff, statusId } = w;
  const viewers = w.viewers[company];
  const clientId = viewers[0].clientId!;
  const moment = () => new Date(START + upTo(instants) * MINUTE);
  const rows = {
    tasks: [] as Prisma.TaskCreateManyInput[],
    entries: [] as Prisma.ActivityEntryCreateManyInput[],
    comments: [] as Prisma.CommentCreateManyInput[],
    versions: [] as Prisma.DeliverableCreateManyInput[],
    approvals: [] as Prisma.ApprovalCreateManyInput[],
  };
  for (let n = 0; n < tasks; n++) {
    const taskId = randomUUID();
    rows.tasks.push({
      id: taskId, workspaceId, number: ++lastNumber, title: `${company} ${n}`, ownerId: staff[0],
      assignedById: staff[0], statusId, clientId, createdAt: moment(),
      visibility: chance(0.8) ? "SHARED" : "INTERNAL",
    });
    const log = (field: string, oldValue: string | null, newValue: string | null, createdAt: Date, entityType = "task") =>
      rows.entries.push({
        workspaceId, entityType, entityId: taskId, actorId: pick(staff), source: "APP", field, oldValue, newValue, createdAt,
      });
    if (chance(0.5)) log("visibility", "INTERNAL", "SHARED", new Date(START));
    for (let i = upTo(5); i > 0; i--) {
      log("visibility", null, pick(["SHARED", "SHARED", "INTERNAL", null, "OTHER"]), moment());
    }
    for (let i = 8 + upTo(8); i > 0; i--) {
      log("status", chance(0.1) ? null : pick(NAMES), chance(0.1) ? null : pick(NAMES), moment());
    }
    for (const field of ["owner", "priority", "title", "comment"]) log(field, "Completed", "SHARED", moment());
    // The same id under another kind of thing is not this task's history.
    log("status", "Not started", "Completed", moment(), "project");
    for (let i = upTo(10); i > 0; i--) {
      rows.comments.push({
        workspaceId, taskId, authorId: chance(0.5) ? pick(staff) : pick(viewers).membershipId,
        body: "text", visibility: chance(0.7) ? "SHARED" : "INTERNAL", createdAt: moment(),
      });
    }
    let waiting = false;
    for (let version = 1 + upTo(4); version > 0; version--) {
      const deliverableId = randomUUID();
      rows.versions.push({
        id: deliverableId, workspaceId, taskId, kind: "LINK", url: "https://example.com/v", version,
        addedById: staff[0], sharedAt: chance(0.75) ? moment() : null,
      });
      for (let i = upTo(3); i > 0; i--) {
        const requestedAt = moment();
        const status = pick(["PENDING", "APPROVED", "CHANGES_REQUESTED", "SUPERSEDED"] as const);
        if (status === "PENDING" && waiting) continue;
        waiting ||= status === "PENDING";
        const decided = status === "APPROVED" || status === "CHANGES_REQUESTED";
        rows.approvals.push({
          workspaceId, taskId, deliverableId, requestedById: staff[0], requestedAt, status,
          ...(decided && { decidedById: pick(viewers).membershipId, decidedAt: moment(), decidedVia: "PORTAL", note: "Note" }),
        });
        // The status entry of the sending, around the edge of "sent together".
        log("status", "In progress", "Waiting for client", new Date(requestedAt.getTime() + pick([-2001, -2000, -7, 0, 5, 2000, 2001])));
      }
    }
  }
  await db.task.createMany({ data: rows.tasks });
  await db.activityEntry.createMany({ data: rows.entries });
  await db.comment.createMany({ data: rows.comments });
  await db.deliverable.createMany({ data: rows.versions });
  await db.approval.createMany({ data: rows.approvals });
}

/** The whole feed as it stands, to cut any page from. */
async function reference(viewer: WorkActor) {
  const source = await readFullFeed(db, viewer.workspaceId, viewer.clientId!);
  const statuses = await forWorkspace(viewer, db).statuses.list();
  return (cursor: unknown, size: number) =>
    fullFeedPage(source, statuses, viewer.membershipId, NOW, parseCursor(cursor), size);
}

/** Every page of the log, each held to the reference. */
async function walk(viewer: WorkActor, size: number) {
  const expected = await reference(viewer);
  const events: PortalActivityEvent[] = [];
  let cursor: string | null | undefined;
  do {
    const page = (await getPortalActivity(viewer, cursor, db, NOW, size))!;
    expect(page, `size ${size}, after ${cursor}`).toEqual(expected(cursor, size));
    events.push(...page.events);
    cursor = page.next;
  } while (cursor !== null);
  return { events, all: expected(null, 1e9).events };
}

describe("a page of the log is the page the whole feed gave", () => {
  let a: World;
  let b: World;
  beforeAll(async () => {
    const seeded = await seedTwoWorkspaces(db);
    a = await world(seeded.a, ["Acme", "Northstar", "Quiet"]);
    b = await world(seeded.b, ["Acme"]);
    await history(a, "Acme", 40, 45, 117);
    await history(a, "Northstar", 6, 5, 39);
    await history(b, "Acme", 8, 10, 7);
  });

  it("has a history worth paging: every kind, many ties, and much that is not told", async () => {
    const viewer = a.viewers.Acme[0];
    const source = await readFullFeed(db, viewer.workspaceId, viewer.clientId!);
    const { events } = (await reference(viewer))(null, 1e9);
    const count = (kind: string) => events.filter((event) => event.kind === kind).length;
    for (const kind of ACTIVITY_KINDS) expect(count(kind), kind).toBeGreaterThan(10);
    expect(events.length).toBeGreaterThan(300);
    // Some of its 40 tasks are Internal.
    expect(source.tasks.length).toBeLessThan(40);
    // Status changes outside the periods or that read the same are left out.
    expect(count("status")).toBeLessThan(source.entries.filter((entry) => entry.field === "status").length / 1.5);
    expect(events.some((event) => event.status === "Awaiting your approval")).toBe(true);
    expect(events.some((event) => event.status === "Waiting for client")).toBe(true);
    expect(events.some((event) => event.status === "Gone status")).toBe(true);
    // Hundreds of events on a few dozen minutes.
    expect(new Set(events.map((event) => event.at)).size).toBeLessThan(events.length / 4);
  });

  it.each([1, 3, 7, ACTIVITY_PAGE, 1000])("at %i a page, for each company and viewer", async (size) => {
    // Each page is a round trip, so small pages walk the long log once or not at all.
    const long = a.viewers.Acme.slice(0, size === 1 ? 0 : size < ACTIVITY_PAGE ? 1 : 3);
    const viewers = [a.viewers.Northstar[0], b.viewers.Acme[2], ...long];
    for (const viewer of viewers) {
      const { events, all } = await walk(viewer, size);
      expect(events).toEqual(all);
      expect(new Set(events.map((event) => event.id)).size).toBe(events.length);
      expect(events.length).toBeGreaterThan(20);
    }
    // A company with nothing shared.
    expect((await walk(a.viewers.Quiet[0], size)).events).toEqual([]);
  });

  it("from any position, whether or not an event is there", async () => {
    const viewer = a.viewers.Acme[1];
    const expected = await reference(viewer);
    const { upTo, pick } = dice(3);
    const ids = expected(null, 1e9).events.map((event) => event.id.replace(/^[a-z]+-/, ""));
    const moments = [0, 1, 999_999_999_999_999, ...Array.from({ length: 40 }, () => START + upTo(46) * MINUTE + pick([-1, 0, 0, 0, 1]))];
    for (const ms of moments) {
      const cursor = `${ms}:${1 + upTo(5)}:${pick([pick(ids), randomUUID()])}`;
      expect(await getPortalActivity(viewer, cursor, db, NOW, 20), cursor).toEqual(expected(cursor, 20));
    }
  });

  it("when events come and go between two pages: none twice, none skipped", async () => {
    const viewer = a.viewers.Acme[0];
    const size = 25;
    let cursor: string | null | undefined;
    const seen: string[] = [];
    let before = (await reference(viewer))(null, 1e9).events.map((event) => event.id);
    const kept = new Set(before);
    for (let turn = 0; cursor !== null; turn++) {
      const page = (await getPortalActivity(viewer, cursor, db, NOW, size))!;
      expect(page).toEqual((await reference(viewer))(cursor, size));
      seen.push(...page.events.map((event) => event.id));
      cursor = page.next;
      if (cursor === null || turn > 5) continue;
      const { ms } = parseCursor(cursor)!;
      const tasks = await db.task.findMany({
        where: { workspaceId: a.workspaceId, clientId: viewer.clientId!, visibility: "SHARED" },
        select: { id: true },
        orderBy: { number: "asc" },
      });
      // Newer, at the very moment of the cursor, and older.
      for (const createdAt of [new Date(NOW), new Date(ms), new Date(ms - MINUTE)]) {
        const to = { workspaceId: a.workspaceId, taskId: tasks[0].id };
        await db.comment.create({ data: { ...to, authorId: a.staff[0], body: "new", visibility: "SHARED", createdAt } });
        await db.activityEntry.create({
          data: {
            workspaceId: a.workspaceId, entityType: "task", entityId: tasks[1].id, actorId: a.staff[0],
            source: "APP", field: "status", oldValue: "Gone status", newValue: "Completed", createdAt,
          },
        });
      }
      // One task is no longer Shared, and one comment and one version are gone.
      await db.task.update({ where: { id: tasks.at(-1)!.id }, data: { visibility: "INTERNAL" } });
      const comment = await db.comment.findFirstOrThrow({ where: { taskId: { in: tasks.slice(2, -1).map((t) => t.id) }, visibility: "SHARED" } });
      await db.comment.delete({ where: { id: comment.id } });
      const version = await db.deliverable.findFirstOrThrow({ where: { taskId: { in: tasks.slice(2, -1).map((t) => t.id) }, sharedAt: { not: null } } });
      await db.deliverable.update({ where: { id: version.id }, data: { sharedAt: null } });
      before = (await reference(viewer))(null, 1e9).events.map((event) => event.id);
      for (const id of kept) if (!before.includes(id)) kept.delete(id);
    }
    expect(new Set(seen).size).toBe(seen.length);
    // What was there from the first page to the last was shown.
    expect(kept.size).toBeGreaterThan(200);
    for (const id of kept) expect(seen, id).toContain(id);
  });
});

describe("what a page reads", () => {
  it("is a page and one row more, in the same two queries, whatever the history", async () => {
    const seeded = await seedTwoWorkspaces(db);
    const w = await world(seeded.a, ["Short", "Long"]);
    await history(w, "Short", 10, 200, 5);
    await history(w, "Long", 120, 200, 5);

    const reads: { operation: string; rows: number }[] = [];
    const counted = db.$extends({
      query: {
        async $allOperations({ operation, args, query }) {
          const result: unknown = await query(args);
          reads.push({ operation, rows: Array.isArray(result) ? result.length : 1 });
          return result;
        },
      },
    }) as unknown as typeof db;

    const statuses = (await forWorkspace(w, db).statuses.list()).length;
    const events: Record<string, number> = {};
    for (const company of ["Short", "Long"]) {
      const viewer = w.viewers[company][0];
      const expected = await reference(viewer);
      const all = expected(null, 1e9).events;
      events[company] = all.length;
      const middle = expected(null, Math.floor(all.length / 3)).next;
      for (const cursor of [undefined, middle]) {
        reads.length = 0;
        const page = (await getPortalActivity(viewer, cursor, counted, NOW))!;
        expect(page.events).toHaveLength(ACTIVITY_PAGE);
        expect(reads, company).toEqual([
          { operation: "findMany", rows: statuses },
          { operation: "$queryRaw", rows: ACTIVITY_PAGE + 1 },
        ]);
      }
    }
    expect(events.Short).toBeGreaterThan(80);
    expect(events.Long).toBeGreaterThan(events.Short * 8);
  });
});
