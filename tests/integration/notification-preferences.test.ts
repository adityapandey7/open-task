// E07 S59: notification choices against a real database. Saved per person as
// only what differs from the starting settings; the in-app pipeline obeys the
// in-app choice (keeping the once-only record); the other channels are answered
// by resolveChannels; nobody can change another person's, a client user has
// none, and nothing crosses a workspace.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  startingChoices,
  type Choices,
  type NotificationChannelKind,
  type PreferenceEvent,
} from "../../src/lib/notification-prefs";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { resolveChannels } from "../../src/server/notify";
import { decidePortalApproval } from "../../src/server/portal/write";
import type { WorkActor } from "../../src/server/work/actor";
import { sendToClient } from "../../src/server/work/client-approval";
import { postComment } from "../../src/server/work/comments";
import {
  getOwnPreferences,
  saveOwnPreferences,
} from "../../src/server/work/notification-preferences";
import {
  getNotificationPage,
  getUnreadCount,
  openNotification,
  readAllNotifications,
  readNotification,
} from "../../src/server/work/notifications";
import { createTask } from "../../src/server/work/tasks";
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
  clientId: string | null = null,
): Promise<WorkActor> {
  const user = await db.user.create({
    data: { email: `${hex()}@example.test`, name: `The ${role} ${hex()}` },
  });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId },
  });
  return { workspaceId, membershipId: id, role, clientId };
}

async function build(seeded: { workspaceId: string; membershipId: string }) {
  const { workspaceId } = seeded;
  const admin: WorkActor = { ...seeded, role: "ADMIN" };
  const neha = await person(workspaceId, "MEMBER");
  const ravi = await person(workspaceId, "MEMBER");
  const manager = await person(workspaceId, "MANAGER");
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create(`Acme ${hex()}`);
  await data.clients.addManagers(acme.id, [manager.membershipId]);
  const anita = await person(workspaceId, "CLIENT", acme.id);
  return { admin, neha, ravi, manager, anita, acme, data };
}
type World = Awaited<ReturnType<typeof build>>;

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

/** The starting settings with some choices changed. */
function choices(
  ...changes: [PreferenceEvent, NotificationChannelKind, boolean][]
): Choices {
  const next = startingChoices();
  for (const [event, channel, enabled] of changes) next[event][channel] = enabled;
  return next;
}

const stored = (who: WorkActor) =>
  db.notificationPreference.findMany({
    where: { workspaceId: who.workspaceId, membershipId: who.membershipId },
    select: { event: true, channel: true, enabled: true },
    orderBy: [{ event: "asc" }, { channel: "asc" }],
  });

async function make(w: World, owner: WorkActor) {
  const made = await createTask(
    w.admin,
    {
      title: `Task ${hex()}`,
      description: "",
      clientId: w.acme.id,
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
  const row = await db.task.findFirstOrThrow({
    where: { workspaceId: w.admin.workspaceId, number: Number(made.key.slice(2)) },
  });
  return { key: made.key, id: row.id };
}

const rowsFor = (who: WorkActor, taskId: string) =>
  db.notification.findMany({
    where: { workspaceId: who.workspaceId, recipientId: who.membershipId, taskId },
  });

const inbox = async (who: WorkActor) =>
  (await getNotificationPage(who, "1", NOW, db))!;

describe("saving choices", () => {
  it("starts from the defaults and stores only what differs", async () => {
    const { a } = await world();
    expect(await getOwnPreferences(a.neha, db)).toEqual(startingChoices());
    expect(await stored(a.neha)).toEqual([]);

    const wanted = choices(["ASSIGNED", "EMAIL", false], ["DAILY_DIGEST", "WHATSAPP", true]);
    expect(await saveOwnPreferences(a.neha, wanted, db)).toEqual({ status: "ok", choices: wanted });
    expect(await getOwnPreferences(a.neha, db)).toEqual(wanted);
    expect(await stored(a.neha)).toEqual([
      { event: "ASSIGNED", channel: "EMAIL", enabled: false },
      { event: "DAILY_DIGEST", channel: "WHATSAPP", enabled: true },
    ]);

    // Back to the start leaves nothing stored.
    await saveOwnPreferences(a.neha, startingChoices(), db);
    expect(await stored(a.neha)).toEqual([]);
  });

  it("refuses anything but a whole set, saving nothing", async () => {
    const { a } = await world();
    await saveOwnPreferences(a.neha, choices(["MENTIONED", "EMAIL", false]), db);
    expect(await saveOwnPreferences(a.neha, { ASSIGNED: {} }, db)).toEqual({ status: "invalid" });
    expect(await stored(a.neha)).toEqual([{ event: "MENTIONED", channel: "EMAIL", enabled: false }]);
  });

  it("keeps one of two saves made at once, never a mix", async () => {
    const { a } = await world();
    const one = choices(["ASSIGNED", "IN_APP", false], ["ASSIGNED", "EMAIL", false]);
    const two = choices(["MENTIONED", "IN_APP", false], ["ASSIGNED", "EMAIL", false]);
    await Promise.all([
      saveOwnPreferences(a.neha, one, db),
      saveOwnPreferences(a.neha, two, db),
    ]);
    expect([one, two]).toContainEqual(await getOwnPreferences(a.neha, db));
  });

  it("changes only the person saving: nobody else's, in either workspace", async () => {
    const { a, b } = await world();
    const neha = choices(["ASSIGNED", "IN_APP", false]);
    await saveOwnPreferences(a.neha, neha, db);
    // An Admin's save is their own, even with someone else's id smuggled in.
    await saveOwnPreferences(
      a.admin,
      { ...choices(["MENTIONED", "EMAIL", false]), membershipId: a.neha.membershipId },
      db,
    );
    expect(await getOwnPreferences(a.neha, db)).toEqual(neha);
    expect(await getOwnPreferences(a.ravi, db)).toEqual(startingChoices());
    expect(await getOwnPreferences(b.neha, db)).toEqual(startingChoices());

    // A membership of one workspace means nothing in another: nothing is
    // written for it, and the database refuses the pair.
    await expect(
      saveOwnPreferences({ ...b.admin, membershipId: a.neha.membershipId }, startingChoices(), db),
    ).resolves.toMatchObject({ status: "ok" });
    expect(await getOwnPreferences(a.neha, db)).toEqual(neha);
    await expect(
      saveOwnPreferences({ ...b.admin, membershipId: a.neha.membershipId }, neha, db),
    ).rejects.toThrow();
    expect(await stored(a.neha)).toEqual([{ event: "ASSIGNED", channel: "IN_APP", enabled: false }]);
  });

  it("gives a client user none, to read or to save", async () => {
    const { a } = await world();
    expect(await getOwnPreferences(a.anita, db)).toBeNull();
    expect(await saveOwnPreferences(a.anita, choices(["ASSIGNED", "EMAIL", false]), db)).toBeNull();
    expect(await stored(a.anita)).toEqual([]);
  });
});

describe("the in-app choice", () => {
  it("keeps an assignment out of the inbox when off, and only for that person", async () => {
    const { a } = await world();
    await saveOwnPreferences(a.neha, choices(["ASSIGNED", "IN_APP", false]), db);
    const hers = await make(a, a.neha);
    const his = await make(a, a.ravi);

    expect(await getUnreadCount(a.neha, db)).toBe(0);
    expect(await inbox(a.neha)).toMatchObject({ total: 0, unread: 0, items: [] });
    expect(await getUnreadCount(a.ravi, db)).toBe(1);
    expect((await inbox(a.ravi)).items[0].detail!.key).toBe(his.key);

    // The row is still the once-only record, and nothing of the inbox reaches it.
    const [row] = await rowsFor(a.neha, hers.id);
    expect(row.inApp).toBe(false);
    expect(await readNotification(a.neha, row.id, NOW, db)).toBe(false);
    expect(await openNotification(a.neha, row.id, NOW, db)).toEqual({ status: "no-access" });
    expect(await readAllNotifications(a.neha, NOW, db)).toBe(0);
    expect((await rowsFor(a.neha, hers.id))[0].readAt).toBeNull();
  });

  it("applies from the next event on, not to what is already there", async () => {
    const { a } = await world();
    const first = await make(a, a.neha);
    await saveOwnPreferences(a.neha, choices(["ASSIGNED", "IN_APP", false]), db);
    await make(a, a.neha);
    expect((await inbox(a.neha)).items.map((item) => item.detail!.key)).toEqual([first.key]);

    await saveOwnPreferences(a.neha, startingChoices(), db);
    const third = await make(a, a.neha);
    expect((await inbox(a.neha)).items.map((item) => item.detail!.key)).toEqual([
      third.key,
      first.key,
    ]);
  });

  it("is obeyed for a mention, and does not turn off the other events", async () => {
    const { a } = await world();
    await saveOwnPreferences(a.neha, choices(["MENTIONED", "IN_APP", false]), db);
    const task = await make(a, a.neha);
    const { user } = await db.membership.findUniqueOrThrow({
      where: { id: a.neha.membershipId },
      select: { user: { select: { name: true } } },
    });
    const posted = await postComment(
      a.admin,
      task.key,
      {
        body: `Please look @${user.name}`,
        visibility: "INTERNAL",
        mentions: [a.neha.membershipId],
      },
      db,
    );
    expect(posted).toMatchObject({ status: "ok" });
    const rows = await rowsFor(a.neha, task.id);
    expect(rows.map((row) => [row.event, row.inApp]).sort()).toEqual([
      ["ASSIGNED", true],
      ["MENTIONED", false],
    ]);
    expect(await getUnreadCount(a.neha, db)).toBe(1);
  });

  it("is obeyed for an approval decision", async () => {
    const { a } = await world();
    await saveOwnPreferences(a.neha, choices(["APPROVAL_DECIDED", "IN_APP", false]), db);
    const task = await make(a, a.neha);
    const version = await db.deliverable.create({
      data: {
        workspaceId: a.admin.workspaceId,
        taskId: task.id,
        addedById: a.neha.membershipId,
        kind: "LINK",
        url: "https://example.com/work-v1",
        version: 1,
      },
    });
    expect(await sendToClient(a.admin, task.key, version.id, db)).toMatchObject({ status: "ok" });
    const approval = await db.approval.findFirstOrThrow({
      where: { taskId: task.id, status: "PENDING" },
    });
    expect(
      await decidePortalApproval(a.anita, task.key, approval.id, { decision: "approve" }, db),
    ).toMatchObject({ status: "ok" });
    const rows = await rowsFor(a.neha, task.id);
    expect(rows.find((row) => row.event === "APPROVAL_DECIDED")!.inApp).toBe(false);
    expect((await inbox(a.neha)).items.map((item) => item.detail!.kind)).toEqual(["assigned"]);
  });
});

describe("the channels a sender is told", () => {
  it("answers each person from their own choices, the defaults for the rest", async () => {
    const { a, b } = await world();
    await saveOwnPreferences(
      a.neha,
      choices(["MENTIONED", "EMAIL", false], ["MENTIONED", "WHATSAPP", true], ["DAILY_DIGEST", "IN_APP", false]),
      db,
    );
    const ids = [a.neha.membershipId, a.ravi.membershipId];
    const mention = await resolveChannels(a.data, ids, "MENTIONED");
    expect(mention.get(a.neha.membershipId)).toEqual({ IN_APP: true, EMAIL: false, WHATSAPP: true });
    expect(mention.get(a.ravi.membershipId)).toEqual({ IN_APP: true, EMAIL: true, WHATSAPP: false });
    expect((await resolveChannels(a.data, ids, "DAILY_DIGEST")).get(a.neha.membershipId)).toEqual({
      IN_APP: false,
      EMAIL: true,
      WHATSAPP: false,
    });
    // Overdue alerts are not a choice.
    expect((await resolveChannels(a.data, ids, "OVERDUE_OWNER")).get(a.neha.membershipId)).toEqual({
      IN_APP: true,
      EMAIL: true,
      WHATSAPP: true,
    });
    // Another workspace cannot read them: it sees the starting settings.
    expect(
      (await resolveChannels(b.data, [a.neha.membershipId], "MENTIONED")).get(a.neha.membershipId),
    ).toEqual({ IN_APP: true, EMAIL: true, WHATSAPP: false });
  });
});
