// S27: one-tap status, send for review and the manager's decision, against a
// real database: versions, scope by role, the deliverable rule, atomic
// decisions and the status roles that are never matched by name.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { COMMENT_MAX_LENGTH } from "../../src/lib/task-activity";
import { localToday } from "../../src/lib/work-day";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import { getComments } from "../../src/server/work/comments";
import { getHistory } from "../../src/server/work/history";
import { getMyWork } from "../../src/server/work/my-work";
import { workspaceStatuses } from "../../src/server/work/statuses";
import {
  decideReview,
  getStatusPanel,
  sendForReview,
  setStatus,
} from "../../src/server/work/task-status";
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
  const rahul = await person(workspaceId, "MANAGER", "Rahul Verma");
  const neha = await person(workspaceId, "MEMBER", "Neha Iyer");
  const omar = await person(workspaceId, "MEMBER", "Omar Haddad");
  const farah = await person(workspaceId, "GUEST", "Farah Khan");
  const asha = await person(workspaceId, "CLIENT", "Asha Rao");
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  const northstar = await data.clients.create("Northstar");
  await data.clients.addManagers(northstar.id, [rahul.membershipId]);
  const statuses = await workspaceStatuses(data);
  const id = (name: string) => statuses.find((s) => s.name === name)!.id;
  return {
    admin,
    arjun,
    rahul,
    neha,
    omar,
    farah,
    asha,
    acme,
    northstar,
    data,
    id,
  };
}
type World = Awaited<ReturnType<typeof build>>;

let number = 0;
async function task(
  w: World,
  owner: WorkActor,
  options: {
    status?: string;
    client?: { id: string } | null;
    deliverable?: boolean;
  } = {},
) {
  const n = ++number;
  const row = await db.task.create({
    data: {
      workspaceId: w.admin.workspaceId,
      number: n,
      title: `Task ${n}`,
      ownerId: owner.membershipId,
      assignedById: w.admin.membershipId,
      statusId: w.id(options.status ?? "In progress"),
      clientId: options.client === null ? null : (options.client ?? w.acme).id,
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

const stored = (id: string) =>
  db.task.findUniqueOrThrow({
    where: { id },
    select: { version: true, status: { select: { name: true } } },
  });
const log = (id: string) =>
  db.activityEntry
    .findMany({ where: { entityId: id }, orderBy: { sequence: "asc" } })
    .then((rows) =>
      rows.map((r) => [r.field, r.oldValue, r.newValue, r.actorId]),
    );

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

describe("setStatus", () => {
  it("changes the owner's task, raises the version and logs it", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    expect(
      await setStatus(a.neha, t.key, a.id("Waiting for client"), 0, db),
    ).toEqual({ status: "ok", name: "Waiting for client" });
    expect(await stored(t.id)).toEqual({
      version: 1,
      status: { name: "Waiting for client" },
    });
    expect(await log(t.id)).toEqual([
      ["status", "In progress", "Waiting for client", a.neha.membershipId],
    ]);
  });

  it("is a no-op, without a log entry, when the status is the same", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    expect(await setStatus(a.neha, t.key, a.id("In progress"), 0, db)).toEqual({
      status: "ok",
      name: "In progress",
    });
    expect(await stored(t.id)).toMatchObject({ version: 0 });
    expect(await log(t.id)).toEqual([]);
  });

  it("reports 'changed' for a stale version and saves nothing", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    await setStatus(a.admin, t.key, a.id("Parked"), 0, db);
    expect(await setStatus(a.neha, t.key, a.id("Completed"), 0, db)).toEqual({
      status: "changed",
    });
    expect(await stored(t.id)).toEqual({
      version: 1,
      status: { name: "Parked" },
    });
    // Seen at the new version, it goes through.
    expect(
      await setStatus(a.neha, t.key, a.id("Completed"), 1, db),
    ).toMatchObject({ status: "ok" });
  });

  it("lets only one of two taps at the same version win", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    const results = await Promise.all([
      setStatus(a.neha, t.key, a.id("Parked"), 0, db),
      setStatus(a.admin, t.key, a.id("Completed"), 0, db),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["changed", "ok"]);
    expect((await stored(t.id)).version).toBe(1);
    expect(await log(t.id)).toHaveLength(1);
  });

  it("reports 'changed' for a status that is gone or not this workspace's", async () => {
    const { a, b } = await world();
    const t = await task(a, a.neha);
    expect(await setStatus(a.neha, t.key, randomUUID(), 0, db)).toEqual({
      status: "changed",
    });
    expect(await setStatus(a.neha, t.key, b.id("Parked"), 0, db)).toEqual({
      status: "changed",
    });
    expect(await stored(t.id)).toMatchObject({ version: 0 });
  });

  it("follows task.editStatus: owner, Admin, Manager of the client, Guest own", async () => {
    const { a } = await world();
    const own = await task(a, a.neha);
    const guest = await task(a, a.farah);
    const other = await task(a, a.rahul, {
      client: a.northstar,
    });
    const ok = (r: { status: string }) => r.status;
    // Owner, Admin, the client's Manager.
    expect(ok(await setStatus(a.neha, own.key, a.id("Parked"), 0, db))).toBe(
      "ok",
    );
    expect(ok(await setStatus(a.admin, own.key, a.id("In progress"), 1, db))).toBe(
      "ok",
    );
    expect(ok(await setStatus(a.arjun, own.key, a.id("Parked"), 2, db))).toBe(
      "ok",
    );
    // A Guest on their own task, not on someone else's.
    expect(ok(await setStatus(a.farah, guest.key, a.id("Parked"), 0, db))).toBe(
      "ok",
    );
    expect(ok(await setStatus(a.farah, own.key, a.id("Parked"), 3, db))).toBe(
      "denied",
    );
    // A Member on a task that is not theirs; a Manager of another client.
    expect(ok(await setStatus(a.omar, own.key, a.id("Parked"), 3, db))).toBe(
      "denied",
    );
    expect(ok(await setStatus(a.arjun, other.key, a.id("Parked"), 0, db))).toBe(
      "denied",
    );
    // A Client user has no status menu.
    expect(ok(await setStatus(a.asha, own.key, a.id("Parked"), 3, db))).toBe(
      "denied",
    );
    expect(await stored(other.id)).toMatchObject({
      status: { name: "In progress" },
    });
  });

  it("does not let a watcher change the status", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    await db.taskWatcher.create({
      data: {
        workspaceId: a.admin.workspaceId,
        taskId: t.id,
        membershipId: a.omar.membershipId,
      },
    });
    expect(await setStatus(a.omar, t.key, a.id("Parked"), 0, db)).toEqual({
      status: "denied",
    });
  });

  it("refuses the review status without a deliverable", async () => {
    const { a } = await world();
    const bare = await task(a, a.neha);
    expect(
      await setStatus(a.neha, bare.key, a.id("Under review"), 0, db),
    ).toEqual({ status: "needs-deliverable" });
    expect(await stored(bare.id)).toMatchObject({ version: 0 });

    const withFile = await task(a, a.neha, { deliverable: true });
    expect(
      await setStatus(a.neha, withFile.key, a.id("Under review"), 0, db),
    ).toEqual({ status: "ok", name: "Under review" });
    expect((await log(withFile.id)).map((l) => l[0])).toEqual([
      "status",
      "review",
    ]);
  });

  it("rejects what a page cannot send", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    await expect(
      setStatus(a.neha, t.key, a.id("Parked"), "0", db),
    ).rejects.toThrow(TypeError);
    await expect(setStatus(a.neha, t.key, 5, 0, db)).rejects.toThrow(TypeError);
    expect(await setStatus(a.neha, "nope", a.id("Parked"), 0, db)).toEqual({
      status: "denied",
    });
  });

  it("never reaches another workspace's task", async () => {
    const { a, b } = await world();
    const theirs = await task(b, b.neha);
    expect(await setStatus(a.admin, theirs.key, a.id("Parked"), 0, db)).toEqual({
      status: "denied",
    });
    expect(await stored(theirs.id)).toMatchObject({ version: 0 });
  });
});

describe("sendForReview", () => {
  it("moves a task with a deliverable to the review status and logs it", async () => {
    const { a } = await world();
    const t = await task(a, a.neha, { deliverable: true });
    expect(await sendForReview(a.neha, t.key, 0, db)).toEqual({
      status: "ok",
      name: "Under review",
    });
    expect(await stored(t.id)).toEqual({
      version: 1,
      status: { name: "Under review" },
    });
    expect(await log(t.id)).toEqual([
      ["status", "In progress", "Under review", a.neha.membershipId],
      ["review", null, "sent", a.neha.membershipId],
    ]);
    const history = (await getHistory(a.admin, t.key, undefined, db))!;
    expect(history.entries[0].what).toEqual(["sent this for review"]);
  });

  it("needs a deliverable, and says 'changed' when it is already there", async () => {
    const { a } = await world();
    const bare = await task(a, a.neha);
    expect(await sendForReview(a.neha, bare.key, 0, db)).toEqual({
      status: "needs-deliverable",
    });
    const sent = await task(a, a.neha, {
      status: "Under review",
      deliverable: true,
    });
    expect(await sendForReview(a.neha, sent.key, 0, db)).toEqual({
      status: "changed",
    });
    expect(await sendForReview(a.neha, sent.key, 7, db)).toEqual({
      status: "changed",
    });
  });

  it("is for those who may change the status", async () => {
    const { a } = await world();
    const t = await task(a, a.neha, { deliverable: true });
    expect(await sendForReview(a.omar, t.key, 0, db)).toEqual({
      status: "denied",
    });
    expect(await sendForReview(a.asha, t.key, 0, db)).toEqual({
      status: "denied",
    });
    expect(await stored(t.id)).toMatchObject({ version: 0 });
  });
});

describe("decideReview", () => {
  async function underReview(w: World, owner = w.neha, client = w.acme) {
    return task(w, owner, {
      status: "Under review",
      client,
      deliverable: true,
    });
  }
  const commentsOn = (id: string) => db.comment.findMany({ where: { taskId: id } });

  it("approves into the first Completed status, with an optional internal note", async () => {
    const { a } = await world();
    // A second Completed-category status after the first.
    await a.data.statuses.create({
      name: "Archived",
      category: "DONE",
      position: 99,
    });
    const t = await underReview(a);
    expect(
      await decideReview(a.arjun, t.key, 0, "approve", "Looks good.", db),
    ).toEqual({ status: "ok", decision: "approve", name: "Completed" });
    expect(await stored(t.id)).toEqual({
      version: 1,
      status: { name: "Completed" },
    });
    const [comment] = await commentsOn(t.id);
    expect(comment).toMatchObject({
      body: "Looks good.",
      visibility: "INTERNAL",
      authorId: a.arjun.membershipId,
    });
    expect((await log(t.id)).map((l) => l[0])).toEqual([
      "status",
      "review",
      "comment",
    ]);
    // The owner reads it.
    const seen = (await getComments(a.neha, t.key, undefined, db))!;
    expect(seen.comments.map((c) => c.body)).toEqual(["Looks good."]);
    const history = (await getHistory(a.admin, t.key, undefined, db))!;
    expect(history.entries.map((e) => e.what[0])).toEqual([
      "added an internal comment",
      "approved the review",
      "changed status from ",
    ]);
  });

  it("approves without a note and posts no comment", async () => {
    const { a } = await world();
    const t = await underReview(a);
    expect(await decideReview(a.arjun, t.key, 0, "approve", "  ", db)).toMatchObject(
      { status: "ok" },
    );
    expect(await commentsOn(t.id)).toHaveLength(0);
  });

  it("requests changes into the CHANGES-role status; the note is required", async () => {
    const { a } = await world();
    const t = await underReview(a);
    expect(await decideReview(a.arjun, t.key, 0, "changes", "", db)).toEqual({
      status: "invalid",
      error: "Add a note so the owner knows what to change.",
    });
    expect(
      await decideReview(
        a.arjun,
        t.key,
        0,
        "changes",
        "x".repeat(COMMENT_MAX_LENGTH + 1),
        db,
      ),
    ).toMatchObject({ status: "invalid" });
    expect(await stored(t.id)).toMatchObject({ version: 0 });
    expect(await commentsOn(t.id)).toHaveLength(0);

    expect(
      await decideReview(a.arjun, t.key, 0, "changes", "Fix the hashtags.", db),
    ).toEqual({ status: "ok", decision: "changes", name: "Changes requested" });
    expect(await stored(t.id)).toMatchObject({
      status: { name: "Changes requested" },
    });
    expect((await commentsOn(t.id)).map((c) => c.body)).toEqual([
      "Fix the hashtags.",
    ]);
  });

  it("is atomic: if the note cannot be written, nothing changes", async () => {
    const { a } = await world();
    const t = await underReview(a);
    await db.$executeRawUnsafe(
      `ALTER TABLE activity_entries ADD CONSTRAINT no_comment_log CHECK (field <> 'comment') NOT VALID`,
    );
    try {
      await expect(
        decideReview(a.arjun, t.key, 0, "changes", "Please redo.", db),
      ).rejects.toThrow();
    } finally {
      await db.$executeRawUnsafe(
        `ALTER TABLE activity_entries DROP CONSTRAINT no_comment_log`,
      );
    }
    expect(await stored(t.id)).toEqual({
      version: 0,
      status: { name: "Under review" },
    });
    expect(await commentsOn(t.id)).toHaveLength(0);
    expect(await log(t.id)).toEqual([]);
  });

  it("denies a Member, a Guest and a Client user, changing nothing", async () => {
    const { a } = await world();
    const t = await underReview(a);
    for (const actor of [a.neha, a.omar, a.farah, a.asha]) {
      expect(await decideReview(actor, t.key, 0, "approve", "ok", db)).toEqual({
        status: "denied",
      });
    }
    expect(await stored(t.id)).toEqual({
      version: 0,
      status: { name: "Under review" },
    });
    expect(await commentsOn(t.id)).toHaveLength(0);
  });

  it("never lets a Manager decide on their own task, but lets an Admin", async () => {
    const { a } = await world();
    const mine = await underReview(a, a.arjun);
    expect(await decideReview(a.arjun, mine.key, 0, "approve", "", db)).toEqual({
      status: "denied",
    });
    expect(await stored(mine.id)).toMatchObject({
      status: { name: "Under review" },
    });
    expect(await decideReview(a.admin, mine.key, 0, "approve", "", db)).toMatchObject(
      { status: "ok" },
    );
    const adminsOwn = await underReview(a, a.admin);
    expect(
      await decideReview(a.admin, adminsOwn.key, 0, "approve", "", db),
    ).toMatchObject({ status: "ok" });
  });

  it("limits a Manager to their assigned clients", async () => {
    const { a } = await world();
    const elsewhere = await underReview(a, a.neha, a.northstar);
    expect(
      await decideReview(a.arjun, elsewhere.key, 0, "approve", "", db),
    ).toEqual({ status: "denied" });
    expect(
      await decideReview(a.rahul, elsewhere.key, 0, "approve", "", db),
    ).toMatchObject({ status: "ok" });
    // No client at all: only an Admin sees it.
    const noClient = await task(a, a.neha, {
      status: "Under review",
      client: null,
    });
    expect(
      await decideReview(a.arjun, noClient.key, 0, "approve", "", db),
    ).toEqual({ status: "denied" });
  });

  it("refuses a task that is not under review, or has moved on", async () => {
    const { a } = await world();
    const open = await task(a, a.neha);
    expect(await decideReview(a.arjun, open.key, 0, "approve", "", db)).toEqual({
      status: "changed",
    });
    const t = await underReview(a);
    expect(await decideReview(a.arjun, t.key, 4, "approve", "", db)).toEqual({
      status: "changed",
    });
    // The first decision wins; the second sees the new version.
    const [one, two] = await Promise.all([
      decideReview(a.arjun, t.key, 0, "approve", "", db),
      decideReview(a.admin, t.key, 0, "changes", "No.", db),
    ]);
    expect([one.status, two.status].sort()).toEqual(["changed", "ok"]);
    expect((await stored(t.id)).version).toBe(1);
    expect(await commentsOn(t.id)).toHaveLength(two.status === "ok" ? 1 : 0);
  });

  it("rejects what a page cannot send", async () => {
    const { a } = await world();
    const t = await underReview(a);
    await expect(
      decideReview(a.arjun, t.key, 0, "reject", "", db),
    ).rejects.toThrow(TypeError);
    await expect(
      decideReview(a.arjun, t.key, 0, "approve", 12, db),
    ).rejects.toThrow(TypeError);
    await expect(
      decideReview(a.arjun, t.key, "0", "approve", "", db),
    ).rejects.toThrow(TypeError);
  });

  it("never reaches another workspace's task", async () => {
    const { a, b } = await world();
    const theirs = await underReview(b);
    expect(
      await decideReview(a.admin, theirs.key, 0, "approve", "", db),
    ).toEqual({ status: "denied" });
    expect(await stored(theirs.id)).toMatchObject({
      status: { name: "Under review" },
    });
  });
});

describe("status roles are never matched by name", () => {
  it("sends to the REVIEW status, not a decoy named Under review", async () => {
    const { a } = await world();
    await db.taskStatus.update({
      where: { id: a.id("Under review") },
      data: { name: "Sign-off" },
    });
    const lookalike = await db.taskStatus.create({
      data: {
        workspaceId: a.admin.workspaceId,
        name: "Under review",
        category: "ACTIVE",
        position: 90,
      },
    });
    const t = await task(a, a.neha, { deliverable: true });
    expect(await sendForReview(a.neha, t.key, 0, db)).toEqual({
      status: "ok",
      name: "Sign-off",
    });
    // A task that only sits in the decoy is not under review.
    const decoy = await task(a, a.neha);
    await db.task.update({
      where: { id: decoy.id },
      data: { statusId: lookalike.id },
    });
    expect(await decideReview(a.arjun, decoy.key, 0, "approve", "", db)).toEqual({
      status: "changed",
    });
    // And the real one can be decided.
    expect(await decideReview(a.arjun, t.key, 1, "approve", "", db)).toMatchObject(
      { status: "ok" },
    );
  });

  it("requests changes into the CHANGES status, not a decoy named Changes requested", async () => {
    const { a } = await world();
    await db.taskStatus.update({
      where: { id: a.id("Changes requested") },
      data: { name: "Back to you" },
    });
    await db.taskStatus.create({
      data: {
        workspaceId: a.admin.workspaceId,
        name: "Changes requested",
        category: "WAITING",
        position: 91,
      },
    });
    const t = await task(a, a.neha, { status: "Under review", deliverable: true });
    expect(
      await decideReview(a.arjun, t.key, 0, "changes", "Redo it.", db),
    ).toEqual({ status: "ok", decision: "changes", name: "Back to you" });
  });

  it("says so when no status has the role", async () => {
    const { a } = await world();
    await db.taskStatus.updateMany({
      where: { workspaceId: a.admin.workspaceId, role: "CHANGES" },
      data: { role: null },
    });
    const t = await task(a, a.neha, { status: "Under review", deliverable: true });
    expect(
      await decideReview(a.arjun, t.key, 0, "changes", "Redo it.", db),
    ).toEqual({ status: "unavailable", role: "CHANGES" });
    expect(await stored(t.id)).toMatchObject({ version: 0 });
    // Approving needs no role.
    expect(await decideReview(a.arjun, t.key, 0, "approve", "", db)).toMatchObject(
      { status: "ok" },
    );
    await db.taskStatus.updateMany({
      where: { workspaceId: a.admin.workspaceId, role: "REVIEW" },
      data: { role: null },
    });
    const next = await task(a, a.neha, { deliverable: true });
    expect(await sendForReview(a.neha, next.key, 0, db)).toEqual({
      status: "unavailable",
      role: "REVIEW",
    });
  });
});

describe("what the pages are told", () => {
  it("offers each role its own controls on a task under review", async () => {
    const { a } = await world();
    const t = await task(a, a.neha, { status: "Under review", deliverable: true });
    const panel = async (actor: WorkActor) =>
      (await getStatusPanel(actor, t.key, db))!;

    const manager = await panel(a.arjun);
    expect(manager.choices.map((c) => c.name)).toContain("Completed");
    expect(manager.decision).toMatchObject({
      kind: "decide",
      approveTo: "Completed",
      changesTo: "Changes requested",
      owner: "Neha Iyer",
    });
    expect((await panel(a.admin)).decision?.kind).toBe("decide");
    // The owner may change status but never decides.
    const owner = await panel(a.neha);
    expect(owner.decision).toBeNull();
    expect(owner.choices.length).toBeGreaterThan(0);
    expect(owner.canSend).toBe(false);
    // A watcher who may read it has no controls at all.
    await db.taskWatcher.create({
      data: {
        workspaceId: a.admin.workspaceId,
        taskId: t.id,
        membershipId: a.omar.membershipId,
      },
    });
    const watcher = await panel(a.omar);
    expect(watcher.choices).toEqual([]);
    expect(watcher.decision).toBeNull();
    expect(await getStatusPanel(a.rahul, t.key, db)).toBeNull();

    const own = await task(a, a.arjun, { status: "Under review", deliverable: true });
    expect((await getStatusPanel(a.arjun, own.key, db))!.decision).toEqual({
      kind: "own",
    });
  });

  it("names who sent it for review, and says Send is possible only when not under review", async () => {
    const { a } = await world();
    const t = await task(a, a.neha, { deliverable: true });
    expect((await getStatusPanel(a.neha, t.key, db))!).toMatchObject({
      canSend: true,
      hasDeliverable: true,
      reviewName: "Under review",
    });
    await sendForReview(a.neha, t.key, 0, db);
    const panel = (await getStatusPanel(a.arjun, t.key, db))!;
    expect(panel.decision).toMatchObject({
      sent: expect.stringMatching(/^Neha Iyer sent this for review on /),
    });
    expect((await getStatusPanel(a.neha, t.key, db))!.canSend).toBe(false);
    const bare = await task(a, a.neha);
    expect((await getStatusPanel(a.neha, bare.key, db))!).toMatchObject({
      canSend: true,
      hasDeliverable: false,
    });
  });

  it("gives My Work the version, status and deliverable of each row", async () => {
    const { a } = await world();
    const now = new Date();
    const due = localToday(now);
    const t = await task(a, a.neha, { deliverable: true });
    await db.task.update({ where: { id: t.id }, data: { dueDate: due } });
    const work = (await getMyWork(a.neha, now, db))!;
    const rows = [...work.today, ...work.upcoming.flatMap((d) => d.rows)];
    const row = rows.find((r) => r.key === t.key)!;
    expect(row).toMatchObject({
      statusId: a.id("In progress"),
      version: 0,
      hasDeliverable: true,
    });
    expect(work.choices.find((c) => c.name === "Under review")).toMatchObject({
      needsDeliverable: true,
    });
  });
});
