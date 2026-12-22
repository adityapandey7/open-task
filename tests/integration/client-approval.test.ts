// S35: send to the client for approval and withdraw the request, against a real
// database: who may, what each blocked case says, the state changes together,
// two people at once, the database's own constraints and what a client user
// sees as a result.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { localWeekdayDay } from "../../src/lib/dates";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import {
  getPortalComments,
  getPortalDeliverable,
  getPortalProjects,
  getPortalTask,
} from "../../src/server/portal/read";
import type { WorkActor } from "../../src/server/work/actor";
import {
  getClientApproval,
  sendToClient,
  withdrawApproval,
} from "../../src/server/work/client-approval";
import { getHistory } from "../../src/server/work/history";
import { removeStatus } from "../../src/server/work/status-settings";
import { workspaceStatuses } from "../../src/server/work/statuses";
import { getTaskEdit, updateTask } from "../../src/server/work/tasks";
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
  const karan = await person(workspaceId, "CLIENT", "Karan Malhotra", acme.id);
  const other = await person(workspaceId, "CLIENT", "Nina Shah", northstar.id);
  const statuses = await workspaceStatuses(data);
  const id = (name: string) => statuses.find((s) => s.name === name)!.id;
  return { admin, arjun, rahul, neha, farah, acme, northstar, anita, karan, other, data, id };
}
type World = Awaited<ReturnType<typeof build>>;

let number = 0;
async function task(
  w: World,
  owner: WorkActor,
  options: {
    status?: string;
    client?: { id: string } | null;
    versions?: number;
    visibility?: "INTERNAL" | "SHARED";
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
      visibility: options.visibility ?? "INTERNAL",
    },
  });
  const versions = options.versions ?? 1;
  for (let version = 1; version <= versions; version++) await addVersion(w, row.id, owner, version);
  return { key: `T-${n}`, id: row.id };
}

async function addVersion(w: World, taskId: string, by: WorkActor, version: number) {
  const row = await db.deliverable.create({
    data: {
      workspaceId: w.admin.workspaceId,
      taskId,
      addedById: by.membershipId,
      kind: "LINK",
      url: `https://example.com/work-v${version}`,
      version,
    },
  });
  return row.id;
}

const latestId = async (taskId: string) =>
  (await db.deliverable.findFirstOrThrow({ where: { taskId }, orderBy: { version: "desc" } })).id;

const stored = (id: string) =>
  db.task.findUniqueOrThrow({
    where: { id },
    select: { version: true, visibility: true, status: { select: { name: true } } },
  });
const approvals = (taskId: string) =>
  db.approval.findMany({ where: { taskId }, orderBy: { requestedAt: "asc" } });
const log = (id: string) =>
  db.activityEntry
    .findMany({ where: { entityId: id }, orderBy: { sequence: "asc" } })
    .then((rows) => rows.map((r) => [r.field, r.oldValue, r.newValue]));

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

describe("sendToClient", () => {
  it("shares the task and newest version, asks for approval and moves the task, together", async () => {
    const { a } = await world();
    const t = await task(a, a.neha, { versions: 3 });
    const outcome = await sendToClient(a.arjun, t.key, await latestId(t.id), db);
    expect(outcome).toEqual({
      status: "ok",
      client: "Acme Retail",
      version: 3,
      name: "Waiting for client",
      delivery: { emailsSent: 2, whatsappSent: 0, failed: 0 },
    });
    expect(await stored(t.id)).toEqual({
      version: 1,
      visibility: "SHARED",
      status: { name: "Waiting for client" },
    });
    // Only the version that was sent becomes Shared: 1 and 2 stay internal.
    const versions = await db.deliverable.findMany({
      where: { taskId: t.id },
      orderBy: { version: "asc" },
    });
    expect(versions.map((v) => v.sharedAt !== null)).toEqual([false, false, true]);
    const [approval] = await approvals(t.id);
    expect(approval).toMatchObject({
      status: "PENDING",
      deliverableId: versions[2].id,
      requestedById: a.arjun.membershipId,
      statusBeforeId: a.id("In progress"),
      decidedById: null,
    });
    expect(await log(t.id)).toEqual([
      ["visibility", "INTERNAL", "SHARED"],
      ["status", "In progress", "Waiting for client"],
      ["approval", null, "sent:3"],
    ]);
  });

  it("lets an Admin send, and a Manager who owns the task send", async () => {
    const { a } = await world();
    const byAdmin = await task(a, a.neha);
    expect(
      await sendToClient(a.admin, byAdmin.key, await latestId(byAdmin.id), db),
    ).toMatchObject({ status: "ok" });
    const owned = await task(a, a.arjun);
    expect(
      await sendToClient(a.arjun, owned.key, await latestId(owned.id), db),
    ).toMatchObject({ status: "ok" });
  });

  it("keeps internal comments internal and posts nothing", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    await db.comment.create({
      data: {
        workspaceId: a.admin.workspaceId,
        taskId: t.id,
        authorId: a.neha.membershipId,
        body: "Internal note",
        visibility: "INTERNAL",
      },
    });
    await sendToClient(a.admin, t.key, await latestId(t.id), db);
    const comments = await db.comment.findMany({ where: { taskId: t.id } });
    expect(comments.map((c) => c.visibility)).toEqual(["INTERNAL"]);
    expect(await getPortalComments(a.anita, t.key, undefined, db)).toEqual({
      comments: [],
      earlier: 0,
    });
  });

  it("does not log a visibility change for a task that is already Shared", async () => {
    const { a } = await world();
    const t = await task(a, a.neha, { visibility: "SHARED" });
    await sendToClient(a.admin, t.key, await latestId(t.id), db);
    expect((await log(t.id)).map(([field]) => field)).toEqual(["status", "approval"]);
  });

  it("emails each active client user once (S42 has the details)", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    const where = { workspaceId: a.admin.workspaceId };
    const before = await db.outboundEmail.count({ where });
    await sendToClient(a.admin, t.key, await latestId(t.id), db);
    expect(await db.outboundEmail.count({ where })).toBe(before + 2);
  });

  it("denies a Member, a Guest, an unassigned Manager, a client user and another workspace's Admin, changing nothing", async () => {
    const { a, b } = await world();
    const t = await task(a, a.neha);
    const id = await latestId(t.id);
    const before = await log(t.id);
    for (const actor of [a.neha, a.farah, a.rahul, a.anita, b.admin]) {
      expect(await sendToClient(actor, t.key, id, db), actor.role).toEqual({
        status: "denied",
      });
    }
    expect(await stored(t.id)).toMatchObject({ version: 0, visibility: "INTERNAL" });
    expect(await approvals(t.id)).toEqual([]);
    expect(await log(t.id)).toEqual(before);
    expect((await db.deliverable.findUniqueOrThrow({ where: { id } })).sharedAt).toBeNull();
  });

  it("is denied for a deactivated Manager and one whose assignment was removed", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    const id = await latestId(t.id);
    await a.data.clients.removeManagers(a.acme.id, [a.arjun.membershipId]);
    expect(await sendToClient(a.arjun, t.key, id, db)).toEqual({ status: "denied" });
    await a.data.clients.addManagers(a.acme.id, [a.arjun.membershipId]);
    await db.membership.update({
      where: { id: a.arjun.membershipId },
      data: { deactivatedAt: new Date() },
    });
    expect(await sendToClient(a.arjun, t.key, id, db)).toEqual({ status: "denied" });
    expect(await approvals(t.id)).toEqual([]);
  });

  it("blocks, with a reason and no change, for no deliverable, no client, no active client user and a pending request", async () => {
    const { a } = await world();
    const bare = await task(a, a.neha, { versions: 0 });
    expect(await sendToClient(a.admin, bare.key, "x", db)).toEqual({
      status: "blocked",
      reason: "no-deliverable",
    });
    const none = await task(a, a.neha, { client: null });
    expect(await sendToClient(a.admin, none.key, await latestId(none.id), db)).toEqual({
      status: "blocked",
      reason: "no-client",
    });
    // Reasons come in the order: waiting, no client, no deliverable.
    const neither = await task(a, a.neha, { client: null, versions: 0 });
    expect(await sendToClient(a.admin, neither.key, "x", db)).toEqual({
      status: "blocked",
      reason: "no-client",
    });
    const quiet = await task(a, a.neha, { client: a.northstar });
    await db.membership.update({
      where: { id: a.other.membershipId },
      data: { deactivatedAt: new Date() },
    });
    expect(await sendToClient(a.admin, quiet.key, await latestId(quiet.id), db)).toEqual({
      status: "blocked",
      reason: "no-users",
    });
    const sent = await task(a, a.neha);
    const id = await latestId(sent.id);
    await sendToClient(a.admin, sent.key, id, db);
    expect(await sendToClient(a.admin, sent.key, id, db)).toEqual({
      status: "blocked",
      reason: "pending",
    });
    for (const blocked of [bare, none, neither, quiet]) {
      expect(await approvals(blocked.id)).toEqual([]);
      expect((await stored(blocked.id)).visibility).toBe("INTERNAL");
    }
    expect(await approvals(sent.id)).toHaveLength(1);
  });

  it("counts only active client users of the task's own company", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    // Another company's user does not count, nor does a deactivated colleague.
    await db.membership.update({
      where: { id: a.anita.membershipId },
      data: { deactivatedAt: new Date() },
    });
    expect(
      await sendToClient(a.admin, t.key, await latestId(t.id), db),
    ).toMatchObject({ status: "ok" });
    const view = await getClientApproval(a.admin, t.key, db);
    expect(view?.recipients.map((person) => person.name)).toEqual(["Karan Malhotra"]);
  });

  it("refuses when a newer version was added after the one confirmed", async () => {
    const { a } = await world();
    const t = await task(a, a.neha, { versions: 3 });
    const confirmed = await latestId(t.id);
    await addVersion(a, t.id, a.neha, 4);
    expect(await sendToClient(a.admin, t.key, confirmed, db)).toEqual({
      status: "changed",
      latest: { version: 4, by: "Neha Iyer" },
    });
    expect(await stored(t.id)).toMatchObject({ version: 0, visibility: "INTERNAL" });
    expect(await approvals(t.id)).toEqual([]);
    expect(
      await db.deliverable.count({ where: { taskId: t.id, sharedAt: { not: null } } }),
    ).toBe(0);
    expect(
      await sendToClient(a.admin, t.key, await latestId(t.id), db),
    ).toMatchObject({ status: "ok", version: 4 });
  });

  it("refuses a task or version of another workspace or a made-up one", async () => {
    const { a, b } = await world();
    const mine = await task(a, a.neha);
    const theirs = await task(b, b.neha);
    expect(await sendToClient(a.admin, theirs.key, await latestId(theirs.id), db)).toEqual({
      status: "denied",
    });
    expect(await sendToClient(a.admin, "T-99999", "x", db)).toEqual({ status: "denied" });
    expect(await sendToClient(a.admin, "nonsense", "x", db)).toEqual({ status: "denied" });
    expect(await sendToClient(a.admin, mine.key, "not-an-id", db)).toMatchObject({
      status: "changed",
    });
    await expect(sendToClient(a.admin, mine.key, 5, db)).rejects.toThrow(TypeError);
    expect(await approvals(theirs.id)).toEqual([]);
    expect((await stored(theirs.id)).visibility).toBe("INTERNAL");
  });

  it("lets only one of two sends at once win", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    const id = await latestId(t.id);
    const results = await Promise.all([
      sendToClient(a.admin, t.key, id, db),
      sendToClient(a.arjun, t.key, id, db),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["blocked", "ok"]);
    expect(await approvals(t.id)).toHaveLength(1);
    expect((await log(t.id)).filter(([f]) => f === "approval")).toHaveLength(1);
  });

  it("is never half done: the status role missing leaves everything as it was", async () => {
    const { a } = await world();
    await db.taskStatus.updateMany({
      where: { workspaceId: a.admin.workspaceId, role: "CLIENT_REVIEW" },
      data: { role: null },
    });
    const t = await task(a, a.neha);
    expect(await sendToClient(a.admin, t.key, await latestId(t.id), db)).toEqual({
      status: "blocked",
      reason: "no-status",
    });
    expect(await stored(t.id)).toMatchObject({ version: 0, visibility: "INTERNAL" });
    expect(await approvals(t.id)).toEqual([]);
  });

  it("finds the status by role, not by name", async () => {
    const { a } = await world();
    await db.taskStatus.update({
      where: { workspaceId_name: { workspaceId: a.admin.workspaceId, name: "Waiting for client" } },
      data: { name: "With the client" },
    });
    const t = await task(a, a.neha);
    expect(
      await sendToClient(a.admin, t.key, await latestId(t.id), db),
    ).toMatchObject({ status: "ok", name: "With the client" });
  });
});

describe("the database's own rules", () => {
  it("allows one PENDING request on a task and refuses a second", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    const deliverableId = await latestId(t.id);
    const request = () =>
      db.approval.create({
        data: {
          workspaceId: a.admin.workspaceId,
          taskId: t.id,
          deliverableId,
          requestedById: a.admin.membershipId,
        },
      });
    await request();
    await expect(request()).rejects.toThrow();
    expect(await approvals(t.id)).toHaveLength(1);
  });

  it("refuses a SUPERSEDED request that names a decider", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    await expect(
      db.approval.create({
        data: {
          workspaceId: a.admin.workspaceId,
          taskId: t.id,
          deliverableId: await latestId(t.id),
          requestedById: a.admin.membershipId,
          status: "SUPERSEDED",
          decidedById: a.admin.membershipId,
        },
      }),
    ).rejects.toThrow();
  });

  it("gives every default workspace one CLIENT_REVIEW status in the Waiting category", async () => {
    const { a, b } = await world();
    for (const w of [a, b]) {
      const rows = await db.taskStatus.findMany({
        where: { workspaceId: w.admin.workspaceId, role: "CLIENT_REVIEW" },
      });
      expect(rows.map((r) => [r.name, r.category])).toEqual([["Waiting for client", "WAITING"]]);
    }
  });

  it("will not remove the last CLIENT_REVIEW status", async () => {
    const { a } = await world();
    const settings = await import("../../src/server/work/status-settings");
    const current = (await settings.getStatusSettings(a.admin, db))!;
    const waiting = current.statuses.find((s) => s.role === "CLIENT_REVIEW")!;
    // Another status in its category exists only after one is added.
    await settings.addStatus(a.admin, current.revision, { name: "On hold", category: "WAITING" }, db);
    const next = (await settings.getStatusSettings(a.admin, db))!;
    expect(
      await removeStatus(a.admin, next.revision, waiting.id, null, db),
    ).toEqual({ status: "last-with-role", role: "CLIENT_REVIEW" });
  });
});

describe("withdrawApproval", () => {
  async function sent(w: World, from = "In progress") {
    const t = await task(w, w.neha, { status: from, versions: 2 });
    await sendToClient(w.arjun, t.key, await latestId(t.id), db);
    const [approval] = await approvals(t.id);
    return { ...t, approvalId: approval.id };
  }

  it("closes the request, keeps the task Shared and returns the task to its earlier status", async () => {
    const { a } = await world();
    const t = await sent(a, "Not started");
    // A different Admin or Manager than the sender may withdraw.
    expect(await withdrawApproval(a.admin, t.key, t.approvalId, db)).toEqual({
      status: "ok",
      name: "Not started",
    });
    expect(await stored(t.id)).toMatchObject({
      visibility: "SHARED",
      status: { name: "Not started" },
    });
    const [approval] = await approvals(t.id);
    expect(approval).toMatchObject({
      status: "SUPERSEDED",
      decidedById: null,
      decidedAt: null,
      note: null,
    });
    expect((await log(t.id)).slice(-2)).toEqual([
      ["status", "Waiting for client", "Not started"],
      ["approval", null, "withdrawn:2"],
    ]);
    // The version stays shared: staff cannot remove a shared version.
    expect(
      await db.deliverable.count({ where: { taskId: t.id, sharedAt: { not: null } } }),
    ).toBe(1);
  });

  it("denies a Member, a Guest, an unassigned Manager and a client user, changing nothing", async () => {
    const { a } = await world();
    const t = await sent(a);
    for (const actor of [a.neha, a.farah, a.rahul, a.anita]) {
      expect(await withdrawApproval(actor, t.key, t.approvalId, db), actor.role).toEqual({
        status: "denied",
      });
    }
    expect((await approvals(t.id))[0].status).toBe("PENDING");
  });

  it("says 'changed' when the request is no longer waiting, and for another request's id", async () => {
    const { a } = await world();
    const t = await sent(a);
    expect(await withdrawApproval(a.admin, t.key, randomUUID(), db)).toEqual({ status: "changed" });
    expect(await withdrawApproval(a.arjun, t.key, t.approvalId, db)).toMatchObject({ status: "ok" });
    expect(await withdrawApproval(a.admin, t.key, t.approvalId, db)).toEqual({ status: "changed" });
    expect((await log(t.id)).filter(([f]) => f === "approval")).toHaveLength(2);
  });

  it("lets only one of two withdrawals at once win", async () => {
    const { a } = await world();
    const t = await sent(a);
    const results = await Promise.all([
      withdrawApproval(a.admin, t.key, t.approvalId, db),
      withdrawApproval(a.arjun, t.key, t.approvalId, db),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["changed", "ok"]);
    expect((await log(t.id)).filter(([f]) => f === "approval")).toHaveLength(2);
  });

  it("does not move a task that someone has moved on from the client-review status", async () => {
    const { a } = await world();
    const t = await sent(a);
    await db.task.update({
      where: { id: t.id },
      data: { statusId: a.id("Parked"), version: { increment: 1 } },
    });
    expect(await withdrawApproval(a.admin, t.key, t.approvalId, db)).toEqual({
      status: "ok",
      name: null,
    });
    expect((await stored(t.id)).status.name).toBe("Parked");
  });

  it("falls back to an active status when the earlier one was removed", async () => {
    const { a } = await world();
    const t = await sent(a, "Not started");
    await db.task.updateMany({ where: { statusId: a.id("Not started") }, data: { statusId: a.id("Parked") } });
    await db.taskStatus.delete({ where: { id: a.id("Not started") } });
    expect(await withdrawApproval(a.admin, t.key, t.approvalId, db)).toEqual({
      status: "ok",
      name: "In progress",
    });
  });

  it("allows sending again, and the old request stays closed", async () => {
    const { a } = await world();
    const t = await sent(a);
    await withdrawApproval(a.admin, t.key, t.approvalId, db);
    const id = await addVersion(a, t.id, a.neha, 3);
    expect(await sendToClient(a.admin, t.key, id, db)).toMatchObject({ status: "ok", version: 3 });
    expect((await approvals(t.id)).map((x) => x.status)).toEqual(["SUPERSEDED", "PENDING"]);
    const page = await getHistory(a.admin, t.key, undefined, db);
    expect(page!.entries.map((e) => e.what.join(""))).toContain(
      "withdrew the approval request (version 2)",
    );
  });
});

describe("the panel the page is drawn from", () => {
  it("offers the control and its blocks to an Admin or assigned Manager only", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    const admin = await getClientApproval(a.admin, t.key, db);
    expect(admin).toMatchObject({
      mayAct: true,
      block: null,
      waitingName: "Waiting for client",
      recipients: [
        { name: "Anita Rao", whatsapp: false },
        { name: "Karan Malhotra", whatsapp: false },
      ],
      latestRequestId: null,
      latest: { version: 1 },
    });
    expect((await getClientApproval(a.arjun, t.key, db))?.mayAct).toBe(true);
    // A Member who owns it can read, not act, and learns no client user names.
    expect(await getClientApproval(a.neha, t.key, db)).toMatchObject({
      mayAct: false,
      block: null,
      recipients: [],
    });
    expect(await getClientApproval(a.rahul, t.key, db)).toBeNull();
    expect(await getClientApproval(a.anita, t.key, db)).toBeNull();
  });

  it("shows a pending request read-only to the owner, with who sent it and since when", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    await sendToClient(a.arjun, t.key, await latestId(t.id), db);
    const owner = await getClientApproval(a.neha, t.key, db);
    expect(owner?.mayAct).toBe(false);
    expect(owner?.pending).toMatchObject({
      version: 1,
      sentBy: "Arjun Mehta",
      sentOn: localWeekdayDay(new Date()),
      returnsTo: "In progress",
    });
    const admin = await getClientApproval(a.admin, t.key, db);
    expect(admin?.block).toBe("pending");
  });
});

describe("the edit form and Internal", () => {
  async function details(w: World, key: string, id: string) {
    const form = await getTaskEdit(w.admin, key, db);
    if (form?.status !== "ok") throw new Error("no form");
    return { version: form.version, values: form.values, id };
  }

  it("blocks switching to Internal while a request waits, saving nothing", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    await sendToClient(a.admin, t.key, await latestId(t.id), db);
    const form = await details(a, t.key, t.id);
    const before = await log(t.id);
    expect(
      await updateTask(a.admin, t.key, form.version, { ...form.values, title: "Renamed", visibility: "INTERNAL" }, db),
    ).toEqual({
      status: "invalid",
      errors: { visibility: "Withdraw the approval request first." },
    });
    expect(await stored(t.id)).toMatchObject({ visibility: "SHARED" });
    expect((await db.task.findUniqueOrThrow({ where: { id: t.id } })).title).not.toBe("Renamed");
    expect(await log(t.id)).toEqual(before);
    const edit = await getTaskEdit(a.admin, t.key, db);
    expect(edit).toMatchObject({ awaitingVersion: 1 });
  });

  it("still saves other fields while a request waits", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    await sendToClient(a.admin, t.key, await latestId(t.id), db);
    const form = await details(a, t.key, t.id);
    expect(
      await updateTask(a.admin, t.key, form.version, { ...form.values, title: "Renamed" }, db),
    ).toEqual({ status: "ok" });
  });

  it("allows Internal again after withdrawing, and with no request it only warns in the form", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    await sendToClient(a.admin, t.key, await latestId(t.id), db);
    const [approval] = await approvals(t.id);
    await withdrawApproval(a.admin, t.key, approval.id, db);
    const form = await details(a, t.key, t.id);
    expect(await getTaskEdit(a.admin, t.key, db)).toMatchObject({ awaitingVersion: null });
    expect(
      await updateTask(a.admin, t.key, form.version, { ...form.values, visibility: "INTERNAL" }, db),
    ).toEqual({ status: "ok" });
    expect(await stored(t.id)).toMatchObject({ visibility: "INTERNAL" });
  });

  it("does not block a Shared task that was never sent", async () => {
    const { a } = await world();
    const t = await task(a, a.neha, { visibility: "SHARED" });
    const form = await details(a, t.key, t.id);
    expect(
      await updateTask(a.admin, t.key, form.version, { ...form.values, visibility: "INTERNAL" }, db),
    ).toEqual({ status: "ok" });
  });
});

describe("what the client sees", () => {
  it("reads the status as Awaiting your approval only while the request waits", async () => {
    const { a } = await world();
    const t = await task(a, a.neha, { versions: 2 });
    expect((await getPortalTask(a.anita, t.key, db))).toBeNull();
    await sendToClient(a.admin, t.key, await latestId(t.id), db);
    expect(await getPortalTask(a.anita, t.key, db)).toMatchObject({
      status: "Awaiting your approval",
      category: "WAITING",
    });
    const projects = await getPortalProjects(a.karan, db);
    expect(projects?.[0].tasks.map((x) => [x.key, x.status])).toEqual([
      [t.key, "Awaiting your approval"],
    ]);
    const [approval] = await approvals(t.id);
    await withdrawApproval(a.admin, t.key, approval.id, db);
    // Shared still, but no longer waiting: its own name, back in its old status.
    expect(await getPortalTask(a.anita, t.key, db)).toMatchObject({ status: "In progress" });
    await db.task.update({ where: { id: t.id }, data: { statusId: a.id("Waiting for client") } });
    expect(await getPortalTask(a.anita, t.key, db)).toMatchObject({ status: "Waiting for client" });
  });

  it("shows the sent version, and only that one, as awaiting a decision", async () => {
    const { a } = await world();
    const t = await task(a, a.neha, { versions: 3 });
    await sendToClient(a.admin, t.key, await latestId(t.id), db);
    const { versions } = (await getPortalDeliverable(a.anita, t.key, db))!;
    expect(versions.map((v) => [v.version, v.decision?.status])).toEqual([[3, "pending"]]);
  });

  it("shows nothing of it to another company's client user", async () => {
    const { a } = await world();
    const t = await task(a, a.neha);
    await sendToClient(a.admin, t.key, await latestId(t.id), db);
    expect(await getPortalTask(a.other, t.key, db)).toBeNull();
    expect(await getPortalDeliverable(a.other, t.key, db)).toBeNull();
    expect(await getPortalProjects(a.other, db)).toEqual([]);
  });
});
