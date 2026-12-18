// E09 S70: the template engine against a real database. Applying creates the
// template's statuses, client, projects, fields and starter tasks with SOP
// checklists; it is all or nothing, never overwrites or duplicates, turns
// Advanced mode on only when a field was created, and is for Admins only.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDbClient } from "../../src/server/db";
import { MAX_FIELDS } from "../../src/lib/custom-fields";
import type { TemplateDefinition } from "../../src/lib/templates";
import type { WorkActor } from "../../src/server/work/actor";
import { applyTemplate } from "../../src/server/work/templates";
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

async function world() {
  const { a, b } = await seedTwoWorkspaces(db);
  const admin: WorkActor = {
    workspaceId: a.workspaceId,
    membershipId: a.membershipId,
    role: "ADMIN",
  };
  const other: WorkActor = {
    workspaceId: b.workspaceId,
    membershipId: b.membershipId,
    role: "ADMIN",
  };
  return { admin, other };
}

async function person(workspaceId: string, role: WorkActor["role"]) {
  const user = await db.user.create({
    data: { email: `${hex()}@example.test`, name: `P ${role}` },
  });
  const { id } = await db.membership.create({
    data: {
      workspaceId,
      userId: user.id,
      role,
      clientId: await companyFor(db, workspaceId, role),
    },
  });
  return { workspaceId, membershipId: id, role } as WorkActor;
}

const snapshot = async (workspaceId: string) => {
  const where = { workspaceId };
  return {
    statuses: await db.taskStatus.count({ where }),
    clients: await db.clientCompany.count({ where }),
    projects: await db.project.count({ where }),
    fields: await db.customField.count({ where }),
    options: await db.customFieldOption.count({ where }),
    tasks: await db.task.count({ where }),
    items: await db.checklistItem.count({ where }),
    activity: await db.activityEntry.count({ where }),
    advanced: (await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } }))
      .advancedMode,
  };
};

const apply = (
  actor: WorkActor,
  template: TemplateDefinition,
  clientName: string,
  extra: Parameters<typeof applyTemplate>[4] = {},
) =>
  applyTemplate(actor, template.id, { clientName }, db, {
    registry: [template],
    ...extra,
  });

describe("applyTemplate", () => {
  it("creates statuses, client, projects, fields, starter tasks and SOP checklists", async () => {
    const { admin } = await world();
    const clientName = `Client ${hex()}`;
    const before = await snapshot(admin.workspaceId);
    const result = await apply(admin, TEST_TEMPLATE, clientName);
    expect(result).toEqual({
      status: "ok",
      templateId: "test-template",
      templateName: "Test template",
      version: 1,
      client: { name: clientName, created: true },
      created: { statuses: 2, projects: 2, fields: 2, tasks: 1 },
      kept: { statuses: 0, projects: 0, fields: 0, tasks: 0 },
      advancedModeTurnedOn: true,
      already: false,
      // The names behind the counts and the first project (E09 S71).
      names: {
        created: {
          statuses: ["Test briefing", "Test shipped"],
          projects: ["Test project one", "Test project two"],
          fields: ["Test channel", "Test note"],
          tasks: ["Test starter"],
        },
        kept: { statuses: [], projects: [], fields: [], tasks: [] },
      },
      firstProject: { id: expect.any(String), name: "Test project one" },
    });
    const after = await snapshot(admin.workspaceId);
    // The 7 default statuses are written the first time, then the template's 2.
    expect(after.statuses - before.statuses).toBe(7 + 2);
    expect(after.clients - before.clients).toBe(1);
    expect(after.projects - before.projects).toBe(2);
    expect(after.fields - before.fields).toBe(2);
    expect(after.options - before.options).toBe(2);
    expect(after.tasks - before.tasks).toBe(1);
    expect(after.items - before.items).toBe(3);
    expect(after.advanced).toBe(true);

    const task = await db.task.findFirstOrThrow({
      where: { workspaceId: admin.workspaceId, title: "Test starter" },
      include: { status: true, project: true, client: true },
    });
    expect(task).toMatchObject({
      visibility: "INTERNAL",
      ownerId: admin.membershipId,
      dueDate: null,
    });
    expect(task.project?.name).toBe("Test project one");
    expect(task.client?.name).toBe(clientName);
    const first = await db.taskStatus.findFirstOrThrow({
      where: { workspaceId: admin.workspaceId },
      orderBy: { position: "asc" },
    });
    expect(task.statusId).toBe(first.id);
    const items = await db.checklistItem.findMany({
      where: { taskId: task.id },
      orderBy: { position: "asc" },
    });
    expect(items.map((i) => i.text)).toEqual([
      "First step",
      "Second step",
      "Third step",
    ]);
  });

  it("puts new statuses after the last of their category with positions 1..n", async () => {
    const { admin } = await world();
    await apply(admin, TEST_TEMPLATE, `Client ${hex()}`);
    const rows = await db.taskStatus.findMany({
      where: { workspaceId: admin.workspaceId },
      orderBy: { position: "asc" },
    });
    expect(rows.map((r) => r.position)).toEqual(rows.map((_, i) => i + 1));
    const names = rows.map((r) => r.name);
    expect(names.indexOf("Test briefing")).toBe(names.indexOf("Not started") + 1);
    expect(names.indexOf("Test shipped")).toBe(names.indexOf("Completed") + 1);
  });

  it("is idempotent: a second apply creates nothing and reports everything kept", async () => {
    const { admin } = await world();
    const clientName = `Client ${hex()}`;
    await apply(admin, TEST_TEMPLATE, clientName);
    const before = await snapshot(admin.workspaceId);
    const again = await apply(admin, TEST_TEMPLATE, clientName.toUpperCase());
    expect(again).toMatchObject({
      status: "ok",
      client: { created: false },
      created: { statuses: 0, projects: 0, fields: 0, tasks: 0 },
      kept: { statuses: 2, projects: 2, fields: 2, tasks: 1 },
      advancedModeTurnedOn: false,
      already: true,
    });
    expect(await snapshot(admin.workspaceId)).toEqual(before);
  });

  it("never overwrites or duplicates what shares a name, ignoring case", async () => {
    const { admin } = await world();
    const clientName = `Client ${hex()}`;
    const client = await db.clientCompany.create({
      data: { workspaceId: admin.workspaceId, name: clientName },
    });
    await db.project.create({
      data: {
        workspaceId: admin.workspaceId,
        clientId: client.id,
        name: "TEST PROJECT ONE",
      },
    });
    await db.taskStatus.create({
      data: {
        workspaceId: admin.workspaceId,
        name: "test briefing",
        category: "PARKED",
        position: 99,
      },
    });
    await db.customField.create({
      data: {
        workspaceId: admin.workspaceId,
        name: "TEST NOTE",
        type: "NUMBER",
        position: 1,
      },
    });
    const result = await apply(admin, TEST_TEMPLATE, clientName);
    expect(result).toMatchObject({
      status: "ok",
      client: { created: false },
      created: { statuses: 1, projects: 1, fields: 1, tasks: 1 },
      kept: { statuses: 1, projects: 1, fields: 1, tasks: 0 },
    });
    // The existing rows are as they were.
    const status = await db.taskStatus.findFirstOrThrow({
      where: { workspaceId: admin.workspaceId, name: "test briefing" },
    });
    expect(status.category).toBe("PARKED");
    const field = await db.customField.findFirstOrThrow({
      where: { workspaceId: admin.workspaceId, name: "test note" },
    });
    expect(field).toMatchObject({ name: "TEST NOTE", type: "NUMBER" });
    expect(
      await db.project.count({
        where: { workspaceId: admin.workspaceId, clientId: client.id },
      }),
    ).toBe(2);
  });

  it("skips a starter task whose title is already in the project and leaves its checklist", async () => {
    const { admin } = await world();
    const clientName = `Client ${hex()}`;
    await apply(admin, TEST_TEMPLATE, clientName);
    const task = await db.task.findFirstOrThrow({
      where: { workspaceId: admin.workspaceId, title: "Test starter" },
    });
    await db.checklistItem.deleteMany({ where: { taskId: task.id } });
    await apply(admin, TEST_TEMPLATE, clientName);
    expect(
      await db.task.count({
        where: { workspaceId: admin.workspaceId, title: "Test starter" },
      }),
    ).toBe(1);
    expect(await db.checklistItem.count({ where: { taskId: task.id } })).toBe(0);
  });

  it("leaves nothing behind when it fails part way", async () => {
    const clean = await db.workspace.create({ data: { name: `W ${hex()}` } });
    const user = await db.user.create({
      data: { email: `${hex()}@example.test`, name: "Admin" },
    });
    const { id } = await db.membership.create({
      data: { workspaceId: clean.id, userId: user.id, role: "ADMIN" },
    });
    const actor: WorkActor = {
      workspaceId: clean.id,
      membershipId: id,
      role: "ADMIN",
    };
    const before = await snapshot(actor.workspaceId);
    await expect(
      apply(actor, TEST_TEMPLATE, `Client ${hex()}`, {
        afterStatuses: () => {
          throw new Error("injected failure");
        },
      }),
    ).rejects.toThrow("injected failure");
    expect(await snapshot(actor.workspaceId)).toEqual(before);
    // And a later apply works from scratch.
    expect(await apply(actor, TEST_TEMPLATE, `Client ${hex()}`)).toMatchObject({
      status: "ok",
      created: { statuses: 2, projects: 2, fields: 2, tasks: 1 },
    });
  });

  it("turns Advanced on and says so only when a field was created in a Simple workspace", async () => {
    const { admin } = await world();
    expect(
      await apply(admin, TEST_TEMPLATE_NO_FIELDS, `Client ${hex()}`),
    ).toMatchObject({ status: "ok", advancedModeTurnedOn: false });
    expect((await snapshot(admin.workspaceId)).advanced).toBe(false);

    expect(await apply(admin, TEST_TEMPLATE, `Client ${hex()}`)).toMatchObject({
      status: "ok",
      advancedModeTurnedOn: true,
    });
    expect((await snapshot(admin.workspaceId)).advanced).toBe(true);
  });

  it("does not report a mode change when Advanced was already on", async () => {
    const { admin } = await world();
    await db.workspace.update({
      where: { id: admin.workspaceId },
      data: { advancedMode: true },
    });
    expect(await apply(admin, TEST_TEMPLATE, `Client ${hex()}`)).toMatchObject({
      status: "ok",
      created: { fields: 2 },
      advancedModeTurnedOn: false,
    });
  });

  it("keeps Simple mode when every field already exists", async () => {
    const { admin } = await world();
    const clientName = `Client ${hex()}`;
    await apply(admin, TEST_TEMPLATE, clientName);
    await db.workspace.update({
      where: { id: admin.workspaceId },
      data: { advancedMode: false },
    });
    expect(await apply(admin, TEST_TEMPLATE, clientName)).toMatchObject({
      status: "ok",
      advancedModeTurnedOn: false,
      already: true,
    });
    expect((await snapshot(admin.workspaceId)).advanced).toBe(false);
  });

  it("refuses, and writes nothing, past 20 statuses", async () => {
    const { admin } = await world();
    const first = await apply(admin, TEST_TEMPLATE_NO_FIELDS, `Client ${hex()}`);
    expect(first.status).toBe("ok");
    const have = await db.taskStatus.count({
      where: { workspaceId: admin.workspaceId },
    });
    const filler = Array.from({ length: 20 - have - 1 }, (_, i) => ({
      workspaceId: admin.workspaceId,
      name: `Filler ${hex()} ${i}`,
      category: "ACTIVE" as const,
      position: 100 + i,
    }));
    await db.taskStatus.createMany({ data: filler });
    const wide: TemplateDefinition = {
      ...TEST_TEMPLATE_NO_FIELDS,
      id: "wide",
      statuses: [
        { name: `Wide ${hex()} a`, category: "ACTIVE" },
        { name: `Wide ${hex()} b`, category: "ACTIVE" },
      ],
    };
    const before = await snapshot(admin.workspaceId);
    expect(await apply(admin, wide, `Client ${hex()}`)).toEqual({
      status: "limit",
      what: "statuses",
      max: 20,
    });
    expect(await snapshot(admin.workspaceId)).toEqual(before);
  });

  it("refuses, and writes nothing, past 20 active custom fields", async () => {
    const { admin } = await world();
    await db.customField.createMany({
      data: Array.from({ length: MAX_FIELDS - 1 }, (_, i) => ({
        workspaceId: admin.workspaceId,
        name: `Existing ${hex()} ${i}`,
        type: "TEXT" as const,
        position: i + 1,
      })),
    });
    const before = await snapshot(admin.workspaceId);
    expect(await apply(admin, TEST_TEMPLATE, `Client ${hex()}`)).toEqual({
      status: "limit",
      what: "fields",
      max: 20,
    });
    const after = await snapshot(admin.workspaceId);
    expect({ ...after, statuses: 0 }).toEqual({ ...before, statuses: 0 });
    expect(after.advanced).toBe(false);
  });

  it("asks for a client name when there are projects, and checks it", async () => {
    const { admin } = await world();
    const before = await snapshot(admin.workspaceId);
    expect(await apply(admin, TEST_TEMPLATE, "   ")).toMatchObject({
      status: "invalid",
    });
    expect(await apply(admin, TEST_TEMPLATE, "x".repeat(500))).toMatchObject({
      status: "invalid",
    });
    expect(await snapshot(admin.workspaceId)).toEqual(before);
    await expect(
      applyTemplate(admin, TEST_TEMPLATE.id, { clientName: 7 }, db, {
        registry: [TEST_TEMPLATE],
      }),
    ).rejects.toThrow(TypeError);
  });

  it("needs no client for a template without projects", async () => {
    const { admin } = await world();
    const bare: TemplateDefinition = {
      ...TEST_TEMPLATE,
      id: "bare",
      projects: [],
      tasks: [],
    };
    expect(await applyTemplate(admin, "bare", {}, db, { registry: [bare] })).toMatchObject({
      status: "ok",
      client: null,
      created: { statuses: 2, projects: 0, fields: 2, tasks: 0 },
    });
  });

  it("answers unknown for an id no template has, and rejects a non-string id", async () => {
    const { admin } = await world();
    expect(
      await applyTemplate(admin, "nope", { clientName: "A" }, db, {
        registry: [TEST_TEMPLATE],
      }),
    ).toEqual({ status: "unknown" });
    await expect(
      applyTemplate(admin, 5, {}, db, { registry: [TEST_TEMPLATE] }),
    ).rejects.toThrow(TypeError);
  });

  it("changes only the actor's workspace", async () => {
    const { admin, other } = await world();
    const before = await snapshot(other.workspaceId);
    await apply(admin, TEST_TEMPLATE, `Client ${hex()}`);
    expect(await snapshot(other.workspaceId)).toEqual(before);
  });

  it.each(["MANAGER", "MEMBER", "GUEST", "CLIENT"] as const)(
    "denies a %s and changes nothing",
    async (role) => {
      const { admin } = await world();
      const user = await person(admin.workspaceId, role);
      const before = await snapshot(admin.workspaceId);
      expect(await apply(user, TEST_TEMPLATE, `Client ${hex()}`)).toEqual({
        status: "denied",
      });
      expect(await snapshot(admin.workspaceId)).toEqual(before);
    },
  );

  it("denies an Admin demoted or deactivated since the page loaded", async () => {
    const { admin } = await world();
    const demoted = await person(admin.workspaceId, "ADMIN");
    await db.membership.update({
      where: { id: demoted.membershipId },
      data: { role: "MEMBER" },
    });
    const gone = await person(admin.workspaceId, "ADMIN");
    await db.membership.update({
      where: { id: gone.membershipId },
      data: { deactivatedAt: new Date() },
    });
    const before = await snapshot(admin.workspaceId);
    for (const actor of [demoted, gone]) {
      expect(await apply(actor, TEST_TEMPLATE, `Client ${hex()}`)).toEqual({
        status: "denied",
      });
    }
    expect(await snapshot(admin.workspaceId)).toEqual(before);
  });

  it("two applies at once create each thing once", async () => {
    const { admin } = await world();
    const clientName = `Client ${hex()}`;
    const results = await Promise.all([
      apply(admin, TEST_TEMPLATE, clientName),
      apply(admin, TEST_TEMPLATE, clientName),
    ]);
    expect(results.every((r) => r.status === "ok")).toBe(true);
    const after = await snapshot(admin.workspaceId);
    expect(after.projects).toBe(2);
    expect(after.fields).toBe(2);
    expect(after.tasks).toBe(1);
    expect(after.items).toBe(3);
  });
});
