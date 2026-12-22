// E09 S71: the template picker's server side against a real database: who may
// read and apply, the Workspace mode notice (one per Admin, dismissed by that
// Admin alone, only when the mode really changed) and its in-app notification.
// Every assertion is on this test's own workspace.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { localWeekdayDay } from "../../src/lib/dates";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import {
  getNotificationPage,
  getPanel,
  openNotification,
} from "../../src/server/work/notifications";
import {
  dismissModeNotice,
  getModeNotice,
  getTemplatePicker,
  showsTemplateHint,
} from "../../src/server/work/template-setup";
import { applyTemplate } from "../../src/server/work/templates";
import { setWorkspaceMode } from "../../src/server/work/workspace-mode";
import { companyFor } from "../support/client-user";
import { seedTwoWorkspaces } from "../support/isolation";
import {
  createMigratedDatabase,
  databaseUrl,
  dropDatabase,
  randomDatabaseName,
} from "../support/test-database";
import {
  TEST_TEMPLATE,
  TEST_TEMPLATE_NO_FIELDS,
} from "../support/test-template";

const configured = inject("configuredDatabaseUrl");
const url = databaseUrl(configured, randomDatabaseName("test"));
const db = createDbClient(url);
beforeAll(() => createMigratedDatabase(url, configured));
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
});

const hex = () => randomBytes(8).toString("hex");
const registry = [TEST_TEMPLATE, TEST_TEMPLATE_NO_FIELDS];
const NOW = new Date("2026-12-18T10:00:00Z");

async function person(
  workspaceId: string,
  role: WorkActor["role"],
  deactivated = false,
) {
  const user = await db.user.create({
    data: { email: `${hex()}@example.test`, name: `P ${role} ${hex()}` },
  });
  const { id } = await db.membership.create({
    data: {
      workspaceId,
      userId: user.id,
      role,
      clientId: await companyFor(db, workspaceId, role),
      deactivatedAt: deactivated ? new Date() : null,
    },
  });
  return { workspaceId, membershipId: id, role } as WorkActor;
}

/**
 * A workspace with two Admins, a deactivated Admin, a Manager and a Member, and
 * (unless `withClient` is false) a Client, whose company makes the workspace
 * hold data.
 */
async function world(withClient = true) {
  const { a } = await seedTwoWorkspaces(db);
  const first: WorkActor = {
    workspaceId: a.workspaceId,
    membershipId: a.membershipId,
    role: "ADMIN",
  };
  return {
    first,
    second: await person(a.workspaceId, "ADMIN"),
    gone: await person(a.workspaceId, "ADMIN", true),
    manager: await person(a.workspaceId, "MANAGER"),
    member: await person(a.workspaceId, "MEMBER"),
    client: withClient
      ? await person(a.workspaceId, "CLIENT")
      : (null as unknown as WorkActor),
  };
}

const apply = (
  actor: WorkActor,
  template = TEST_TEMPLATE,
  options: Parameters<typeof applyTemplate>[4] = {},
) =>
  applyTemplate(actor, template.id, { clientName: `Client ${hex()}` }, db, {
    registry,
    now: NOW,
    ...options,
  });

const notices = (workspaceId: string) =>
  db.modeNotice.findMany({ where: { workspaceId } });
const told = (workspaceId: string) =>
  db.notification.findMany({ where: { workspaceId, event: "TEMPLATE_MODE" } });

describe("the picker read", () => {
  it("gives an Admin the templates, the workspace's statuses and fields, and its mode", async () => {
    const w = await world(false);
    const before = await getTemplatePicker(w.first, db, registry);
    expect(before).toMatchObject({
      status: "ok",
      hasData: false,
      advanced: false,
      existing: { fields: 0 },
    });
    expect(before?.status === "ok" && before.templates.map((t) => t.id)).toEqual([
      "test-template",
      "test-template-plain",
    ]);
    expect(before?.status === "ok" && before.existing.statuses).toHaveLength(7);

    await apply(w.first);
    expect(await getTemplatePicker(w.first, db, registry)).toMatchObject({
      status: "ok",
      hasData: true,
      advanced: true,
      existing: { fields: 2 },
    });
  });

  it("tells anyone else who can do it, and a client user nothing at all", async () => {
    const w = await world();
    for (const user of [w.manager, w.member]) {
      const picker = await getTemplatePicker(user, db, registry);
      expect(picker).toMatchObject({ status: "denied" });
      // An active Admin is named, never the deactivated one.
      const name = picker?.status === "denied" ? picker.adminName : null;
      const active = await db.membership.findMany({
        where: { workspaceId: w.first.workspaceId, role: "ADMIN", deactivatedAt: null },
        include: { user: true },
      });
      expect(active.map((m) => m.user.name?.trim() || m.user.email)).toContain(name);
      const goneUser = await db.membership.findUniqueOrThrow({
        where: { id: w.gone.membershipId },
        include: { user: true },
      });
      expect(name).not.toBe(goneUser.user.name);
    }
    expect(await getTemplatePicker(w.client, db, registry)).toBeNull();
  });
});

describe("the My Work hint", () => {
  it("shows to an Admin of a workspace with no client, while a template is offered", async () => {
    const w = await world(false);
    expect(await showsTemplateHint(w.first, db, registry)).toBe(true);
    expect(await showsTemplateHint(w.first, db, [])).toBe(false);
    expect(await showsTemplateHint(w.manager, db, registry)).toBe(false);
    expect(await showsTemplateHint(w.member, db, registry)).toBe(false);
    // A workspace that holds a client company shows no hint (the client user's).
    const withClient = await world();
    expect(await showsTemplateHint(withClient.first, db, registry)).toBe(false);
    expect(await showsTemplateHint(withClient.client, db, registry)).toBe(false);
    await apply(w.first);
    expect(await showsTemplateHint(w.first, db, registry)).toBe(false);
  });
});

describe("the notice and the notification", () => {
  it("tells each active Admin once, when a template turned Advanced on, and nobody else", async () => {
    const w = await world();
    const result = await apply(w.first);
    expect(result).toMatchObject({ status: "ok", advancedModeTurnedOn: true });

    const rows = await notices(w.first.workspaceId);
    expect(rows.map((row) => row.membershipId).sort()).toEqual(
      [w.first.membershipId, w.second.membershipId].sort(),
    );
    expect(rows[0]).toMatchObject({
      templateId: "test-template",
      templateName: "Test template",
      fieldCount: 2,
      dismissedAt: null,
    });

    const stored = await told(w.first.workspaceId);
    expect(stored.map((row) => row.recipientId).sort()).toEqual(
      [w.first.membershipId, w.second.membershipId].sort(),
    );
    expect(stored.every((row) => row.taskId === null && row.inApp)).toBe(true);
    for (const nobody of [w.gone, w.manager, w.member, w.client]) {
      expect(
        await db.notification.count({
          where: { workspaceId: w.first.workspaceId, recipientId: nobody.membershipId },
        }),
      ).toBe(0);
    }
  });

  it("shows the notification in the bell and the list, and opening it goes to Workspace mode", async () => {
    const w = await world();
    await apply(w.first);
    const panel = await getPanel(w.second, NOW, db);
    expect(panel).toMatchObject({ unread: 1, total: 1 });
    const [item] = panel!.items;
    expect(item.detail).toMatchObject({
      kind: "template",
      href: "/settings/mode",
      template: {
        heading: "Advanced mode was turned on",
      },
    });
    expect(item.detail?.template?.text).toContain("switch back to Simple");
    const page = await getNotificationPage(w.second, "1", NOW, db);
    expect(page?.items).toHaveLength(1);
    expect(await openNotification(w.second, item.id, NOW, db)).toEqual({
      status: "mode",
    });
    expect((await getPanel(w.second, NOW, db))?.unread).toBe(0);
  });

  it("is not sent when the mode did not change or the apply was rolled back", async () => {
    const w = await world();
    // Already Advanced: the fields are created, the mode is not changed.
    await db.workspace.update({
      where: { id: w.first.workspaceId },
      data: { advancedMode: true },
    });
    expect(await apply(w.first)).toMatchObject({ advancedModeTurnedOn: false });
    expect(await notices(w.first.workspaceId)).toEqual([]);
    expect(await told(w.first.workspaceId)).toEqual([]);

    // No custom fields in the template: the mode is never touched.
    const plain = await world();
    expect(await apply(plain.first, TEST_TEMPLATE_NO_FIELDS)).toMatchObject({
      advancedModeTurnedOn: false,
    });
    expect(await notices(plain.first.workspaceId)).toEqual([]);

    // A failure after the statuses undoes everything, the notice included.
    const failing = await world();
    await expect(
      apply(failing.first, TEST_TEMPLATE, {
        afterStatuses: () => {
          throw new Error("boom");
        },
      }),
    ).rejects.toThrow("boom");
    expect(await notices(failing.first.workspaceId)).toEqual([]);
    expect(await told(failing.first.workspaceId)).toEqual([]);
  });

  it("applying the same template again tells nobody twice", async () => {
    const w = await world();
    const name = `Client ${hex()}`;
    await applyTemplate(w.first, TEST_TEMPLATE.id, { clientName: name }, db, { registry, now: NOW });
    await applyTemplate(w.first, TEST_TEMPLATE.id, { clientName: name }, db, { registry, now: NOW });
    expect(await notices(w.first.workspaceId)).toHaveLength(2);
    expect(await told(w.first.workspaceId)).toHaveLength(2);
  });
});

describe("the Workspace mode notice", () => {
  it("is each Admin's own, and dismissing it changes nobody else's", async () => {
    const w = await world();
    const workspace = "Studio";
    await apply(w.first);

    const mine = await getModeNotice(w.first, workspace, db);
    expect(mine).toMatchObject({
      heading: "Advanced mode was turned on.",
    });
    // The day is the notice row's own creation time (the database clock), so it
    // is read back rather than hard-coded.
    const row = await db.modeNotice.findUniqueOrThrow({ where: { id: mine!.id } });
    expect(mine?.text).toBe(
      `The Test template template includes 2 custom fields, so Studio switched to Advanced on ${localWeekdayDay(row.createdAt)}. Nothing else changed.`,
    );
    expect(await getModeNotice(w.second, workspace, db)).not.toBeNull();

    expect(await dismissModeNotice(w.first, mine!.id, NOW, db)).toEqual({ status: "ok" });
    expect(await getModeNotice(w.first, workspace, db)).toBeNull();
    // Dismissing again is still fine and keeps the first time.
    expect(await dismissModeNotice(w.first, mine!.id, new Date(), db)).toEqual({ status: "ok" });
    const dismissed = await db.modeNotice.findUniqueOrThrow({ where: { id: mine!.id } });
    expect(dismissed.dismissedAt).toEqual(NOW);
    // The other Admin still has theirs.
    expect(await getModeNotice(w.second, workspace, db)).not.toBeNull();
  });

  it("cannot dismiss someone else's, an unknown one or a non-id", async () => {
    const w = await world();
    await apply(w.first);
    const theirs = await getModeNotice(w.second, "Studio", db);
    expect(await dismissModeNotice(w.first, theirs!.id, NOW, db)).toEqual({ status: "gone" });
    expect(await getModeNotice(w.second, "Studio", db)).not.toBeNull();
    expect(await dismissModeNotice(w.first, "not-an-id", NOW, db)).toEqual({ status: "gone" });
    expect(await dismissModeNotice(w.first, 42, NOW, db)).toEqual({ status: "gone" });
    for (const user of [w.manager, w.member, w.client]) {
      expect(await dismissModeNotice(user, theirs!.id, NOW, db)).toEqual({ status: "denied" });
      expect(await getModeNotice(user, "Studio", db)).toBeNull();
    }
  });

  it("shows only while Advanced mode is on", async () => {
    const w = await world();
    await apply(w.first);
    expect(await getModeNotice(w.first, "Studio", db)).not.toBeNull();
    await setWorkspaceMode(w.first, false, db);
    expect(await getModeNotice(w.first, "Studio", db)).toBeNull();
    await setWorkspaceMode(w.first, true, db);
    expect(await getModeNotice(w.first, "Studio", db)).not.toBeNull();
  });

  it("belongs to its workspace", async () => {
    const one = await world();
    const two = await world();
    await apply(one.first);
    expect(await getModeNotice(two.first, "Studio", db)).toBeNull();
  });
});
