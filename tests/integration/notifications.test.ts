// E07 S124: the notification pipeline and the recurring tick, against a real
// database. Stored inside the caller's transaction, once per recipient and
// event, never for the actor, a Client, a deactivated person or someone who
// cannot see the task; the tick schedules the day's work once however often or
// however many runners run it; nothing crosses a workspace.
import { randomUUID, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  assignKey,
  digestJobKey,
  escalationJobKey,
  mentionKey,
  NOTIFY_DIGEST_JOB,
  NOTIFY_ESCALATION_JOB,
  NOTIFY_TICK_JOB,
  tickKey,
} from "../../src/lib/notification";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { runDueJobs } from "../../src/server/jobs";
import { jobHandlers } from "../../src/server/jobs/handlers";
import { seedNotifyTicks } from "../../src/server/jobs/notify-tick";
import { notify, resolveEscalationTargets } from "../../src/server/notify";
import type { WorkActor } from "../../src/server/work/actor";
import { createTask } from "../../src/server/work/tasks";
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

const hex = () => randomBytes(8).toString("hex");

async function person(
  workspaceId: string,
  role: WorkActor["role"],
  options: { clientId?: string; deactivated?: boolean } = {},
): Promise<WorkActor> {
  const user = await db.user.create({
    data: { email: `${hex()}@example.test`, name: `The ${role} ${hex()}` },
  });
  const { id } = await db.membership.create({
    data: {
      workspaceId,
      userId: user.id,
      role,
      clientId: options.clientId ?? null,
      deactivatedAt: options.deactivated ? new Date("2026-12-01T00:00:00Z") : null,
    },
  });
  return { workspaceId, membershipId: id, role, clientId: options.clientId ?? null };
}

interface Site {
  workspaceId: string;
  admin: WorkActor;
  /** Assigned to the client. */
  manager: WorkActor;
  /** Owns the task. */
  owner: WorkActor;
  watcher: WorkActor;
  /** A Member with no tie to the task. */
  outsider: WorkActor;
  deactivatedWatcher: WorkActor;
  clientUser: WorkActor;
  clientId: string;
  taskId: string;
  key: string;
}

async function site(label: string): Promise<Site> {
  const workspace = await db.workspace.create({ data: { name: `${label} ${hex()}` } });
  const workspaceId = workspace.id;
  const admin = await person(workspaceId, "ADMIN");
  const { id: clientId } = await db.clientCompany.create({
    data: { workspaceId, name: `Client ${hex()}` },
  });
  const manager = await person(workspaceId, "MANAGER");
  await db.clientManager.create({
    data: { workspaceId, clientId, membershipId: manager.membershipId },
  });
  const owner = await person(workspaceId, "MEMBER");
  const watcher = await person(workspaceId, "MEMBER");
  const outsider = await person(workspaceId, "MEMBER");
  const deactivatedWatcher = await person(workspaceId, "MEMBER", { deactivated: true });
  const clientUser = await person(workspaceId, "CLIENT", { clientId });
  const made = await createTask(
    admin,
    {
      title: `Task ${hex()}`,
      description: "",
      clientId,
      projectId: "",
      ownerId: owner.membershipId,
      statusId: "",
      priority: "MEDIUM",
      startDate: "",
      dueDate: "",
    },
    db,
  );
  if (made.status !== "ok") throw new Error(JSON.stringify(made));
  // Creating the task told its owner (S58); these tests start from an empty inbox.
  await db.notification.deleteMany({ where: { workspaceId } });
  const task = (await forWorkspace(admin, db).tasks.findByNumber(Number(made.key.slice(2))))!;
  for (const who of [watcher, deactivatedWatcher]) {
    await db.taskWatcher.create({
      data: { workspaceId, taskId: task.id, membershipId: who.membershipId },
    });
  }
  return {
    workspaceId,
    admin,
    manager,
    owner,
    watcher,
    outsider,
    deactivatedWatcher,
    clientUser,
    clientId,
    taskId: task.id,
    key: made.key,
  };
}

const NOW = new Date("2026-12-12T05:00:00Z");

/** One mention-style event naming everyone; the key is the comment's. */
const mention = (s: Site, commentId: string, actorId: string | null, ids: string[]) => ({
  event: "MENTIONED" as const,
  taskId: s.taskId,
  actorId,
  recipientIds: ids,
  keyFor: (id: string) => mentionKey(commentId, id),
  now: NOW,
});

const everyone = (s: Site) =>
  [s.admin, s.manager, s.owner, s.watcher, s.outsider, s.deactivatedWatcher, s.clientUser].map(
    (p) => p.membershipId,
  );

const rowsFor = (s: Site, commentId: string) =>
  db.notification.findMany({
    where: { workspaceId: s.workspaceId, dedupeKey: { startsWith: `mention:${commentId}:` } },
  });
/** Row recipients in a fixed order that does not depend on the database's collation. */
const recipientsOf = async (s: Site, commentId: string) =>
  (await rowsFor(s, commentId)).map((r) => r.recipientId).sort();

describe("who is told", () => {
  it("stores one row each for the people who may know, and none for the rest", async () => {
    const s = await site("who");
    const comment = randomUUID();
    const result = await forWorkspace(s.admin, db).transaction((tx) =>
      notify(tx, mention(s, comment, s.admin.membershipId, everyone(s))),
    );
    const told = [s.manager, s.owner, s.watcher].map((p) => p.membershipId).sort();
    expect(result.stored).toBe(3);
    expect(await recipientsOf(s, comment)).toEqual(told);
    expect(Object.fromEntries(result.skipped.map((x) => [x.id, x.reason]))).toEqual({
      [s.admin.membershipId]: "own-action",
      [s.outsider.membershipId]: "cannot-see-task",
      [s.deactivatedWatcher.membershipId]: "deactivated",
      [s.clientUser.membershipId]: "client",
    });
    const [row] = await rowsFor(s, comment);
    expect(row).toMatchObject({
      workspaceId: s.workspaceId,
      event: "MENTIONED",
      taskId: s.taskId,
      actorId: s.admin.membershipId,
      readAt: null,
      createdAt: NOW,
    });
  });

  it("does not tell the person who acted, even when they own the task", async () => {
    const s = await site("own");
    const comment = randomUUID();
    const result = await forWorkspace(s.owner, db).transaction((tx) =>
      notify(tx, mention(s, comment, s.owner.membershipId, [s.owner.membershipId])),
    );
    expect(result).toMatchObject({ stored: 0, recipients: [] });
    expect(await rowsFor(s, comment)).toEqual([]);
  });

  it("tells the owner of a scheduled event that has no actor", async () => {
    const s = await site("sched");
    const result = await forWorkspace(s.admin, db).transaction((tx) =>
      notify(tx, {
        event: "OVERDUE_OWNER",
        taskId: s.taskId,
        actorId: null,
        recipientIds: [s.owner.membershipId],
        keyFor: () => `escalate:owner:${s.taskId}:2026-12-10`,
        now: NOW,
      }),
    );
    expect(result.stored).toBe(1);
    expect(
      await db.notification.findFirstOrThrow({
        where: { workspaceId: s.workspaceId, recipientId: s.owner.membershipId },
      }),
    ).toMatchObject({ event: "OVERDUE_OWNER", actorId: null });
  });

  it("checks visibility as the task now is: a watcher removed in the same transaction is skipped", async () => {
    const s = await site("seen");
    const comment = randomUUID();
    const result = await forWorkspace(s.admin, db).transaction(async (tx) => {
      await tx.watchers.remove(s.taskId, s.watcher.membershipId);
      return notify(tx, mention(s, comment, s.admin.membershipId, [s.watcher.membershipId]));
    });
    expect(result.stored).toBe(0);
    expect(result.skipped).toEqual([{ id: s.watcher.membershipId, reason: "cannot-see-task" }]);
  });

  it("ignores an unknown task, an empty list and a person who is not in the workspace", async () => {
    const s = await site("none");
    const other = await site("other");
    const data = forWorkspace(s.admin, db);
    await data.transaction(async (tx) => {
      expect(
        (await notify(tx, { ...mention(s, randomUUID(), null, [s.owner.membershipId]), taskId: randomUUID() })).stored,
      ).toBe(0);
      expect((await notify(tx, mention(s, randomUUID(), null, []))).stored).toBe(0);
      // Another workspace's person and another workspace's task.
      const foreignPerson = await notify(tx, mention(s, randomUUID(), null, [other.owner.membershipId]));
      expect(foreignPerson).toEqual({ stored: 0, recipients: [], skipped: [] });
      expect(
        (await notify(tx, { ...mention(s, randomUUID(), null, [s.owner.membershipId]), taskId: other.taskId })).stored,
      ).toBe(0);
    });
    expect(await db.notification.count({ where: { workspaceId: other.workspaceId } })).toBe(0);
  });
});

describe("once only", () => {
  it("stores the same event twice as one row", async () => {
    const s = await site("dup");
    const comment = randomUUID();
    const send = () =>
      forWorkspace(s.admin, db).transaction((tx) =>
        notify(tx, mention(s, comment, s.admin.membershipId, [s.owner.membershipId, s.manager.membershipId])),
      );
    expect((await send()).stored).toBe(2);
    const again = await send();
    expect(again.stored).toBe(0);
    // Told already: still named as recipients, so a caller can tell them apart from the skipped.
    expect(again.recipients).toHaveLength(2);
    expect(await rowsFor(s, comment)).toHaveLength(2);
  });

  it("stores one row when many transactions race on the same event", async () => {
    const s = await site("race");
    const comment = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        forWorkspace(s.admin, db).transaction((tx) =>
          notify(tx, mention(s, comment, s.admin.membershipId, [s.owner.membershipId, s.watcher.membershipId])),
        ),
      ),
    );
    expect(results.reduce((sum, r) => sum + r.stored, 0)).toBe(2);
    expect(await rowsFor(s, comment)).toHaveLength(2);
  });

  it("is a different event for a different source or version", async () => {
    const s = await site("keys");
    const send = (version: number) =>
      forWorkspace(s.admin, db).transaction((tx) =>
        notify(tx, {
          event: "ASSIGNED",
          taskId: s.taskId,
          actorId: s.admin.membershipId,
          recipientIds: [s.owner.membershipId],
          keyFor: (id) => assignKey(s.taskId, id, version),
          now: NOW,
        }),
      );
    expect((await send(1)).stored).toBe(1);
    expect((await send(1)).stored).toBe(0);
    expect((await send(2)).stored).toBe(1);
  });

  it("keeps the same key for two people apart", async () => {
    const s = await site("shared-key");
    const result = await forWorkspace(s.admin, db).transaction((tx) =>
      notify(tx, {
        event: "APPROVAL_DECIDED",
        taskId: s.taskId,
        actorId: null,
        recipientIds: [s.owner.membershipId, s.manager.membershipId],
        keyFor: () => "decision:one-approval",
        now: NOW,
      }),
    );
    expect(result.stored).toBe(2);
  });

  it("stores nothing when the action rolls back", async () => {
    const s = await site("rollback");
    const comment = randomUUID();
    await expect(
      forWorkspace(s.admin, db).transaction(async (tx) => {
        const result = await notify(
          tx,
          mention(s, comment, s.admin.membershipId, [s.owner.membershipId, s.manager.membershipId]),
        );
        expect(result.stored).toBe(2);
        throw new Error("the action failed after notifying");
      }),
    ).rejects.toThrow("the action failed after notifying");
    expect(await rowsFor(s, comment)).toEqual([]);
    // And the same event can be stored afterwards: nothing was left behind.
    const again = await forWorkspace(s.admin, db).transaction((tx) =>
      notify(tx, mention(s, comment, s.admin.membershipId, [s.owner.membershipId])),
    );
    expect(again.stored).toBe(1);
  });
});

describe("two workspaces", () => {
  it("keep their notifications apart, even under the same key", async () => {
    const a = await site("iso-a");
    const b = await site("iso-b");
    const comment = randomUUID();
    await forWorkspace(a.admin, db).transaction((tx) =>
      notify(tx, mention(a, comment, a.admin.membershipId, [a.owner.membershipId])),
    );
    await forWorkspace(b.admin, db).transaction((tx) =>
      notify(tx, mention(b, comment, b.admin.membershipId, [b.owner.membershipId])),
    );
    const inA = await rowsFor(a, comment);
    const inB = await rowsFor(b, comment);
    expect(inA.map((r) => r.recipientId)).toEqual([a.owner.membershipId]);
    expect(inB.map((r) => r.recipientId)).toEqual([b.owner.membershipId]);
    expect(inA[0].taskId).toBe(a.taskId);
    expect(inB[0].taskId).toBe(b.taskId);
  });

  it("cannot be written across: the database checks that the person and the task are in the workspace", async () => {
    const a = await site("cross-a");
    const b = await site("cross-b");
    await expect(
      db.notification.create({
        data: {
          workspaceId: a.workspaceId,
          recipientId: b.owner.membershipId,
          event: "ASSIGNED",
          taskId: a.taskId,
          dedupeKey: `cross:${hex()}`,
        },
      }),
    ).rejects.toThrow();
    await expect(
      db.notification.create({
        data: {
          workspaceId: a.workspaceId,
          recipientId: a.owner.membershipId,
          event: "ASSIGNED",
          taskId: b.taskId,
          dedupeKey: `cross:${hex()}`,
        },
      }),
    ).rejects.toThrow();
  });
});

describe("the client's Manager, else the Admin", () => {
  it("returns the assigned Manager, then the Admin once there is none, and for a task with no client", async () => {
    const s = await site("target");
    const data = forWorkspace(s.admin, db);
    const withManager = await resolveEscalationTargets(data, s.clientId);
    expect(withManager.toAdmin).toBe(false);
    expect(withManager.targets.map((t) => t.id)).toEqual([s.manager.membershipId]);

    await db.membership.update({
      where: { id: s.manager.membershipId },
      data: { deactivatedAt: new Date("2026-12-02T00:00:00Z") },
    });
    const lapsed = await resolveEscalationTargets(data, s.clientId);
    expect(lapsed.toAdmin).toBe(true);
    expect(lapsed.targets.map((t) => t.id)).toEqual([s.admin.membershipId]);

    const none = await resolveEscalationTargets(data, null);
    expect(none.toAdmin).toBe(true);
    expect(none.targets.map((t) => t.id)).toEqual([s.admin.membershipId]);
  });
});

// ---- The tick ----

const handlers = jobHandlers({});
const jobsOf = (workspaceId: string, kind: string) =>
  db.scheduledJob.findMany({ where: { workspaceId, kind }, orderBy: { dedupeKey: "asc" } });
// Every site in this file has a tick and its digests, so one call must not stop at the default limit.
const run = (now: Date) => runDueJobs({ now, handlers, db, limit: 5000 });

describe("the tick", () => {
  it("seeds one tick per workspace and minute, however often it is called", async () => {
    const s = await site("seed");
    const at = new Date("2030-03-01T01:00:20Z");
    expect(await seedNotifyTicks(at, db)).toBeGreaterThanOrEqual(1);
    await seedNotifyTicks(at, db);
    await seedNotifyTicks(new Date("2030-03-01T01:00:50Z"), db);
    const ticks = await jobsOf(s.workspaceId, NOTIFY_TICK_JOB);
    expect(ticks.map((t) => t.dedupeKey)).toEqual([tickKey(s.workspaceId, at)]);
    expect(ticks[0]).toMatchObject({ workspaceId: s.workspaceId, status: "PENDING" });
  });

  it("re-enqueues itself for the next minute and schedules the day's work from 08:00, once", async () => {
    const s = await site("daily");
    // 08:30 Asia/Kolkata on a Saturday.
    const at = new Date("2026-12-12T03:00:10Z");
    await seedNotifyTicks(at, db);
    await run(at);

    const ticks = await jobsOf(s.workspaceId, NOTIFY_TICK_JOB);
    expect(ticks.map((t) => [t.dedupeKey, t.status])).toEqual([
      [tickKey(s.workspaceId, at), "DONE"],
      [tickKey(s.workspaceId, new Date("2026-12-12T03:01:00Z")), "PENDING"],
    ]);

    // Staff only, deactivated people left out, one each.
    const day = new Date("2026-12-12T00:00:00Z");
    const digests = await jobsOf(s.workspaceId, NOTIFY_DIGEST_JOB);
    expect(digests.map((d) => d.dedupeKey).sort()).toEqual(
      [s.admin, s.manager, s.owner, s.watcher, s.outsider]
        .map((p) => digestJobKey(s.workspaceId, p.membershipId, day))
        .sort(),
    );
    expect(digests.every((d) => d.status === "DONE")).toBe(true);
    const escalation = await jobsOf(s.workspaceId, NOTIFY_ESCALATION_JOB);
    expect(escalation.map((j) => j.dedupeKey)).toEqual([escalationJobKey(s.workspaceId, day)]);

    // The same moment again, and the next minute: the tick advances, the work is not repeated.
    expect((await run(at)).claimed).toBe(0);
    await run(new Date("2026-12-12T03:01:05Z"));
    expect((await jobsOf(s.workspaceId, NOTIFY_DIGEST_JOB)).length).toBe(digests.length);
    expect((await jobsOf(s.workspaceId, NOTIFY_ESCALATION_JOB)).length).toBe(1);
    expect((await jobsOf(s.workspaceId, NOTIFY_TICK_JOB)).length).toBe(3);
  });

  it("schedules no digest or escalation before 08:00 local, and the next day's from then", async () => {
    const s = await site("early");
    const early = new Date("2026-12-14T02:29:30Z");
    await seedNotifyTicks(early, db);
    await run(early);
    expect(await jobsOf(s.workspaceId, NOTIFY_DIGEST_JOB)).toEqual([]);
    expect(await jobsOf(s.workspaceId, NOTIFY_ESCALATION_JOB)).toEqual([]);

    await run(new Date("2026-12-14T02:30:05Z"));
    const day = new Date("2026-12-14T00:00:00Z");
    expect((await jobsOf(s.workspaceId, NOTIFY_ESCALATION_JOB)).map((j) => j.dedupeKey)).toEqual([
      escalationJobKey(s.workspaceId, day),
    ]);
    expect((await jobsOf(s.workspaceId, NOTIFY_DIGEST_JOB)).length).toBe(5);
  });

  it("creates nothing extra when two runners run the same minute", async () => {
    const s = await site("two-runners");
    const at = new Date("2026-12-15T04:00:10Z");
    await seedNotifyTicks(at, db);
    const [one, two] = await Promise.all([run(at), run(at)]);
    // A job is claimed by one runner only; the whole database has other workspaces' ticks too.
    expect(one.errors).toEqual([]);
    expect(two.errors).toEqual([]);
    const ticks = await jobsOf(s.workspaceId, NOTIFY_TICK_JOB);
    expect(ticks.map((t) => t.attempts)).toEqual([1, 0]);
    expect(await jobsOf(s.workspaceId, NOTIFY_ESCALATION_JOB)).toHaveLength(1);
    expect(await jobsOf(s.workspaceId, NOTIFY_DIGEST_JOB)).toHaveLength(5);
  });

  it("creates nothing extra when two ticks of the same workspace overlap", async () => {
    const s = await site("overlap");
    const first = new Date("2026-12-16T04:00:10Z");
    const second = new Date("2026-12-16T04:01:10Z");
    await seedNotifyTicks(first, db);
    await seedNotifyTicks(second, db);
    await Promise.all([run(second), run(second)]);
    expect(await jobsOf(s.workspaceId, NOTIFY_ESCALATION_JOB)).toHaveLength(1);
    expect(await jobsOf(s.workspaceId, NOTIFY_DIGEST_JOB)).toHaveLength(5);
    const keys = (await jobsOf(s.workspaceId, NOTIFY_TICK_JOB)).map((t) => t.dedupeKey);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("schedules each workspace's work under its own workspace only", async () => {
    const a = await site("tick-a");
    const b = await site("tick-b");
    const at = new Date("2026-12-17T04:00:10Z");
    await seedNotifyTicks(at, db);
    await run(at);
    for (const [mine, theirs] of [[a, b], [b, a]] as const) {
      const digests = await jobsOf(mine.workspaceId, NOTIFY_DIGEST_JOB);
      const ids = new Set(digests.map((d) => (d.payload as { membershipId: string }).membershipId));
      expect(ids.has(mine.owner.membershipId)).toBe(true);
      expect(ids.has(theirs.owner.membershipId)).toBe(false);
      expect(digests.every((d) => d.dedupeKey.includes(`:${mine.workspaceId}:`))).toBe(true);
    }
  });

  it("starts a broken chain again, and keeps a day of finished ticks", async () => {
    const s = await site("heal");
    const at = new Date("2026-12-18T04:00:10Z");
    const old = new Date("2026-12-10T04:00:00Z");
    // A finished tick from a week ago, and a chain that ran out of attempts.
    await db.scheduledJob.create({
      data: {
        kind: NOTIFY_TICK_JOB,
        dedupeKey: tickKey(s.workspaceId, old),
        runAt: old,
        status: "DONE",
        workspaceId: s.workspaceId,
      },
    });
    await db.scheduledJob.create({
      data: {
        kind: NOTIFY_TICK_JOB,
        dedupeKey: tickKey(s.workspaceId, new Date("2026-12-18T03:59:00Z")),
        runAt: new Date("2026-12-18T03:59:00Z"),
        status: "FAILED",
        attempts: 5,
        workspaceId: s.workspaceId,
      },
    });
    await seedNotifyTicks(at, db);
    await run(at);
    const ticks = await jobsOf(s.workspaceId, NOTIFY_TICK_JOB);
    expect(ticks.map((t) => [t.dedupeKey, t.status])).toEqual([
      [tickKey(s.workspaceId, new Date("2026-12-18T03:59:00Z")), "FAILED"],
      [tickKey(s.workspaceId, at), "DONE"],
      [tickKey(s.workspaceId, new Date("2026-12-18T04:01:00Z")), "PENDING"],
    ]);
  });
});
