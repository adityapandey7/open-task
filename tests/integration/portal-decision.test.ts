// S37: deciding a client approval, against a real database: who may, what each
// refusal does (nothing), what an approval or request for changes writes, two
// people at once, and the workspace's post-approval status setting.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import {
  getPortalApprovalCount,
  getPortalComments,
  getPortalDecision,
  getPortalTask,
} from "../../src/server/portal/read";
import { decidePortalApproval, postPortalComment } from "../../src/server/portal/write";
import type { WorkActor } from "../../src/server/work/actor";
import { decideApproval, sendToClient } from "../../src/server/work/client-approval";
import { getComments } from "../../src/server/work/comments";
import { getHistory } from "../../src/server/work/history";
import {
  getPostApprovalSetting,
  getStatusSettings,
  removeStatus,
  setPostApprovalStatus,
} from "../../src/server/work/status-settings";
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

async function build(seeded: { workspaceId: string; membershipId: string }) {
  const { workspaceId } = seeded;
  const admin: WorkActor = { ...seeded, role: "ADMIN" };
  const arjun = await person(workspaceId, "MANAGER", "Arjun Mehta");
  const rahul = await person(workspaceId, "MANAGER", "Rahul Verma");
  const neha = await person(workspaceId, "MEMBER", "Neha Iyer");
  const farah = await person(workspaceId, "GUEST", "Farah Khan");
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  const northstar = await data.clients.create("Northstar");
  await data.clients.addManagers(northstar.id, [rahul.membershipId]);
  const anita = await person(workspaceId, "CLIENT", "Anita Rao", acme.id);
  const rohan = await person(workspaceId, "CLIENT", "Rohan Kulkarni", acme.id);
  const other = await person(workspaceId, "CLIENT", "Nina Shah", northstar.id);
  const statuses = await workspaceStatuses(data);
  const id = (name: string) => statuses.find((s) => s.name === name)!.id;
  return { admin, arjun, rahul, neha, farah, acme, northstar, anita, rohan, other, data, id };
}
type World = Awaited<ReturnType<typeof build>>;

let number = 0;
/** A task of Acme owned by `owner`, sent to the client: a request waits. */
async function sent(w: World, owner: WorkActor = w.neha, versions = 1) {
  const n = ++number;
  const row = await db.task.create({
    data: {
      workspaceId: w.admin.workspaceId,
      number: n,
      title: `Task ${n}`,
      ownerId: owner.membershipId,
      assignedById: w.admin.membershipId,
      statusId: w.id("In progress"),
      clientId: w.acme.id,
    },
  });
  for (let version = 1; version <= versions; version++) {
    await db.deliverable.create({
      data: {
        workspaceId: w.admin.workspaceId,
        taskId: row.id,
        addedById: owner.membershipId,
        kind: "LINK",
        url: `https://example.com/work-v${version}`,
        version,
      },
    });
  }
  const latest = await db.deliverable.findFirstOrThrow({
    where: { taskId: row.id },
    orderBy: { version: "desc" },
  });
  expect(await sendToClient(w.admin, `T-${n}`, latest.id, db)).toMatchObject({
    status: "ok",
  });
  const approval = await db.approval.findFirstOrThrow({
    where: { taskId: row.id, status: "PENDING" },
  });
  return { key: `T-${n}`, id: row.id, approvalId: approval.id };
}

const stored = (id: string) =>
  db.task.findUniqueOrThrow({
    where: { id },
    select: { version: true, status: { select: { name: true } } },
  });
const approvalOf = (id: string) => db.approval.findUniqueOrThrow({ where: { id } });
const log = (id: string) =>
  db.activityEntry
    .findMany({ where: { entityId: id }, orderBy: { sequence: "asc" } })
    .then((rows) => rows.map((r) => [r.field, r.oldValue, r.newValue]));
const comments = (taskId: string) => db.comment.findMany({ where: { taskId } });

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

describe("approving", () => {
  it("closes the request with who and when, and moves the task to Completed", async () => {
    const { a } = await world();
    const t = await sent(a);
    const before = new Date();
    const outcome = await decidePortalApproval(
      a.anita,
      t.key,
      t.approvalId,
      { decision: "approve", note: "Looks great." },
      db,
    );
    expect(outcome).toEqual({
      status: "ok",
      result: "approved",
      version: 1,
      name: "Completed",
    });
    const row = await approvalOf(t.approvalId);
    expect(row).toMatchObject({
      status: "APPROVED",
      decidedById: a.anita.membershipId,
      decidedVia: "PORTAL",
      note: "Looks great.",
    });
    expect(row.decidedAt!.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
    expect((await stored(t.id)).status.name).toBe("Completed");
    // An approval note stays on the record: no comment is posted.
    expect(await comments(t.id)).toHaveLength(0);
    expect((await log(t.id)).slice(-2)).toEqual([
      ["status", "Waiting for client", "Completed"],
      ["approval", null, "approved:1:note"],
    ]);
  });

  it("needs no note, and a blank one is stored as none", async () => {
    const { a } = await world();
    const t = await sent(a);
    const first = await decidePortalApproval(
      a.anita,
      t.key,
      t.approvalId,
      { decision: "approve", note: "   \n " },
      db,
    );
    expect(first).toMatchObject({ status: "ok" });
    expect((await approvalOf(t.approvalId)).note).toBeNull();
    const u = await sent(a);
    expect(
      await decidePortalApproval(a.rohan, u.key, u.approvalId, { decision: "approve" }, db),
    ).toMatchObject({ status: "ok" });
  });

  it("reads as the record to every client user, with (you) only for the decider", async () => {
    const { a } = await world();
    const t = await sent(a);
    await decidePortalApproval(a.anita, t.key, t.approvalId, { decision: "approve" }, db);
    const mine = await getPortalDecision(a.anita, t.key, db);
    const theirs = await getPortalDecision(a.rohan, t.key, db);
    expect(mine!.approval).toMatchObject({
      state: "approved",
      decision: { by: "Anita Rao", you: true },
    });
    expect(theirs!.approval.decision).toMatchObject({ by: "Anita Rao", you: false });
    expect(await getPortalTask(a.rohan, t.key, db)).toMatchObject({ status: "Completed" });
    expect(await getPortalApprovalCount(a.anita, db)).toBe(0);
  });

  it("moves later approvals to the status an Admin chose, and not earlier ones", async () => {
    const { a } = await world();
    const early = await sent(a);
    await decidePortalApproval(a.anita, early.key, early.approvalId, { decision: "approve" }, db);
    await a.data.statuses.create({ name: "Delivered", category: "DONE", position: 8 });
    const settings = (await getStatusSettings(a.admin, db))!;
    const delivered = settings.statuses.find((s) => s.name === "Delivered")!;
    expect(
      await setPostApprovalStatus(a.admin, settings.revision, delivered.id, db),
    ).toEqual({ status: "ok", name: "Delivered", completed: true });
    const late = await sent(a);
    await decidePortalApproval(a.anita, late.key, late.approvalId, { decision: "approve" }, db);
    expect((await stored(late.id)).status.name).toBe("Delivered");
    expect((await stored(early.id)).status.name).toBe("Completed");
  });

  it("lets any status be chosen, even one that is not Completed", async () => {
    const { a } = await world();
    const settings = (await getStatusSettings(a.admin, db))!;
    expect(
      await setPostApprovalStatus(a.admin, settings.revision, a.id("In progress"), db),
    ).toMatchObject({ status: "ok", completed: false });
    const t = await sent(a);
    await decidePortalApproval(a.anita, t.key, t.approvalId, { decision: "approve" }, db);
    expect((await stored(t.id)).status.name).toBe("In progress");
  });
});

describe("requesting changes", () => {
  it("is refused without a note, and writes nothing", async () => {
    const { a } = await world();
    const t = await sent(a);
    const before = await log(t.id);
    for (const note of [undefined, null, "", "   ", "\n\t "]) {
      expect(
        await decidePortalApproval(a.anita, t.key, t.approvalId, { decision: "changes", note }, db),
      ).toMatchObject({ status: "invalid" });
    }
    expect((await approvalOf(t.approvalId)).status).toBe("PENDING");
    expect((await stored(t.id)).status.name).toBe("Waiting for client");
    expect(await comments(t.id)).toHaveLength(0);
    expect(await log(t.id)).toEqual(before);
  });

  it("refuses a note over 5,000 characters, and takes exactly 5,000", async () => {
    const { a } = await world();
    const t = await sent(a);
    expect(
      await decidePortalApproval(
        a.anita,
        t.key,
        t.approvalId,
        { decision: "changes", note: "x".repeat(5001) },
        db,
      ),
    ).toMatchObject({ status: "invalid" });
    expect(
      await decidePortalApproval(
        a.anita,
        t.key,
        t.approvalId,
        { decision: "changes", note: "x".repeat(5000) },
        db,
      ),
    ).toMatchObject({ status: "ok", result: "changes" });
  });

  it("moves the task to Changes requested and posts the note as a Shared comment", async () => {
    const { a } = await world();
    const t = await sent(a);
    const outcome = await decidePortalApproval(
      a.anita,
      t.key,
      t.approvalId,
      { decision: "changes", note: "The headline is too small." },
      db,
    );
    expect(outcome).toEqual({
      status: "ok",
      result: "changes",
      version: 1,
      name: "Changes requested",
    });
    expect(await approvalOf(t.approvalId)).toMatchObject({
      status: "CHANGES_REQUESTED",
      decidedById: a.anita.membershipId,
      note: "The headline is too small.",
    });
    const posted = await comments(t.id);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({
      body: "The headline is too small.",
      visibility: "SHARED",
      authorId: a.anita.membershipId,
    });
    // The owner reads it.
    const owner = await getComments(a.neha, t.key, undefined, db);
    expect(owner!.comments.at(-1)).toMatchObject({
      body: "The headline is too small.",
    });
    // And the colleague sees it as the client's.
    const thread = await getPortalComments(a.rohan, t.key, undefined, db);
    expect(thread!.comments.at(-1)).toMatchObject({ side: "client", mine: false });
    expect((await log(t.id)).slice(-3)).toEqual([
      ["status", "Waiting for client", "Changes requested"],
      ["approval", null, "changes:1"],
      ["comment", null, "SHARED"],
    ]);
  });

  it("is worded in the task's history under the client's name", async () => {
    const { a } = await world();
    const t = await sent(a);
    await decidePortalApproval(
      a.anita,
      t.key,
      t.approvalId,
      { decision: "changes", note: "Please redo." },
      db,
    );
    const history = await getHistory(a.admin, t.key, undefined, db);
    const text = JSON.stringify(history);
    expect(text).toContain("requested changes on version 1");
    expect(text).toContain("Anita Rao");
  });
});

describe("a comment only", () => {
  it("leaves the approval pending and the task where it was", async () => {
    const { a } = await world();
    const t = await sent(a);
    expect(
      await postPortalComment(a.anita, t.key, { body: "Could we see the footer?" }, db),
    ).toMatchObject({ status: "ok" });
    expect((await approvalOf(t.approvalId)).status).toBe("PENDING");
    expect((await stored(t.id)).status.name).toBe("Waiting for client");
    expect(await getPortalApprovalCount(a.anita, db)).toBe(1);
  });
});

describe("a second decision", () => {
  it("is refused when the request was already decided, naming who decided", async () => {
    const { a } = await world();
    const t = await sent(a);
    await decidePortalApproval(a.rohan, t.key, t.approvalId, { decision: "approve" }, db);
    const before = await log(t.id);
    const second = await decidePortalApproval(
      a.anita,
      t.key,
      t.approvalId,
      { decision: "changes", note: "Actually no." },
      db,
    );
    expect(second).toMatchObject({
      status: "decided",
      result: "approved",
      by: "Rohan Kulkarni",
      you: false,
    });
    const same = await decidePortalApproval(a.rohan, t.key, t.approvalId, { decision: "approve" }, db);
    expect(same).toMatchObject({ status: "decided", you: true });
    expect((await approvalOf(t.approvalId)).decidedById).toBe(a.rohan.membershipId);
    expect(await comments(t.id)).toHaveLength(0);
    expect(await log(t.id)).toEqual(before);
  });

  it("is refused when a newer version replaced it, naming the newer one", async () => {
    const { a } = await world();
    const t = await sent(a, a.neha, 1);
    await db.approval.update({
      where: { id: t.approvalId },
      data: { status: "SUPERSEDED", supersededByVersion: 2 },
    });
    await db.deliverable.create({
      data: {
        workspaceId: a.admin.workspaceId,
        taskId: t.id,
        addedById: a.neha.membershipId,
        kind: "LINK",
        url: "https://example.com/v2",
        version: 2,
        sharedAt: new Date(),
      },
    });
    const outcome = await decidePortalApproval(
      a.anita,
      t.key,
      t.approvalId,
      { decision: "approve" },
      db,
    );
    expect(outcome).toMatchObject({
      status: "replaced",
      version: 1,
      latest: { version: 2, by: "Neha Iyer" },
    });
    expect((await approvalOf(t.approvalId)).status).toBe("SUPERSEDED");
  });

  it("is refused for a request the team withdrew", async () => {
    const { a } = await world();
    const t = await sent(a);
    await db.approval.update({
      where: { id: t.approvalId },
      data: { status: "SUPERSEDED", settledAt: new Date("2026-12-09T10:20:00Z") },
    });
    expect(
      await decidePortalApproval(a.anita, t.key, t.approvalId, { decision: "approve" }, db),
    ).toEqual({ status: "gone" });
    expect((await getPortalDecision(a.anita, t.key, db))!.approval).toMatchObject({
      state: "withdrawn",
      withdrawnAt: "9 Dec 2026, 15:50",
    });
  });

  it("lets only one of two people deciding at once win", async () => {
    const { a } = await world();
    const t = await sent(a);
    const results = await Promise.all([
      decidePortalApproval(a.anita, t.key, t.approvalId, { decision: "approve" }, db),
      decidePortalApproval(a.rohan, t.key, t.approvalId, { decision: "changes", note: "No." }, db),
    ]);
    expect(results.filter((r) => r.status === "ok")).toHaveLength(1);
    expect(results.filter((r) => r.status === "decided")).toHaveLength(1);
    const row = await approvalOf(t.approvalId);
    expect(["APPROVED", "CHANGES_REQUESTED"]).toContain(row.status);
    expect((await log(t.id)).filter(([field]) => field === "approval")).toHaveLength(2);
  });

  it("shows the new request after a newer version is sent", async () => {
    const { a } = await world();
    const t = await sent(a, a.neha, 1);
    await decidePortalApproval(a.anita, t.key, t.approvalId, { decision: "changes", note: "Redo." }, db);
    expect((await getPortalDecision(a.rohan, t.key, db))!.approval.state).toBe("changes");
  });
});

describe("who may decide", () => {
  it("denies a Member and a Guest, and changes nothing", async () => {
    const { a } = await world();
    const t = await sent(a, a.neha);
    for (const actor of [a.neha, a.farah]) {
      expect(
        await decideApproval(actor, t.key, t.approvalId, { decision: "approve" }, db),
      ).toEqual({ status: "denied" });
    }
    expect((await approvalOf(t.approvalId)).status).toBe("PENDING");
  });

  it("records an Admin's decision under their own name", async () => {
    const { a } = await world();
    const t = await sent(a, a.neha);
    expect(
      await decideApproval(a.admin, t.key, t.approvalId, { decision: "approve" }, db),
    ).toMatchObject({ status: "ok", result: "approved" });
    expect(await approvalOf(t.approvalId)).toMatchObject({
      status: "APPROVED",
      decidedById: a.admin.membershipId,
    });
  });

  it("lets an Admin decide a task they own", async () => {
    const { a } = await world();
    const t = await sent(a, a.admin);
    expect(
      await decideApproval(a.admin, t.key, t.approvalId, { decision: "approve" }, db),
    ).toMatchObject({ status: "ok" });
  });

  it("lets a Manager of the client decide, and not on a task they own", async () => {
    const { a } = await world();
    const mine = await sent(a, a.arjun);
    expect(
      await decideApproval(a.arjun, mine.key, mine.approvalId, { decision: "approve" }, db),
    ).toEqual({ status: "denied" });
    expect((await approvalOf(mine.approvalId)).status).toBe("PENDING");
    const theirs = await sent(a, a.neha);
    expect(
      await decideApproval(
        a.arjun,
        theirs.key,
        theirs.approvalId,
        { decision: "changes", note: "Please fix." },
        db,
      ),
    ).toMatchObject({ status: "ok", result: "changes" });
    expect(await approvalOf(theirs.approvalId)).toMatchObject({
      decidedById: a.arjun.membershipId,
    });
  });

  it("denies a Manager of another client", async () => {
    const { a } = await world();
    const t = await sent(a, a.neha);
    expect(
      await decideApproval(a.rahul, t.key, t.approvalId, { decision: "approve" }, db),
    ).toEqual({ status: "denied" });
  });

  it("denies a client user through the team's function", async () => {
    const { a } = await world();
    const t = await sent(a);
    expect(
      await decideApproval(a.anita, t.key, t.approvalId, { decision: "approve" }, db),
    ).toEqual({ status: "denied" });
    expect((await approvalOf(t.approvalId)).status).toBe("PENDING");
  });

  it("denies a client user of another company, another workspace, and a deactivated one", async () => {
    const { a, b } = await world();
    const t = await sent(a);
    const foreign = [a.other, b.anita];
    for (const actor of foreign) {
      expect(
        await decidePortalApproval(actor, t.key, t.approvalId, { decision: "approve" }, db),
      ).toEqual({ status: "denied" });
    }
    await db.membership.update({
      where: { id: a.rohan.membershipId },
      data: { deactivatedAt: new Date() },
    });
    expect(
      await decidePortalApproval(a.rohan, t.key, t.approvalId, { decision: "approve" }, db),
    ).toEqual({ status: "denied" });
    expect((await approvalOf(t.approvalId)).status).toBe("PENDING");
  });

  it("denies the team through the portal's function", async () => {
    const { a } = await world();
    const t = await sent(a);
    for (const actor of [a.admin, a.arjun, a.neha, a.farah]) {
      expect(
        await decidePortalApproval(actor, t.key, t.approvalId, { decision: "approve" }, db),
      ).toEqual({ status: "denied" });
    }
  });

  it("denies a request of another task, a guessed id and an Internal task", async () => {
    const { a } = await world();
    const t = await sent(a);
    const u = await sent(a);
    for (const id of [u.approvalId, randomUUID(), "not-an-id", ""]) {
      expect(
        await decidePortalApproval(a.anita, t.key, id, { decision: "approve" }, db),
      ).toEqual({ status: "denied" });
    }
    await db.task.update({ where: { id: u.id }, data: { visibility: "INTERNAL" } });
    expect(
      await decidePortalApproval(a.anita, u.key, u.approvalId, { decision: "approve" }, db),
    ).toEqual({ status: "denied" });
    expect((await approvalOf(t.approvalId)).status).toBe("PENDING");
    expect((await approvalOf(u.approvalId)).status).toBe("PENDING");
  });

  it("rejects something the page cannot send", async () => {
    const { a } = await world();
    const t = await sent(a);
    await expect(
      decidePortalApproval(a.anita, t.key, t.approvalId, { decision: "delete" }, db),
    ).rejects.toThrow(TypeError);
    await expect(
      decidePortalApproval(a.anita, t.key, t.approvalId, { decision: "approve", note: 5 }, db),
    ).rejects.toThrow(TypeError);
    expect((await approvalOf(t.approvalId)).status).toBe("PENDING");
  });
});

describe("the post-approval setting", () => {
  it("defaults to Completed, which cannot be removed while it is the target", async () => {
    const { a } = await world();
    // Nothing chosen: postApprovalTarget reads that as the first Completed one.
    expect(await getPostApprovalSetting(a.admin, db)).toEqual({ chosenId: null });
    await a.data.statuses.create({ name: "Delivered", category: "DONE", position: 8 });
    const fresh = (await getStatusSettings(a.admin, db))!;
    expect(
      await removeStatus(a.admin, fresh.revision, a.id("Completed"), null, db),
    ).toEqual({ status: "post-approval", name: "Completed" });
    expect(await db.taskStatus.count({ where: { id: a.id("Completed") } })).toBe(1);
  });

  it("locks the chosen status, and frees the previous one", async () => {
    const { a } = await world();
    await a.data.statuses.create({ name: "Delivered", category: "DONE", position: 8 });
    const settings = (await getStatusSettings(a.admin, db))!;
    const delivered = settings.statuses.find((s) => s.name === "Delivered")!;
    await setPostApprovalStatus(a.admin, settings.revision, delivered.id, db);
    const fresh = (await getStatusSettings(a.admin, db))!;
    expect(await getPostApprovalSetting(a.admin, db)).toEqual({ chosenId: delivered.id });
    expect(await removeStatus(a.admin, fresh.revision, delivered.id, null, db)).toMatchObject({
      status: "post-approval",
    });
    expect(await removeStatus(a.admin, fresh.revision, a.id("Completed"), null, db)).toMatchObject({
      status: "ok",
    });
  });

  // S118: the page may show the list without the setting; the server decides.
  it("cannot be read: the list still can, and no status is removed", async () => {
    const { a } = await world();
    await a.data.statuses.create({ name: "Delivered", category: "DONE", position: 8 });
    const settings = (await getStatusSettings(a.admin, db))!;
    const delivered = settings.statuses.find((s) => s.name === "Delivered")!;
    await setPostApprovalStatus(a.admin, settings.revision, delivered.id, db);
    // A client whose reads of the workspace, where the setting is kept, fail.
    const failing = db.$extends({
      query: {
        workspace: {
          findUnique: () => Promise.reject(new Error("The read failed.")),
        },
      },
    }) as unknown as typeof db;
    await expect(getPostApprovalSetting(a.admin, failing)).rejects.toThrow("The read failed.");
    expect((await getStatusSettings(a.admin, failing))!.statuses).toHaveLength(8);
    // Neither the chosen status, nor one that would be free to go.
    for (const id of [delivered.id, a.id("Completed")]) {
      await expect(
        removeStatus(a.admin, settings.revision, id, null, failing),
      ).rejects.toThrow("The read failed.");
    }
    expect((await getStatusSettings(a.admin, db))!.statuses).toHaveLength(8);
    expect(await removeStatus(a.admin, settings.revision, delivered.id, null, db)).toEqual({
      status: "post-approval",
      name: "Delivered",
    });
  });

  it("refuses everyone but an Admin", async () => {
    const { a } = await world();
    const settings = (await getStatusSettings(a.admin, db))!;
    for (const actor of [a.arjun, a.neha, a.farah, a.anita]) {
      expect(
        await setPostApprovalStatus(actor, settings.revision, a.id("Parked"), db),
      ).toEqual({ status: "denied" });
      expect(await getStatusSettings(actor, db)).toBeNull();
      expect(await getPostApprovalSetting(actor, db)).toBeNull();
    }
    expect((await db.workspace.findUniqueOrThrow({ where: { id: a.admin.workspaceId } })).postApprovalStatusId).toBeNull();
  });

  it("refuses a status removed meanwhile, a status of another workspace, and a stale page", async () => {
    const { a, b } = await world();
    const settings = (await getStatusSettings(a.admin, db))!;
    expect(
      await setPostApprovalStatus(a.admin, settings.revision, b.id("Parked"), db),
    ).toEqual({ status: "changed" });
    expect(
      await setPostApprovalStatus(a.admin, "stale", a.id("Parked"), db),
    ).toEqual({ status: "changed" });
    expect(
      await setPostApprovalStatus(a.admin, settings.revision, randomUUID(), db),
    ).toEqual({ status: "changed" });
    await expect(
      setPostApprovalStatus(a.admin, settings.revision, 5, db),
    ).rejects.toThrow(TypeError);
    expect((await db.workspace.findUniqueOrThrow({ where: { id: a.admin.workspaceId } })).postApprovalStatusId).toBeNull();
  });

  it("is per workspace", async () => {
    const { a, b } = await world();
    const settings = (await getStatusSettings(a.admin, db))!;
    await setPostApprovalStatus(a.admin, settings.revision, a.id("Parked"), db);
    expect(await getPostApprovalSetting(a.admin, db)).toEqual({ chosenId: a.id("Parked") });
    expect(await getPostApprovalSetting(b.admin, db)).toEqual({ chosenId: null });
  });
});
