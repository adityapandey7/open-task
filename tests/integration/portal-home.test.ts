// S38: the portal Home counts only the viewer's own company's Shared work.
// Two workspaces, each with clients X and Y, Internal and Shared tasks.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { PORTAL_REGISTRY } from "../../src/server/portal/registry";
import { getPortalHome } from "../../src/server/portal/read";
import type { WorkActor } from "../../src/server/work/actor";
import * as tasks from "../../src/server/work/tasks";
import {
  createMigratedDatabase,
  databaseUrl,
  dropDatabase,
  randomDatabaseName,
} from "../support/test-database";

const configured = inject("configuredDatabaseUrl");
const url = databaseUrl(configured, randomDatabaseName("test"));
const db = createDbClient(url);
beforeAll(async () => {
  await createMigratedDatabase(url, configured);
});
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
});

const NOW = new Date("2026-12-09T08:00:00Z");
const at = (iso: string) => new Date(iso);

async function member(
  workspaceId: string,
  role: WorkActor["role"],
  clientId: string | null,
): Promise<WorkActor> {
  const user = await db.user.create({
    data: { email: `${randomUUID()}@example.test`, name: `The ${role}` },
  });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId },
  });
  return { workspaceId, membershipId: id, role, clientId };
}

interface Site {
  workspaceId: string;
  admin: WorkActor;
  x: { id: string; user: WorkActor };
  y: { id: string; user: WorkActor };
  status: (name: string) => string;
}

interface Seed {
  title?: string;
  shared?: boolean;
  status?: string;
  /** When the task was last given its status, per the activity log. */
  statusAt?: string;
  /** When it was (last) made Shared, per the activity log. */
  sharedAt?: string;
  /** A request waits for the client's decision. */
  pending?: boolean;
}

async function site(label: string): Promise<Site> {
  const { id: workspaceId } = await db.workspace.create({
    data: { name: `Workspace ${label}` },
  });
  const admin = await member(workspaceId, "ADMIN", null);
  const data = forWorkspace(admin, db);
  const [x, y] = await Promise.all([
    data.clients.create(`Client X ${label}`),
    data.clients.create(`Client Y ${label}`),
  ]);
  // The first task makes the workspace's default statuses.
  const probe = await tasks.createTask(
    admin,
    {
      title: "First",
      description: "",
      clientId: x.id,
      projectId: "",
      ownerId: admin.membershipId,
      statusId: "",
      priority: "MEDIUM",
      startDate: "",
      dueDate: "",
    },
    db,
  );
  if (probe.status !== "ok") throw new Error(JSON.stringify(probe));
  const statuses = await db.taskStatus.findMany({ where: { workspaceId } });
  return {
    workspaceId,
    admin,
    x: { id: x.id, user: await member(workspaceId, "CLIENT", x.id) },
    y: { id: y.id, user: await member(workspaceId, "CLIENT", y.id) },
    status: (name) => statuses.find((s) => s.name === name)!.id,
  };
}

let counter = 0;
async function seed(s: Site, clientId: string, seed: Seed = {}) {
  const number = (
    await db.workspace.update({
      where: { id: s.workspaceId },
      data: { lastTaskNumber: { increment: 1 } },
    })
  ).lastTaskNumber;
  counter += 1;
  const task = await db.task.create({
    data: {
      workspaceId: s.workspaceId,
      number,
      title: seed.title ?? `Seeded ${counter}`,
      clientId,
      ownerId: s.admin.membershipId,
      assignedById: s.admin.membershipId,
      statusId: s.status(seed.status ?? "In progress"),
      visibility: seed.shared === false ? "INTERNAL" : "SHARED",
      createdAt: at("2026-01-05T10:00:00Z"),
    },
  });
  const log = (field: string, newValue: string, when: string) =>
    db.activityEntry.create({
      data: {
        workspaceId: s.workspaceId,
        entityType: "task",
        entityId: task.id,
        actorId: s.admin.membershipId,
        source: "APP",
        field,
        oldValue: null,
        newValue,
        createdAt: at(when),
      },
    });
  if (seed.statusAt) await log("status", seed.status ?? "In progress", seed.statusAt);
  if (seed.sharedAt) await log("visibility", "SHARED", seed.sharedAt);
  if (seed.pending) {
    const deliverable = await db.deliverable.create({
      data: {
        workspaceId: s.workspaceId,
        taskId: task.id,
        kind: "LINK",
        url: "https://example.com/proof",
        addedById: s.admin.membershipId,
        sharedAt: at("2026-12-05T10:00:00Z"),
      },
    });
    await db.approval.create({
      data: {
        workspaceId: s.workspaceId,
        taskId: task.id,
        deliverableId: deliverable.id,
        requestedById: s.admin.membershipId,
        requestedAt: at("2026-12-07T10:00:00Z"),
      },
    });
  }
  return `T-${number}`;
}

describe("the portal Home (S38)", () => {
  it("counts only the viewer's own company's Shared work, never Internal, another company's or another workspace's", async () => {
    const a = await site("A");
    const b = await site("B");
    // X's own: 2 in progress (one Not started, one Waiting), 1 awaiting,
    // 1 parked, 2 completed this month, 1 completed long ago.
    await seed(a, a.x.id, { status: "Not started" });
    await seed(a, a.x.id, { status: "Waiting for client" });
    await seed(a, a.x.id, { status: "Waiting for client", pending: true });
    await seed(a, a.x.id, { status: "Parked" });
    await seed(a, a.x.id, { status: "Completed", statusAt: "2026-12-02T10:00:00Z" });
    await seed(a, a.x.id, { status: "Completed", statusAt: "2026-12-08T10:00:00Z" });
    await seed(a, a.x.id, { status: "Completed", statusAt: "2026-06-02T10:00:00Z" });
    // Not theirs, in every way: Internal, another company, another workspace.
    await seed(a, a.x.id, { shared: false, status: "In progress" });
    await seed(a, a.x.id, { shared: false, status: "Completed", statusAt: "2026-12-03T10:00:00Z" });
    await seed(a, a.x.id, { shared: false, status: "Waiting for client", pending: true });
    await seed(a, a.y.id, { status: "In progress" });
    await seed(a, a.y.id, { status: "Completed", statusAt: "2026-12-03T10:00:00Z" });
    await seed(a, a.y.id, { status: "Waiting for client", pending: true });
    await seed(b, b.x.id, { status: "In progress" });
    await seed(b, b.x.id, { status: "Completed", statusAt: "2026-12-03T10:00:00Z" });
    await seed(b, b.x.id, { status: "Waiting for client", pending: true });

    const home = (await getPortalHome(a.x.user, db, NOW))!;
    expect(home.counts).toEqual({ inProgress: 2, awaiting: 1, completed: 2 });
    expect(home.shared).toBe(true);
    expect(home.since).toBe("1 Dec 2026");
    expect(home.requests).toHaveLength(1);
    // Seven Shared tasks of their own: all appear in the list's source.
    expect(home.recent).toHaveLength(5);
    // Y and B each see only their own.
    expect((await getPortalHome(a.y.user, db, NOW))!.counts).toEqual({
      inProgress: 1,
      awaiting: 1,
      completed: 1,
    });
    expect((await getPortalHome(b.x.user, db, NOW))!.counts).toEqual({
      inProgress: 1,
      awaiting: 1,
      completed: 1,
    });
  });

  it("dates a completion at midnight on the 1st in India, not in UTC", async () => {
    const s = await site("Month");
    // 30 Nov 18:29 UTC is 23:59 in India: November. 18:30 UTC is 1 Dec 00:00.
    await seed(s, s.x.id, { status: "Completed", statusAt: "2026-11-30T18:29:59Z" });
    await seed(s, s.x.id, { status: "Completed", statusAt: "2026-11-30T18:30:00Z" });
    // 30 Nov 20:00 UTC is 1 Dec 01:30 in India: December, though UTC says November.
    await seed(s, s.x.id, { status: "Completed", statusAt: "2026-11-30T20:00:00Z" });
    // 31 Dec 18:30 UTC is already January in India.
    await seed(s, s.x.id, { status: "Completed", statusAt: "2026-12-31T18:30:00Z" });
    expect((await getPortalHome(s.x.user, db, NOW))!.counts.completed).toBe(2);
    // The same data seen from January: the December ones fall away.
    expect(
      (await getPortalHome(s.x.user, db, at("2027-01-05T08:00:00Z")))!.counts
        .completed,
    ).toBe(1);
  });

  it("dates a completion by the latest status change, not an earlier one", async () => {
    const s = await site("Reopened");
    const key = await seed(s, s.x.id, {
      status: "Completed",
      statusAt: "2026-12-02T10:00:00Z",
    });
    const task = await db.task.findFirstOrThrow({
      where: { workspaceId: s.workspaceId, number: Number(key.slice(2)) },
    });
    // An earlier change into the same status (reopened, then completed again
    // on 2 Dec): counted once, by the later change.
    await db.activityEntry.create({
      data: {
        workspaceId: s.workspaceId,
        entityType: "task",
        entityId: task.id,
        actorId: s.admin.membershipId,
        source: "APP",
        field: "status",
        newValue: "Completed",
        createdAt: at("2026-11-20T10:00:00Z"),
      },
    });
    expect((await getPortalHome(s.x.user, db, NOW))!.counts.completed).toBe(1);
    expect(
      (await getPortalHome(s.x.user, db, at("2026-11-25T00:00:00Z")))!.counts
        .completed,
    ).toBe(0);
  });

  it("lists the most recently shared first, by the latest time it was made Shared", async () => {
    const s = await site("Recent");
    await seed(s, s.x.id, { title: "Old", sharedAt: "2026-12-01T10:00:00Z" });
    await seed(s, s.x.id, { title: "Newest", sharedAt: "2026-12-08T10:00:00Z" });
    await seed(s, s.x.id, { title: "Middle", sharedAt: "2026-12-04T10:00:00Z" });
    // Shared, unshared and shared again: the later time counts.
    await seed(s, s.x.id, { title: "Reshared", sharedAt: "2026-12-06T10:00:00Z" });
    const reshared = await db.task.findFirstOrThrow({
      where: { workspaceId: s.workspaceId, title: "Reshared" },
    });
    await db.activityEntry.create({
      data: {
        workspaceId: s.workspaceId,
        entityType: "task",
        entityId: reshared.id,
        actorId: s.admin.membershipId,
        source: "APP",
        field: "visibility",
        newValue: "SHARED",
        createdAt: at("2026-11-02T10:00:00Z"),
      },
    });
    // No log entry at all: the task's creation time (5 Jan 2026) stands in.
    await seed(s, s.x.id, { title: "Unlogged" });
    const home = (await getPortalHome(s.x.user, db, NOW))!;
    expect(home.recent.map((t) => t.title)).toEqual([
      "Newest",
      "Reshared",
      "Middle",
      "Old",
      "Unlogged",
    ]);
    expect(home.recent[0].sharedOn).toBe("Tue 8 Dec");
    expect(home.recent[4].sharedOn).toBe("Mon 5 Jan");
  });

  it("lists the waiting requests of the company only, newest sent first, at most five", async () => {
    const s = await site("Requests");
    for (let n = 0; n < 7; n++) {
      await seed(s, s.x.id, { status: "Waiting for client", pending: true });
    }
    await seed(s, s.y.id, { status: "Waiting for client", pending: true });
    const home = (await getPortalHome(s.x.user, db, NOW))!;
    expect(home.counts.awaiting).toBe(7);
    expect(home.requests).toHaveLength(5);
    expect(home.requests[0]).toMatchObject({ version: 1, sentOn: "Mon 7 Dec" });
    expect(Object.keys(home.requests[0]).sort()).toEqual([
      "dueDate",
      "key",
      "sentOn",
      "title",
      "version",
    ]);
  });

  it("shows nothing shared for a company with only Internal tasks, and null to the team", async () => {
    const s = await site("Quiet");
    await seed(s, s.y.id, { shared: false });
    await seed(s, s.x.id, { shared: false });
    expect(await getPortalHome(s.x.user, db, NOW)).toEqual({
      shared: false,
      counts: { inProgress: 0, awaiting: 0, completed: 0 },
      since: "1 Dec 2026",
      requests: [],
      recent: [],
    });
    expect(await getPortalHome(s.admin, db, NOW)).toBeNull();
    expect(await getPortalHome(await member(s.workspaceId, "MEMBER", null), db, NOW)).toBeNull();
    // A forged actor: a staff role that names a company.
    expect(await getPortalHome({ ...s.admin, clientId: s.x.id }, db, NOW)).toBeNull();
    // A client user whose company is missing or another workspace's.
    expect(await getPortalHome({ ...s.x.user, clientId: null }, db, NOW)).toBeNull();
  });

  it("answers only for the company of the actor, whatever a forged id says", async () => {
    const a = await site("Forged");
    const b = await site("ForgedB");
    await seed(a, a.y.id, { title: "Y secret" });
    await seed(b, b.x.id, { title: "B secret" });
    // A user of A naming another workspace's company gets nothing of it.
    const home = await getPortalHome({ ...a.x.user, clientId: b.x.id }, db, NOW);
    expect(JSON.stringify(home)).not.toContain("B secret");
    expect(home!.shared).toBe(false);
    // And the actor's own company never includes the other company's task.
    expect(JSON.stringify(await getPortalHome(a.x.user, db, NOW))).not.toContain(
      "Y secret",
    );
  });

  it("is registered with a probe that answers null to staff", async () => {
    const entry = PORTAL_REGISTRY.getPortalHome;
    expect(entry.ownCompanyOnly).toBe(true);
    const s = await site("Registry");
    await seed(s, s.x.id);
    const foreign = {
      taskKey: "T-1",
      commentId: randomUUID(),
      clientId: s.y.id,
      invitationId: randomUUID(),
      approvalId: randomUUID(),
      versionId: randomUUID(),
    };
    expect(await entry.probe(s.admin, foreign, db)).toBeNull();
    expect(await entry.probe(s.x.user, foreign, db)).toMatchObject({ shared: true });
  });
});
