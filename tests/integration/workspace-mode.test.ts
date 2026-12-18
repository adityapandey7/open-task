// E08 S67: Simple and Advanced mode against a real database. A new workspace is
// Simple, only an Admin changes the mode (checked on every write, against the
// database), the other workspace is untouched, and switching back keeps data.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDbClient } from "../../src/server/db";
import type { WorkActor } from "../../src/server/work/actor";
import {
  getWorkspaceMode,
  readAdvancedMode,
  setWorkspaceMode,
} from "../../src/server/work/workspace-mode";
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

async function person(
  workspaceId: string,
  role: WorkActor["role"],
): Promise<WorkActor> {
  const user = await db.user.create({
    data: { email: `${randomUUID()}@example.test`, name: `P ${role}` },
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

const stored = async (workspaceId: string) =>
  (await db.workspace.findUniqueOrThrow({ where: { id: workspaceId } }))
    .advancedMode;

describe("workspace mode", () => {
  it("starts in Simple for a new workspace", async () => {
    const { admin } = await world();
    expect(await stored(admin.workspaceId)).toBe(false);
    expect(await getWorkspaceMode(admin, db)).toEqual({
      advanced: false,
      kept: { fields: 0, values: 0, tasks: 0, views: 0 },
    });
    expect(await readAdvancedMode(admin, db)).toBe(false);
  });

  it("lets an Admin switch to Advanced and back, in their workspace only", async () => {
    const { admin, other } = await world();
    expect(await setWorkspaceMode(admin, true, db)).toEqual({
      status: "ok",
      advanced: true,
      changed: true,
    });
    expect(await stored(admin.workspaceId)).toBe(true);
    expect(await stored(other.workspaceId)).toBe(false);
    expect((await getWorkspaceMode(admin, db))?.advanced).toBe(true);

    expect(await setWorkspaceMode(admin, false, db)).toEqual({
      status: "ok",
      advanced: false,
      changed: true,
    });
    expect(await stored(admin.workspaceId)).toBe(false);
  });

  it("says nothing changed when the mode already is what was asked", async () => {
    const { admin } = await world();
    await setWorkspaceMode(admin, true, db);
    expect(await setWorkspaceMode(admin, true, db)).toEqual({
      status: "ok",
      advanced: true,
      changed: false,
    });
  });

  it("keeps the workspace's data when switching back to Simple", async () => {
    const { admin } = await world();
    const counts = async () => ({
      tasks: await db.task.count({ where: { workspaceId: admin.workspaceId } }),
      statuses: await db.taskStatus.count({
        where: { workspaceId: admin.workspaceId },
      }),
      members: await db.membership.count({
        where: { workspaceId: admin.workspaceId },
      }),
    });
    const before = await counts();
    await setWorkspaceMode(admin, true, db);
    await setWorkspaceMode(admin, false, db);
    expect(await counts()).toEqual(before);
  });

  it.each(["MANAGER", "MEMBER", "GUEST", "CLIENT"] as const)(
    "denies a %s and changes nothing",
    async (role) => {
      const { admin } = await world();
      const user = await person(admin.workspaceId, role);
      expect(await setWorkspaceMode(user, true, db)).toEqual({
        status: "denied",
      });
      expect(await getWorkspaceMode(user, db)).toBeNull();
      expect(await stored(admin.workspaceId)).toBe(false);
    },
  );

  it("denies an Admin whose role was removed or who was deactivated since the page loaded", async () => {
    const { admin } = await world();
    const demoted = await person(admin.workspaceId, "ADMIN");
    await db.membership.update({
      where: { id: demoted.membershipId },
      data: { role: "MEMBER" },
    });
    expect(await setWorkspaceMode(demoted, true, db)).toEqual({
      status: "denied",
    });

    const gone = await person(admin.workspaceId, "ADMIN");
    await db.membership.update({
      where: { id: gone.membershipId },
      data: { deactivatedAt: new Date() },
    });
    expect(await setWorkspaceMode(gone, true, db)).toEqual({
      status: "denied",
    });
    expect(await stored(admin.workspaceId)).toBe(false);
  });

  it("refuses anything but a yes or a no", async () => {
    const { admin } = await world();
    for (const value of ["true", 1, null, undefined, {}]) {
      await expect(setWorkspaceMode(admin, value, db)).rejects.toThrow(
        TypeError,
      );
    }
    expect(await stored(admin.workspaceId)).toBe(false);
  });

  it("answers every staff role, and a client user never", async () => {
    const { admin } = await world();
    await setWorkspaceMode(admin, true, db);
    for (const role of ["MANAGER", "MEMBER", "GUEST"] as const) {
      expect(await readAdvancedMode(await person(admin.workspaceId, role), db)).toBe(
        true,
      );
    }
    expect(
      await readAdvancedMode(await person(admin.workspaceId, "CLIENT"), db),
    ).toBe(false);
  });
});
