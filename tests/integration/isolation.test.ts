import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  forWorkspace,
  MemberNotAddedError,
  MissingWorkspaceContextError,
  NotFoundError,
  TenantGuardError,
} from "../../src/server/data";
import { withTenantGuard } from "../../src/server/data/guard";
import { createDbClient } from "../../src/server/db";
import { expectIsolated, seedTwoWorkspaces } from "../support/isolation";

const db = createDbClient(inject("databaseUrl"));
const guarded = withTenantGuard(db);
let a: Awaited<ReturnType<typeof seedTwoWorkspaces>>["a"];
let b: typeof a;

beforeAll(async () => {
  ({ a, b } = await seedTwoWorkspaces(db));
});
afterAll(() => db.$disconnect());

const newUser = async () =>
  db.user.create({ data: { email: `${randomUUID()}@example.test` } });
const membershipsIn = (workspaceId: string) =>
  db.membership.findMany({ where: { workspaceId }, orderBy: { id: "asc" } });
/**
 * The memberships of both workspaces, where every write tried here would land.
 * Never the whole table: other test files add rows to the same database meanwhile.
 */
const ourMemberships = () =>
  db.membership.findMany({
    where: { workspaceId: { in: [a.workspaceId, b.workspaceId] } },
    orderBy: { id: "asc" },
  });

describe("workspace isolation", () => {
  it("lists, reads, updates and deletes nothing from another workspace", async () => {
    await expectIsolated({
      resource: forWorkspace(a.ctx, db).members,
      ownId: a.membershipId,
      foreignId: b.membershipId,
      changes: { role: "GUEST" as const },
      readForeign: () =>
        db.membership.findUnique({ where: { id: b.membershipId } }),
    });
  });

  it("answers a foreign id and a missing id the same way", async () => {
    const { members } = forWorkspace(a.ctx, db);
    for (const id of [b.membershipId, "no-such-id"]) {
      for (const call of [
        () => members.get(id),
        () => members.update(id, { role: "GUEST" }),
        () => members.delete(id),
      ]) {
        await expect(call()).rejects.toThrow(new NotFoundError());
      }
    }
  });

  it("returns and renames only its own workspace", async () => {
    const before = await db.workspace.findUnique({
      where: { id: b.workspaceId },
    });
    const { workspace } = forWorkspace(a.ctx, db);

    await expect(workspace.get()).resolves.toMatchObject({ id: a.workspaceId });
    // Extra properties a caller sneaks in are ignored.
    await workspace.update({ name: "Renamed", id: b.workspaceId } as object);

    await expect(workspace.get()).resolves.toMatchObject({
      id: a.workspaceId,
      name: "Renamed",
    });
    expect(
      await db.workspace.findUnique({ where: { id: b.workspaceId } }),
    ).toEqual(before);
  });

  it("fails for a workspace that does not exist", async () => {
    const { workspace } = forWorkspace({ workspaceId: "nope" }, db);
    await expect(workspace.get()).rejects.toThrow(NotFoundError);
    await expect(workspace.update({ name: "x" })).rejects.toThrow(NotFoundError);
  });

  it("cannot be widened by a caller's filter", async () => {
    const { members } = forWorkspace(a.ctx, db);

    for (const filter of [
      { workspaceId: b.workspaceId },
      { userId: b.userId },
    ]) {
      expect(await members.list(filter as object)).toEqual([]);
    }
    const anything = await members.list({
      OR: [{ workspaceId: b.workspaceId }, { role: "ADMIN" }],
    } as object);
    expect(anything.map((m) => m.id)).toEqual([a.membershipId]);
  });

  it("applies a legitimate filter", async () => {
    const { members } = forWorkspace(a.ctx, db);
    expect(await members.list({ userId: a.userId })).toHaveLength(1);
    expect(await members.list({ role: "CLIENT" })).toEqual([]);
  });

  it("stamps its own workspace over a caller-supplied one", async () => {
    const [first, second] = [await newUser(), await newUser()];
    const before = await membershipsIn(b.workspaceId);
    const { members } = forWorkspace(a.ctx, db);
    const hostile = { workspaceId: b.workspaceId, role: "MEMBER" as const };

    const created = await members.create({ ...hostile, userId: first.id });
    expect(created.workspaceId).toBe(a.workspaceId);
    expect(
      await members.createMany([{ ...hostile, userId: second.id }]),
    ).toBe(1);
    const updated = await members.update(created.id, {
      ...hostile,
      role: "GUEST",
    });
    expect(updated).toMatchObject({ workspaceId: a.workspaceId, role: "GUEST" });

    expect(await membershipsIn(b.workspaceId)).toEqual(before);
    await members.delete(created.id);
    await expect(members.get(created.id)).rejects.toThrow(NotFoundError);
    expect(await members.list({ userId: second.id })).toHaveLength(1);
  });

  it.each([undefined, null, "", { not: "" }])(
    "rejects the unusable id %j without touching any row",
    async (id) => {
      const before = await db.membership.findMany({ orderBy: { id: "asc" } });
      const { members } = forWorkspace(a.ctx, db);
      const bad = id as string;

      for (const call of [
        () => members.get(bad),
        () => members.update(bad, { role: "GUEST" }),
        () => members.delete(bad),
        () => members.list({ userId: bad }),
        () => members.create({ userId: bad, role: "MEMBER" }),
        () => members.createMany([{ userId: bad, role: "MEMBER" }]),
      ]) {
        await expect(call()).rejects.toThrow(NotFoundError);
      }
      // Test files share one database and run in parallel, so another file may
      // add memberships meanwhile. No row we saw may change or vanish, and
      // nothing may be added to this workspace, where these calls would write.
      expect(
        await db.membership.findMany({
          where: { id: { in: before.map((row) => row.id) } },
          orderBy: { id: "asc" },
        }),
      ).toEqual(before);
      expect(await membershipsIn(a.ctx.workspaceId)).toEqual(
        before.filter((row) => row.workspaceId === a.ctx.workspaceId),
      );
    },
  );

  it.each([
    undefined,
    null,
    {},
    { workspaceId: "" },
    { workspaceId: "  " },
    { workspaceId: 7 },
  ])("refuses the context %j", (ctx) => {
    expect(() => forWorkspace(ctx as never, db)).toThrow(
      MissingWorkspaceContextError,
    );
  });

  it("does not expose global or system data", () => {
    expect(Object.keys(forWorkspace(a.ctx, db)).sort()).toEqual([
      "activity",
      "allowedSenders",
      "approvalLinks",
      "approvalMessages",
      "approvals",
      "captureAddresses",
      "checklist",
      "clients",
      "comments",
      "customFields",
      "customValues",
      "dataRequests",
      "deliverables",
      "exports",
      "imports",
      "inboundMessages",
      "invitations",
      "members",
      "modeNotices",
      "notificationPreferences",
      "notifications",
      "outbox",
      "projects",
      "recurrence",
      "savedViews",
      "statuses",
      "tags",
      "tasks",
      "transaction",
      "watchers",
      "workspace",
    ]);
  });
});

describe("transaction", () => {
  it("keeps the workspace scope", async () => {
    await forWorkspace(a.ctx, db).transaction(async (tx) => {
      await expect(tx.members.get(b.membershipId)).rejects.toThrow(NotFoundError);
      const ids = (await tx.members.list()).map((m) => m.id);
      expect(ids).toContain(a.membershipId);
      expect(ids).not.toContain(b.membershipId);
    });
  });

  it("rolls back every write when it fails", async () => {
    const user = await newUser();
    const data = forWorkspace(a.ctx, db);

    await expect(
      data.transaction(async (tx) => {
        await tx.members.create({ userId: user.id, role: "MEMBER" });
        throw new Error("abort");
      }),
    ).rejects.toThrow("abort");

    expect(await data.members.list({ userId: user.id })).toEqual([]);
  });

  it("leaves the guard in place on the transaction client", async () => {
    await guarded.$transaction(async (tx) => {
      await expect(tx.membership.findMany()).rejects.toThrow(TenantGuardError);
      await expect(tx.user.findMany()).rejects.toThrow(TenantGuardError);
      await expect(tx.$queryRaw`SELECT 1`).rejects.toThrow(TenantGuardError);
      await expect(tx.$executeRawUnsafe("SELECT 1")).rejects.toThrow(
        TenantGuardError,
      );
    });
  });
});

describe("tenant guard on a real client", () => {
  it("fails a query without workspace context", async () => {
    await expect(guarded.membership.findMany()).rejects.toThrow(
      TenantGuardError,
    );
    await expect(guarded.membership.count()).rejects.toThrow(TenantGuardError);
    await expect(guarded.workspace.findMany()).rejects.toThrow(
      TenantGuardError,
    );
    // Prisma would drop the undefined and delete everything.
    await expect(
      guarded.membership.deleteMany({ where: { workspaceId: undefined } }),
    ).rejects.toThrow(TenantGuardError);
    expect(await membershipsIn(b.workspaceId)).toHaveLength(1);
  });

  it("rejects every raw form", async () => {
    for (const call of [
      () => guarded.$queryRaw`SELECT 1`,
      () => guarded.$executeRaw`SELECT 1`,
      () => guarded.$queryRawUnsafe("SELECT 1"),
      () => guarded.$executeRawUnsafe("SELECT 1"),
    ]) {
      await expect(call()).rejects.toThrow(TenantGuardError);
    }
  });

  it("rejects upsert and relation writes before they reach the database", async () => {
    const before = await ourMemberships();
    const where = { id: a.membershipId, workspaceId: a.workspaceId };

    await expect(
      guarded.membership.upsert({
        where,
        create: {
          workspaceId: a.workspaceId,
          userId: a.userId,
          role: "ADMIN",
        },
        update: {},
      }),
    ).rejects.toThrow(TenantGuardError);
    await expect(
      guarded.membership.update({
        where,
        data: { workspace: { connect: { id: b.workspaceId } } },
      }),
    ).rejects.toThrow(TenantGuardError);
    await expect(
      guarded.workspace.update({
        where: { id: a.workspaceId },
        data: { memberships: { connect: { id: b.membershipId } } },
      }),
    ).rejects.toThrow(TenantGuardError);
    await expect(
      guarded.membership.update({
        where,
        data: { workspaceId: b.workspaceId },
      }),
    ).rejects.toThrow(TenantGuardError);

    expect(await ourMemberships()).toEqual(before);
  });

  it("lets a scoped query through unchanged", async () => {
    await expect(
      guarded.membership.findMany({ where: { workspaceId: b.workspaceId } }),
    ).resolves.toMatchObject([{ id: b.membershipId }]);
  });
});

describe("users", () => {
  it("cannot store an email that is not lowercase", async () => {
    await expect(
      db.user.create({ data: { email: `Mixed-${randomUUID()}@example.test` } }),
    ).rejects.toThrow();
  });

  it("can belong to only one workspace", async () => {
    await expect(
      forWorkspace(a.ctx, db).members.create({
        userId: b.userId,
        role: "MEMBER",
      }),
    ).rejects.toThrow();
  });
});

describe("hostile use across workspaces", () => {
  // Prisma batches findUnique calls made in the same tick; the batch must not
  // hand one workspace the row that another workspace asked for.
  it("keeps concurrent reads of the same ids apart", async () => {
    const inA = forWorkspace(a.ctx, db);
    const inB = forWorkspace(b.ctx, db);
    const outcome = (read: Promise<{ id: string }>) =>
      read.then(
        (row) => row.id,
        (error: Error) => error.name,
      );

    for (let round = 0; round < 5; round++) {
      expect(
        await Promise.all([
          outcome(inA.members.get(b.membershipId)),
          outcome(inB.members.get(b.membershipId)),
          outcome(inA.members.get(a.membershipId)),
          outcome(inB.members.get(a.membershipId)),
          outcome(inA.workspace.get()),
          outcome(inB.workspace.get()),
        ]),
      ).toEqual([
        "NotFoundError",
        b.membershipId,
        a.membershipId,
        "NotFoundError",
        a.workspaceId,
        b.workspaceId,
      ]);
    }
  });

  it("returns nothing foreign for relation, NOT or nested OR filters", async () => {
    const { members } = forWorkspace(a.ctx, db);
    for (const filter of [
      { NOT: { workspaceId: a.workspaceId } },
      { workspace: { id: b.workspaceId } },
      { user: { membership: { workspaceId: b.workspaceId } } },
      { AND: [{ OR: [{ workspaceId: b.workspaceId }] }] },
      JSON.parse(`{"__proto__":{"workspaceId":"${b.workspaceId}"}}`),
    ]) {
      const rows = await members.list(filter as object);
      expect(
        rows.filter((row) => row.workspaceId !== a.workspaceId),
        JSON.stringify(filter),
      ).toEqual([]);
    }
  });

  it("writes nothing when a batch includes another workspace's user", async () => {
    const user = await newUser();
    const before = await ourMemberships();

    await expect(
      forWorkspace(a.ctx, db).members.createMany([
        { userId: user.id, role: "MEMBER" },
        { userId: b.userId, role: "ADMIN" },
      ]),
    ).rejects.toThrow();

    expect(await ourMemberships()).toEqual(before);
  });

  it("cannot update or delete a foreign record inside a transaction", async () => {
    const before = await ourMemberships();
    const data = forWorkspace(a.ctx, db);

    for (const attempt of [
      () =>
        data.transaction((tx) =>
          tx.members.update(b.membershipId, { role: "GUEST" }),
        ),
      () => data.transaction((tx) => tx.members.delete(b.membershipId)),
    ]) {
      await expect(attempt()).rejects.toThrow(NotFoundError);
    }
    expect(await ourMemberships()).toEqual(before);
  });
});

describe("what failures reveal and accept", () => {
  const failure = (call: Promise<unknown>) =>
    call.then(
      () => expect.fail("expected a rejection"),
      (error: Error) => ({ ...error, name: error.name, message: error.message }),
    );

  it("does not say whether a userId exists or has a membership", async () => {
    const { members } = forWorkspace(a.ctx, db);
    const taken = { userId: b.userId, role: "MEMBER" as const };
    const unknown = { userId: "no-such-user", role: "MEMBER" as const };

    for (const call of [
      () => members.create(taken),
      () => members.create(unknown),
      () => members.createMany([taken]),
      () => members.createMany([unknown]),
    ]) {
      await expect(call()).rejects.toThrow(MemberNotAddedError);
    }
    expect(await failure(members.create(taken))).toEqual(
      await failure(members.create(unknown)),
    );
    expect(await failure(members.createMany([taken]))).toEqual(
      await failure(members.createMany([unknown])),
    );
  });

  it("refuses a createMany argument that only imitates an array", async () => {
    const user = await newUser();
    const before = await ourMemberships();
    const forged = () => [
      { userId: user.id, role: "ADMIN", workspaceId: b.workspaceId },
    ];

    await expect(
      forWorkspace(a.ctx, db).members.createMany({ map: forged } as never),
    ).rejects.toThrow(TypeError);

    expect(await ourMemberships()).toEqual(before);
  });

  it("ignores an array's own map", async () => {
    const user = await newUser();
    const before = await membershipsIn(b.workspaceId);
    const rows = Object.assign([{ userId: user.id, role: "MEMBER" as const }], {
      map: () => [
        { userId: user.id, role: "ADMIN", workspaceId: b.workspaceId },
      ],
    });
    const { members } = forWorkspace(a.ctx, db);

    expect(await members.createMany(rows as never)).toBe(1);

    expect(await membershipsIn(b.workspaceId)).toEqual(before);
    const [created] = await members.list({ userId: user.id });
    expect(created).toMatchObject({
      workspaceId: a.workspaceId,
      role: "MEMBER",
    });
    await members.delete(created.id);
  });

  it("treats an id with a NUL byte as unusable", async () => {
    const { members } = forWorkspace(a.ctx, db);
    const bad = `${a.membershipId}\u0000`;

    for (const call of [
      () => members.get(bad),
      () => members.update(bad, { role: "GUEST" }),
      () => members.delete(bad),
      () => members.list({ userId: bad }),
      () => members.create({ userId: bad, role: "MEMBER" }),
      () => members.createMany([{ userId: bad, role: "MEMBER" }]),
    ]) {
      await expect(call()).rejects.toThrow(NotFoundError);
    }
  });

  it("refuses a workspaceId with a NUL byte", () => {
    expect(() =>
      forWorkspace({ workspaceId: `${a.workspaceId}\u0000` }, db),
    ).toThrow(MissingWorkspaceContextError);
  });
});
