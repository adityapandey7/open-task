// E07 S58: in-app notifications against a real database. The three events notify
// from inside the action's own transaction (assignment in create, update, bulk
// and split; a mention in a comment; an approval decision, whoever decides),
// never for the person's own action and never for any other change. The inbox
// shows only the viewer's own rows and, once they lose a task, nothing about it.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { decidePortalApproval } from "../../src/server/portal/write";
import type { WorkActor } from "../../src/server/work/actor";
import { bulkUpdate } from "../../src/server/work/bulk";
import { decideApproval, sendToClient } from "../../src/server/work/client-approval";
import { postComment } from "../../src/server/work/comments";
import {
  getNotificationPage,
  getPanel,
  getUnreadCount,
  openNotification,
  readAllNotifications,
  readNotification,
} from "../../src/server/work/notifications";
import { createForAllClients } from "../../src/server/work/split";
import { workspaceStatuses } from "../../src/server/work/statuses";
import {
  applyFields,
  createTask,
  holdVisibleTask,
  updateTask,
} from "../../src/server/work/tasks";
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

const hex = () => randomBytes(8).toString("hex");
const NOW = new Date();

async function person(
  workspaceId: string,
  role: WorkActor["role"],
  name: string,
  clientId: string | null = null,
): Promise<WorkActor> {
  const user = await db.user.create({
    data: { email: `${hex()}@example.test`, name },
  });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId },
  });
  return { workspaceId, membershipId: id, role, clientId };
}

async function build(seeded: { workspaceId: string; membershipId: string }) {
  const { workspaceId } = seeded;
  const tag = hex();
  const admin: WorkActor = { ...seeded, role: "ADMIN" };
  const arjun = await person(workspaceId, "MANAGER", `Arjun ${tag}`);
  const neha = await person(workspaceId, "MEMBER", `Neha ${tag}`);
  const ravi = await person(workspaceId, "MEMBER", `Ravi ${tag}`);
  const farah = await person(workspaceId, "GUEST", `Farah ${tag}`);
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create(`Acme ${tag}`);
  await data.clients.addManagers(acme.id, [arjun.membershipId]);
  const northstar = await data.clients.create(`Northstar ${tag}`);
  const anita = await person(workspaceId, "CLIENT", `Anita ${tag}`, acme.id);
  const statuses = await workspaceStatuses(data);
  const id = (name: string) => statuses.find((s) => s.name === name)!.id;
  return { admin, arjun, neha, ravi, farah, acme, northstar, anita, data, id, tag };
}
type World = Awaited<ReturnType<typeof build>>;

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

/** A task created through the real action; `owner` defaults to the creator. */
async function make(
  w: World,
  options: { by?: WorkActor; owner?: WorkActor; client?: { id: string } | null } = {},
) {
  const by = options.by ?? w.admin;
  const title = `Task ${hex()}`;
  const made = await createTask(
    by,
    {
      title,
      description: "",
      clientId: options.client === null ? "" : (options.client ?? w.acme).id,
      projectId: "",
      ownerId: (options.owner ?? by).membershipId,
      statusId: "",
      priority: "MEDIUM",
      startDate: "",
      dueDate: "",
    },
    db,
  );
  if (made.status !== "ok") throw new Error(JSON.stringify(made));
  const row = await db.task.findFirstOrThrow({
    where: { workspaceId: by.workspaceId, number: Number(made.key.slice(2)) },
  });
  return { key: made.key, id: row.id, title };
}

const rowsFor = (who: WorkActor, taskId?: string) =>
  db.notification.findMany({
    where: {
      workspaceId: who.workspaceId,
      recipientId: who.membershipId,
      ...(taskId ? { taskId } : {}),
    },
    orderBy: { createdAt: "asc" },
  });

const version = async (taskId: string) =>
  (await db.task.findUniqueOrThrow({ where: { id: taskId } })).version;

describe("assignment", () => {
  it("tells the new owner of a task created for them, inside the create", async () => {
    const { a } = await world();
    const t = await make(a, { owner: a.neha });
    const rows = await rowsFor(a.neha);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      event: "ASSIGNED",
      taskId: t.id,
      actorId: a.admin.membershipId,
      readAt: null,
      dedupeKey: `assign:${t.id}:${a.neha.membershipId}:0`,
    });
  });

  it("does not tell you about your own action, on create or on a reassignment to yourself", async () => {
    const { a } = await world();
    const mine = await make(a, { by: a.neha, owner: a.neha, client: null });
    expect(await rowsFor(a.neha)).toEqual([]);
    // Taking over a task someone else owns is your own action too.
    const theirs = await make(a, { owner: a.ravi });
    expect(
      await updateTask(a.admin, theirs.key, 0, { ownerId: a.admin.membershipId }, db),
    ).toEqual({ status: "ok" });
    expect(await rowsFor(a.admin)).toEqual([]);
    expect(mine.id).not.toBe(theirs.id);
  });

  it("tells a new owner on update, once, and the previous owner nothing", async () => {
    const { a } = await world();
    const t = await make(a, { owner: a.neha });
    expect(await updateTask(a.admin, t.key, 0, { ownerId: a.ravi.membershipId }, db)).toEqual({
      status: "ok",
    });
    const rows = await rowsFor(a.ravi);
    expect(rows).toHaveLength(1);
    expect(rows[0].dedupeKey).toBe(`assign:${t.id}:${a.ravi.membershipId}:1`);
    // Neha has only the first assignment.
    expect(await rowsFor(a.neha, t.id)).toHaveLength(1);
  });

  it("is a new notice when it is given to the same person again later", async () => {
    const { a } = await world();
    const t = await make(a, { owner: a.neha });
    await updateTask(a.admin, t.key, 0, { ownerId: a.ravi.membershipId }, db);
    await updateTask(a.admin, t.key, 1, { ownerId: a.neha.membershipId }, db);
    const rows = await rowsFor(a.neha, t.id);
    expect(rows.map((row) => row.dedupeKey)).toEqual([
      `assign:${t.id}:${a.neha.membershipId}:0`,
      `assign:${t.id}:${a.neha.membershipId}:2`,
    ]);
  });

  it("is never stored by a change that is not an assignment", async () => {
    const { a } = await world();
    const t = await make(a, { owner: a.neha });
    const before = await db.notification.count({ where: { workspaceId: a.admin.workspaceId } });
    expect(
      await updateTask(
        a.admin,
        t.key,
        0,
        { title: `Renamed ${hex()}`, priority: "HIGH", dueDate: "2026-12-30" },
        db,
      ),
    ).toEqual({ status: "ok" });
    await postComment(a.admin, t.key, { body: "A plain comment", visibility: "INTERNAL", mentions: [] }, db);
    expect(
      await db.notification.count({ where: { workspaceId: a.admin.workspaceId } }),
    ).toBe(before);
  });

  it("is not stored when the action is rolled back", async () => {
    const { a } = await world();
    const t = await make(a, { owner: a.neha });
    const before = await rowsFor(a.ravi);
    await expect(
      forWorkspace(a.admin, db).transaction(async (tx) => {
        const held = await holdVisibleTask(a.admin, Number(t.key.slice(2)), tx);
        await applyFields(a.admin, held!.task, { ownerId: a.ravi.membershipId }, tx);
        // Inside the same transaction the row is there...
        expect(
          await tx.notifications.counts(a.ravi.membershipId, 100),
        ).toMatchObject({ total: before.length + 1 });
        throw new Error("rolled back");
      }),
    ).rejects.toThrow("rolled back");
    // ...and gone with it.
    expect(await rowsFor(a.ravi)).toEqual(before);
    expect((await db.task.findUniqueOrThrow({ where: { id: t.id } })).ownerId).toBe(
      a.neha.membershipId,
    );
  });

  it("tells each owner of a bulk reassignment, and no one for a task that already was theirs", async () => {
    const { a } = await world();
    const one = await make(a, { owner: a.neha });
    const two = await make(a, { owner: a.ravi });
    const result = await bulkUpdate(
      a.admin,
      [
        { key: one.key, version: 0 },
        { key: two.key, version: 0 },
      ],
      { kind: "assignee", ownerId: a.ravi.membershipId },
      {},
      db,
    );
    expect(result).toMatchObject({ status: "ok" });
    const mine = await rowsFor(a.ravi);
    // Ravi: the one he already owned (created for him) and the one he was given.
    expect(mine.map((row) => row.taskId).sort()).toEqual([one.id, two.id].sort());
    expect(await rowsFor(a.ravi, two.id)).toHaveLength(1);
    expect((await rowsFor(a.ravi, one.id))[0].dedupeKey).toBe(
      `assign:${one.id}:${a.ravi.membershipId}:1`,
    );
  });

  it("tells the owner of every copy of a task made for all clients, once each", async () => {
    const { a } = await world();
    const request = randomBytes(16).toString("hex");
    const input = {
      title: `Everyone ${hex()}`,
      description: "",
      ownerId: a.neha.membershipId,
      statusId: "",
      priority: "MEDIUM",
      startDate: "",
      dueDate: "",
    };
    const ids = [a.acme.id, a.northstar.id];
    expect(await createForAllClients(a.admin, input, ids, request, db)).toEqual({ status: "ok" });
    const rows = await rowsFor(a.neha);
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row.taskId)).size).toBe(2);
    expect(rows.every((row) => row.actorId === a.admin.membershipId)).toBe(true);
    // The same request again makes no copies and notifies no one more.
    await createForAllClients(a.admin, input, ids, request, db);
    expect(await rowsFor(a.neha)).toHaveLength(2);
  });

  it("tells a Guest who is given a task: a Guest owner sees their own task", async () => {
    const { a } = await world();
    const t = await make(a, { owner: a.farah });
    expect(await rowsFor(a.farah, t.id)).toHaveLength(1);
  });
});

describe("mention", () => {
  async function watching(w: World, who: WorkActor, taskId: string) {
    await db.taskWatcher.create({
      data: { workspaceId: w.admin.workspaceId, taskId, membershipId: who.membershipId },
    });
  }

  it("tells a person named in a comment they may read, with the comment's key", async () => {
    const { a } = await world();
    const t = await make(a, { owner: a.neha });
    await watching(a, a.ravi, t.id);
    const body = `Hello @${await nameOf(a.ravi)}, please check`;
    const posted = await postComment(
      a.admin,
      t.key,
      { body, visibility: "INTERNAL", mentions: [a.ravi.membershipId] },
      db,
    );
    expect(posted.status).toBe("ok");
    const rows = (await rowsFor(a.ravi, t.id)).filter((row) => row.event === "MENTIONED");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorId: a.admin.membershipId,
      dedupeKey: `mention:${(posted as { comment: { id: string } }).comment.id}:${a.ravi.membershipId}`,
    });
  });

  it("does not tell the author, and a plain comment tells nobody", async () => {
    const { a } = await world();
    const t = await make(a, { owner: a.neha });
    const before = await db.notification.count({ where: { workspaceId: a.admin.workspaceId } });
    // Mentioning yourself is refused, so nothing is posted or stored.
    expect(
      await postComment(
        a.neha,
        t.key,
        { body: `@${await nameOf(a.neha)} note to self`, visibility: "INTERNAL", mentions: [a.neha.membershipId] },
        db,
      ),
    ).toMatchObject({ status: "mention" });
    expect(
      await postComment(a.neha, t.key, { body: "Just a note", visibility: "INTERNAL", mentions: [] }, db),
    ).toMatchObject({ status: "ok" });
    expect(await db.notification.count({ where: { workspaceId: a.admin.workspaceId } })).toBe(before);
  });

  it("stores nothing for someone who cannot see the task, and posts nothing", async () => {
    const { a } = await world();
    const t = await make(a, { owner: a.neha });
    const before = await db.notification.count({ where: { workspaceId: a.admin.workspaceId } });
    const comments = await db.comment.count({ where: { taskId: t.id } });
    expect(
      await postComment(
        a.admin,
        t.key,
        { body: `@${await nameOf(a.ravi)} look`, visibility: "INTERNAL", mentions: [a.ravi.membershipId] },
        db,
      ),
    ).toMatchObject({ status: "mention", id: a.ravi.membershipId });
    expect(await db.comment.count({ where: { taskId: t.id } })).toBe(comments);
    expect(await db.notification.count({ where: { workspaceId: a.admin.workspaceId } })).toBe(before);
  });

  it("leaves out a deactivated person and a Client, even if the pipeline is asked", async () => {
    const { a } = await world();
    const t = await make(a, { owner: a.neha });
    const gone = await person(a.admin.workspaceId, "MEMBER", `Gone ${hex()}`);
    await watching(a, gone, t.id);
    await db.membership.update({ where: { id: gone.membershipId }, data: { deactivatedAt: new Date() } });
    const { notifyMentioned } = await import("../../src/server/notify/events");
    const result = await forWorkspace(a.admin, db).transaction((tx) =>
      notifyMentioned(tx, {
        taskId: t.id,
        commentId: randomUUID(),
        actorId: a.admin.membershipId,
        mentionIds: [gone.membershipId, a.anita.membershipId],
        visibility: "SHARED",
        body: "Please look at this.",
      }),
    );
    expect(result.stored).toBe(0);
    expect(result.skipped.map((one) => one.reason).sort()).toEqual(["client", "deactivated"]);
  });

  it("does not tell someone who may see the task but not an Internal comment", async () => {
    const { a } = await world();
    const t = await make(a, { owner: a.neha });
    // A Guest owner sees the task; Guests cannot read Internal comments.
    const guest = a.farah;
    await db.task.update({ where: { id: t.id }, data: { ownerId: guest.membershipId } });
    const { notifyMentioned } = await import("../../src/server/notify/events");
    const asked = (visibility: "INTERNAL" | "SHARED") =>
      forWorkspace(a.admin, db).transaction((tx) =>
        notifyMentioned(tx, {
          taskId: t.id,
          commentId: randomUUID(),
          actorId: a.admin.membershipId,
          mentionIds: [guest.membershipId],
          visibility,
          body: "Please look at this.",
        }),
      );
    const internal = await asked("INTERNAL");
    const shared = await asked("SHARED");
    // Whether a Guest may read Internal comments is the role table's call: the
    // pipeline asks it, and both answers must agree with it.
    const { can } = await import("../../src/server/policy/permissions");
    const mayReadInternal = can({ role: "GUEST" }, "comment.viewInternal", { isTaskOwner: true });
    expect(internal.stored).toBe(mayReadInternal ? 1 : 0);
    expect(shared.stored).toBe(1);
  });
});

async function nameOf(who: WorkActor) {
  const row = await db.membership.findUniqueOrThrow({
    where: { id: who.membershipId },
    select: { user: { select: { name: true } } },
  });
  return row.user.name!;
}

describe("approval decision", () => {
  /** A task owned by `owner` for Acme, sent to the client: a request waits. */
  async function waiting(w: World, owner: WorkActor) {
    const t = await make(w, { owner });
    const row = await db.deliverable.create({
      data: {
        workspaceId: w.admin.workspaceId,
        taskId: t.id,
        addedById: owner.membershipId,
        kind: "LINK",
        url: "https://example.com/work-v1",
        version: 1,
      },
    });
    expect(await sendToClient(w.admin, t.key, row.id, db)).toMatchObject({ status: "ok" });
    const approval = await db.approval.findFirstOrThrow({
      where: { taskId: t.id, status: "PENDING" },
    });
    return { ...t, approvalId: approval.id };
  }

  it("tells the owner when a client approves, and that is not the owner's own action", async () => {
    const { a } = await world();
    const t = await waiting(a, a.neha);
    expect(
      await decidePortalApproval(a.anita, t.key, t.approvalId, { decision: "approve" }, db),
    ).toMatchObject({ status: "ok", result: "approved" });
    const rows = (await rowsFor(a.neha, t.id)).filter((row) => row.event === "APPROVAL_DECIDED");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorId: a.anita.membershipId,
      dedupeKey: `decision:${t.approvalId}`,
    });
    const page = await getNotificationPage(a.neha, "1", NOW, db);
    expect(page!.items.find((item) => item.detail?.key === t.key)!.detail).toMatchObject({
      kind: "approved",
      who: `Anita ${a.tag} (Acme ${a.tag})`,
    });
  });

  it("words a request for changes differently, and tells the owner once", async () => {
    const { a } = await world();
    const t = await waiting(a, a.neha);
    await decidePortalApproval(a.anita, t.key, t.approvalId, { decision: "changes", note: "Fix the prices" }, db);
    // A second answer is refused and stores nothing more.
    expect(
      await decidePortalApproval(a.anita, t.key, t.approvalId, { decision: "approve" }, db),
    ).toMatchObject({ status: "decided" });
    const rows = (await rowsFor(a.neha, t.id)).filter((row) => row.event === "APPROVAL_DECIDED");
    expect(rows).toHaveLength(1);
    const page = await getNotificationPage(a.neha, "1", NOW, db);
    expect(page!.items.find((item) => item.detail?.key === t.key)!.detail?.kind).toBe("changes");
  });

  it("tells the owner when a team member decides for the client, but not when the owner does", async () => {
    const { a } = await world();
    const byManager = await waiting(a, a.neha);
    expect(
      await decideApproval(a.arjun, byManager.key, byManager.approvalId, { decision: "approve" }, db),
    ).toMatchObject({ status: "ok" });
    expect(
      (await rowsFor(a.neha, byManager.id)).filter((row) => row.event === "APPROVAL_DECIDED"),
    ).toHaveLength(1);

    // The Admin owns this one and decides it themselves.
    const own = await waiting(a, a.admin);
    expect(
      await decideApproval(a.admin, own.key, own.approvalId, { decision: "approve" }, db),
    ).toMatchObject({ status: "ok" });
    expect(await rowsFor(a.admin, own.id)).toEqual([]);
  });

  it("stores nothing when the decision is refused", async () => {
    const { a } = await world();
    const t = await waiting(a, a.neha);
    // A note is needed with changes requested.
    expect(
      await decidePortalApproval(a.anita, t.key, t.approvalId, { decision: "changes", note: "" }, db),
    ).toMatchObject({ status: "invalid" });
    expect((await rowsFor(a.neha, t.id)).filter((row) => row.event === "APPROVAL_DECIDED")).toEqual([]);
  });
});

describe("the inbox", () => {
  it("lists the viewer's own newest first, with who, what and which task", async () => {
    const { a } = await world();
    const first = await make(a, { owner: a.neha });
    const second = await make(a, { owner: a.neha });
    const page = (await getNotificationPage(a.neha, "1", NOW, db))!;
    expect(page).toMatchObject({ page: 1, pages: 1, total: 2, unread: 2 });
    expect(page.items.map((item) => item.detail!.key)).toEqual([second.key, first.key]);
    expect(page.items[0].detail).toMatchObject({
      kind: "assigned",
      who: expect.any(String),
      title: second.title,
      client: `Acme ${a.tag}`,
      quote: null,
    });
    expect(page.items[0].unread).toBe(true);
    expect(await getUnreadCount(a.neha, db)).toBe(2);
  });

  it("marks one read, keeps the first reading, and refuses another person's", async () => {
    const { a } = await world();
    const t = await make(a, { owner: a.neha });
    const [row] = await rowsFor(a.neha, t.id);
    const early = new Date("2026-12-12T01:00:00Z");
    expect(await readNotification(a.neha, row.id, early, db)).toBe(true);
    expect(await readNotification(a.neha, row.id, new Date("2026-12-12T02:00:00Z"), db)).toBe(true);
    expect((await db.notification.findUniqueOrThrow({ where: { id: row.id } })).readAt).toEqual(early);
    expect(await getUnreadCount(a.neha, db)).toBe(0);
    // Ravi cannot read or change Neha's.
    expect(await readNotification(a.ravi, row.id, NOW, db)).toBe(false);
    expect(await openNotification(a.ravi, row.id, NOW, db)).toEqual({ status: "no-access" });
    expect(await readNotification(a.ravi, "not-an-id\0", NOW, db)).toBe(false);
  });

  it("marks all of the viewer's own read, not only those on a page", async () => {
    const { a } = await world();
    for (let n = 0; n < 27; n++) await make(a, { owner: a.neha });
    const other = await make(a, { owner: a.ravi });
    expect(await getUnreadCount(a.neha, db)).toBe(27);
    expect(await readAllNotifications(a.neha, NOW, db)).toBe(27);
    expect(await getUnreadCount(a.neha, db)).toBe(0);
    // Ravi's are untouched.
    expect(await getUnreadCount(a.ravi, db)).toBe(1);
    expect(other.id).toBeTruthy();
  });

  it("pages 25 at a time and puts a page past the end on the last one", async () => {
    const { a } = await world();
    for (let n = 0; n < 27; n++) await make(a, { owner: a.neha });
    const first = (await getNotificationPage(a.neha, "1", NOW, db))!;
    const second = (await getNotificationPage(a.neha, "2", NOW, db))!;
    expect([first.items.length, second.items.length]).toEqual([25, 2]);
    expect(first).toMatchObject({ pages: 2, total: 27 });
    expect(new Set([...first.items, ...second.items].map((item) => item.id)).size).toBe(27);
    expect((await getNotificationPage(a.neha, "99", NOW, db))!.page).toBe(2);
    expect((await getNotificationPage(a.neha, "nonsense", NOW, db))!.page).toBe(1);
    expect((await getPanel(a.neha, NOW, db))!.items).toHaveLength(5);
  });

  it("counts unread only up to one past the cap", async () => {
    const { a } = await world();
    const t = await make(a, { owner: a.neha });
    await db.notification.createMany({
      data: Array.from({ length: 105 }, (_, n) => ({
        workspaceId: a.admin.workspaceId,
        recipientId: a.neha.membershipId,
        event: "ASSIGNED" as const,
        taskId: t.id,
        actorId: a.admin.membershipId,
        dedupeKey: `bulk:${n}:${hex()}`,
      })),
    });
    expect(await getUnreadCount(a.neha, db)).toBe(100);
    expect((await getPanel(a.neha, NOW, db))!.unread).toBe(100);
    expect((await getNotificationPage(a.neha, "1", NOW, db))!.total).toBe(106);
  });

  it("keeps two workspaces apart", async () => {
    const { a, b } = await world();
    const t = await make(a, { owner: a.neha });
    const [row] = await rowsFor(a.neha, t.id);
    // Someone in workspace B naming A's membership or notification gets nothing.
    expect(await getNotificationPage({ ...b.admin, membershipId: a.neha.membershipId }, "1", NOW, db)).toMatchObject({
      total: 0,
      items: [],
    });
    expect(await readNotification(b.admin, row.id, NOW, db)).toBe(false);
    expect(await openNotification(b.admin, row.id, NOW, db)).toEqual({ status: "no-access" });
    expect(await readAllNotifications(b.admin, NOW, db)).toBe(0);
    expect((await db.notification.findUniqueOrThrow({ where: { id: row.id } })).readAt).toBeNull();
    expect(await getUnreadCount(b.admin, db)).toBe(0);
  });

  it("shows a Guest no client name", async () => {
    const { a } = await world();
    await make(a, { owner: a.farah });
    const page = (await getNotificationPage(a.farah, "1", NOW, db))!;
    expect(page.items[0].detail).toMatchObject({ client: null });
  });
});

describe("access lost", () => {
  it("shows nothing about a task the person no longer owns, and opens to no task", async () => {
    const { a } = await world();
    const t = await make(a, { owner: a.neha });
    const secret = await make(a, { owner: a.neha });
    await updateTask(a.admin, t.key, 0, { ownerId: a.ravi.membershipId }, db);
    const page = (await getNotificationPage(a.neha, "1", NOW, db))!;
    const lost = page.items.find((item) => item.detail === null)!;
    const kept = page.items.find((item) => item.detail?.key === secret.key)!;
    expect(kept.detail).not.toBeNull();
    // Not a word of it in what is sent to the browser.
    const shown = JSON.stringify(lost);
    for (const text of [t.key, t.title, `Acme ${a.tag}`, `Admin`]) {
      expect(shown).not.toContain(text);
    }
    expect(Object.keys(lost).sort()).toEqual(["detail", "id", "inList", "inPanel", "unread"]);
    // The same in the panel.
    const panel = (await getPanel(a.neha, NOW, db))!;
    expect(JSON.stringify(panel.items.filter((item) => item.detail === null))).not.toContain(t.title);
    // Opening marks it read, and shows no task.
    expect(await openNotification(a.neha, lost.id, NOW, db)).toEqual({ status: "no-access" });
    expect((await db.notification.findUniqueOrThrow({ where: { id: lost.id } })).readAt).not.toBeNull();
    // A task still theirs opens.
    expect(await openNotification(a.neha, kept.id, NOW, db)).toEqual({ status: "task", key: secret.key });
  });

  it("shows the task again once the person can see it again", async () => {
    const { a } = await world();
    const t = await make(a, { owner: a.neha });
    await updateTask(a.admin, t.key, 0, { ownerId: a.ravi.membershipId }, db);
    const [first] = await rowsFor(a.neha, t.id);
    expect(await openNotification(a.neha, first.id, NOW, db)).toEqual({ status: "no-access" });
    await updateTask(a.admin, t.key, 1, { ownerId: a.neha.membershipId }, db);
    expect(await openNotification(a.neha, first.id, NOW, db)).toEqual({ status: "task", key: t.key });
  });

  it("covers a Manager taken off the client", async () => {
    const { a } = await world();
    const t = await make(a, { by: a.arjun, owner: a.admin });
    const { notifyAssigned } = await import("../../src/server/notify/events");
    await forWorkspace(a.admin, db).transaction((tx) =>
      notifyAssigned(tx, { taskId: t.id, ownerId: a.arjun.membershipId, actorId: a.admin.membershipId, version: 7 }),
    );
    expect(((await getPanel(a.arjun, NOW, db))!.items[0]).detail).toMatchObject({ key: t.key });
    await db.clientManager.deleteMany({
      where: { workspaceId: a.admin.workspaceId, membershipId: a.arjun.membershipId },
    });
    // The task is the Admin's, so without the client he can no longer see it.
    expect(((await getPanel(a.arjun, NOW, db))!.items[0]).detail).toBeNull();
  });

  it("does not tell a person of a task they never could see", async () => {
    const { a } = await world();
    const t = await make(a, { owner: a.neha });
    const { notifyAssigned } = await import("../../src/server/notify/events");
    const result = await forWorkspace(a.admin, db).transaction((tx) =>
      notifyAssigned(tx, { taskId: t.id, ownerId: a.ravi.membershipId, actorId: a.admin.membershipId, version: 9 }),
    );
    // The role table is asked after the change: Ravi owns nothing here, so he is not told.
    expect(result).toMatchObject({ stored: 0, skipped: [{ id: a.ravi.membershipId, reason: "cannot-see-task" }] });
  });
});
