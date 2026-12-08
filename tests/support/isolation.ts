import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import { NotFoundError } from "../../src/server/data/index.ts";
import type { createDbClient } from "../../src/server/db.ts";

type Db = ReturnType<typeof createDbClient>;

export interface SeededWorkspace {
  workspaceId: string;
  ctx: { workspaceId: string };
  userId: string;
  membershipId: string;
}

async function seedWorkspace(db: Db, label: string): Promise<SeededWorkspace> {
  const unique = randomUUID();
  const workspaceId = `ws-${label}-${unique}`;
  const userId = `user-${label}-${unique}`;
  const membershipId = `member-${label}-${unique}`;
  await db.workspace.create({
    data: { id: workspaceId, name: `Workspace ${label}` },
  });
  await db.user.create({
    data: { id: userId, email: `${label}-${unique}@example.test` },
  });
  await db.membership.create({
    data: { id: membershipId, workspaceId, userId, role: "ADMIN" },
  });
  return { workspaceId, ctx: { workspaceId }, userId, membershipId };
}

/** Two workspaces with one Admin each. Safe to call repeatedly. */
export async function seedTwoWorkspaces(db: Db) {
  return {
    a: await seedWorkspace(db, "a"),
    b: await seedWorkspace(db, "b"),
  };
}

interface ScopedResource<Changes> {
  list(): Promise<{ id: string }[]>;
  get(id: string): Promise<{ id: string }>;
  update?(id: string, changes: Changes): Promise<unknown>;
  delete?(id: string): Promise<unknown>;
}

/**
 * Asserts that a resource scoped to one workspace can see its own record and
 * cannot list, read, change or delete another workspace's record.
 * `readForeign` must read that record without any scope.
 */
export async function expectIsolated<Changes>(options: {
  resource: ScopedResource<Changes>;
  ownId: string;
  foreignId: string;
  changes?: Changes;
  readForeign: () => Promise<unknown>;
}): Promise<void> {
  const { resource, ownId, foreignId, changes, readForeign } = options;
  const before = await readForeign();
  expect(before, "the foreign record must exist").toBeTruthy();

  const ids = (await resource.list()).map((row) => row.id);
  expect(ids).toContain(ownId);
  expect(ids).not.toContain(foreignId);
  await expect(resource.get(ownId)).resolves.toMatchObject({ id: ownId });

  await expect(resource.get(foreignId)).rejects.toThrow(NotFoundError);
  if (resource.update) {
    await expect(resource.update(foreignId, changes as Changes)).rejects.toThrow(
      NotFoundError,
    );
  }
  if (resource.delete) {
    await expect(resource.delete(foreignId)).rejects.toThrow(NotFoundError);
  }
  expect(await readForeign()).toEqual(before);
}
