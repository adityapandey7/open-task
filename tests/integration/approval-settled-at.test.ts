// S116: when a request stopped waiting. Every way an approval is settled records
// the time with the status, the database refuses the two apart, and the
// migration dates the older rows from the best evidence there is.
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { decideByApprovalLink, mintApprovalLink } from "../../src/server/auth/approval-links";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { decidePortalApproval } from "../../src/server/portal/write";
import type { WorkActor } from "../../src/server/work/actor";
import {
  decideApproval,
  sendToClient,
  withdrawApproval,
} from "../../src/server/work/client-approval";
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
beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", "s".repeat(40));
  vi.stubEnv("APPROVAL_LINK_SECRET", "");
});
afterEach(() => vi.unstubAllEnvs());

async function world() {
  const { a } = await seedTwoWorkspaces(db);
  const { workspaceId } = a;
  const admin: WorkActor = { workspaceId, membershipId: a.membershipId, role: "ADMIN" };
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  const user = await db.user.create({
    data: { email: `${randomUUID()}@example.test`, name: "Anita Rao" },
  });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role: "CLIENT", clientId: acme.id },
  });
  const anita: WorkActor = { workspaceId, membershipId: id, role: "CLIENT", clientId: acme.id };
  const statuses = await workspaceStatuses(data);
  return {
    admin,
    anita,
    acme,
    data,
    statusId: statuses.find((status) => status.name === "In progress")!.id,
  };
}
type World = Awaited<ReturnType<typeof world>>;

let number = 0;
/** A task of Acme with one version, not sent. */
async function task(w: World) {
  const n = ++number;
  const { workspaceId, membershipId } = w.admin;
  const { id } = await db.task.create({
    data: {
      workspaceId,
      number: n,
      title: `Task ${n}`,
      ownerId: membershipId,
      assignedById: membershipId,
      statusId: w.statusId,
      clientId: w.acme.id,
    },
  });
  const version = await db.deliverable.create({
    data: {
      workspaceId,
      taskId: id,
      addedById: membershipId,
      kind: "LINK",
      url: `https://example.com/work-${n}`,
    },
  });
  return { key: `T-${n}`, id, versionId: version.id };
}

/** The same, sent to the client: a request waits. */
async function sent(w: World) {
  const t = await task(w);
  expect(await sendToClient(w.admin, t.key, t.versionId, db)).toMatchObject({ status: "ok" });
  const { id } = await db.approval.findFirstOrThrow({ where: { taskId: t.id } });
  return { ...t, approvalId: id };
}

const approvalOf = (id: string) => db.approval.findUniqueOrThrow({ where: { id } });

describe("a request that stops waiting records when", () => {
  it("has no such time while it waits", async () => {
    const t = await sent(await world());
    expect(await approvalOf(t.approvalId)).toMatchObject({ status: "PENDING", settledAt: null });
  });

  it.each([
    ["approved in the portal", "APPROVED", { decision: "approve" }, "portal"],
    ["sent back in the portal", "CHANGES_REQUESTED", { decision: "changes", note: "Bigger." }, "portal"],
    ["decided by the team", "APPROVED", { decision: "approve" }, "team"],
    ["approved by link", "APPROVED", { decision: "approve" }, "link"],
    ["sent back by link", "CHANGES_REQUESTED", { decision: "changes", note: "Bigger." }, "link"],
  ])("%s: the moment it was decided", async (_, status, input, how) => {
    const w = await world();
    const t = await sent(w);
    let outcome;
    if (how === "portal") {
      outcome = await decidePortalApproval(w.anita, t.key, t.approvalId, input, db);
    } else if (how === "team") {
      outcome = await decideApproval(w.admin, t.key, t.approvalId, input, db);
    } else {
      await db.approvalLinkToken.deleteMany({ where: { approvalId: t.approvalId } });
      const token = await w.data.transaction((tx) =>
        mintApprovalLink(tx, { approvalId: t.approvalId, membershipId: w.anita.membershipId }),
      );
      outcome = await decideByApprovalLink(token, input, { db });
    }
    expect(outcome).toMatchObject({ status: "ok" });
    const row = await approvalOf(t.approvalId);
    expect(row.status).toBe(status);
    expect(row.settledAt).not.toBeNull();
    expect(row.settledAt).toEqual(row.decidedAt);
  });

  it("withdrawn: the moment of the withdrawal, and a later refusal leaves it alone", async () => {
    const w = await world();
    const t = await sent(w);
    const before = Date.now();
    expect(await withdrawApproval(w.admin, t.key, t.approvalId, db)).toMatchObject({
      status: "ok",
    });
    const after = Date.now();
    const row = await approvalOf(t.approvalId);
    expect(row).toMatchObject({ status: "SUPERSEDED", decidedAt: null });
    expect(row.settledAt!.getTime()).toBeGreaterThanOrEqual(before);
    expect(row.settledAt!.getTime()).toBeLessThanOrEqual(after);

    expect(await withdrawApproval(w.admin, t.key, t.approvalId, db)).toEqual({ status: "changed" });
    expect(
      await decideApproval(w.admin, t.key, t.approvalId, { decision: "approve" }, db),
    ).toMatchObject({ status: "gone" });
    expect((await approvalOf(t.approvalId)).settledAt).toEqual(row.settledAt);
  });
});

describe("the database's own rules", () => {
  it("stamps a write that closes a request without saying when", async () => {
    const w = await world();
    const replaced = await sent(w);
    await db.approval.update({
      where: { id: replaced.approvalId },
      data: { status: "SUPERSEDED", supersededByVersion: 2 },
    });
    const { requestedAt, settledAt } = await approvalOf(replaced.approvalId);
    // The database's clock against the app's: about now, not to the millisecond.
    expect(Math.abs(settledAt!.getTime() - Date.now())).toBeLessThan(60_000);
    expect(Math.abs(settledAt!.getTime() - requestedAt.getTime())).toBeLessThan(60_000);

    const t = await task(w);
    const decidedAt = new Date("2026-12-05T12:15:00Z");
    const made = await db.approval.create({
      data: {
        workspaceId: w.admin.workspaceId,
        taskId: t.id,
        deliverableId: t.versionId,
        requestedById: w.admin.membershipId,
        status: "APPROVED",
        decidedById: w.anita.membershipId,
        decidedAt,
        decidedVia: "PORTAL",
      },
    });
    expect((await approvalOf(made.id)).settledAt).toEqual(decidedAt);
  });

  it("refuses a waiting request with a time, and a settled one without", async () => {
    const w = await world();
    const t = await sent(w);
    const where = { id: t.approvalId };
    await expect(
      db.approval.update({ where, data: { settledAt: new Date() } }),
    ).rejects.toThrow(/approvals_settled_recorded/);
    await withdrawApproval(w.admin, t.key, t.approvalId, db);
    await expect(db.approval.update({ where, data: { settledAt: null } })).rejects.toThrow(
      /approvals_settled_recorded/,
    );
  });
});

// Last in the file: it takes the column away and applies the migration again.
describe("the migration", () => {
  it("dates older requests from the best evidence there is", async () => {
    const w = await world();
    const { workspaceId, membershipId } = w.admin;
    const at = (day: number, hour = 9) => new Date(Date.UTC(2026, 11, day, hour));

    type Old = { status?: "PENDING" | "APPROVED"; asked: Date; version?: number };
    const request = async (t: { id: string; versionId: string }, old: Old) => {
      const status = old.status ?? "SUPERSEDED";
      const { id } = await db.approval.create({
        data: {
          workspaceId,
          taskId: t.id,
          deliverableId: t.versionId,
          requestedById: membershipId,
          requestedAt: old.asked,
          status,
          supersededByVersion: old.version ?? null,
          ...(status === "APPROVED"
            ? { decidedById: w.anita.membershipId, decidedAt: at(4), decidedVia: "PORTAL" as const }
            : {}),
        },
      });
      return id;
    };
    const logged = (taskId: string, createdAt: Date) =>
      db.activityEntry.create({
        data: {
          workspaceId,
          entityType: "task",
          entityId: taskId,
          actorId: membershipId,
          field: "approval",
          newValue: "withdrawn:1",
          source: "APP",
          createdAt,
        },
      });
    const revoked = (approvalId: string, revokedAt: Date) =>
      db.approvalLinkToken.create({
        data: {
          workspaceId,
          approvalId,
          membershipId: w.anita.membershipId,
          tokenHash: randomBytes(32).toString("hex"),
          expiresAt: at(30),
          revokedAt,
        },
      });
    const expected = new Map<string, Date | null>();

    const decided = await task(w);
    expected.set(await request(decided, { status: "APPROVED", asked: at(1) }), at(4));
    const waiting = await task(w);
    expected.set(await request(waiting, { status: "PENDING", asked: at(1) }), null);

    // Three on one task: the history entry of each, and for the middle one, which
    // has none, the next request rather than another's entry.
    const history = await task(w);
    const first = await request(history, { asked: at(1) });
    expected.set(first, at(2));
    await revoked(first, at(3));
    expected.set(await request(history, { asked: at(5) }), at(7));
    expected.set(await request(history, { asked: at(7) }), at(8));
    await logged(history.id, at(2));
    await logged(history.id, at(8));

    // No history entry: the last link to be revoked, before the next request.
    const links = await task(w);
    const linked = await request(links, { asked: at(1) });
    await revoked(linked, at(2));
    await revoked(linked, at(3));
    expected.set(linked, at(3));
    expected.set(await request(links, { status: "PENDING", asked: at(6) }), null);

    // Replaced: the request that took its place, not an unrelated withdrawal.
    const replaced = await task(w);
    expected.set(await request(replaced, { asked: at(1), version: 2 }), at(4));
    expected.set(await request(replaced, { asked: at(4) }), at(5));
    await logged(replaced.id, at(5));

    // Replaced with no later request: when the newer version was shared, unless
    // that was before this one was even sent.
    for (const [asked, settled] of [
      [at(1), at(3)],
      [at(6), at(6)],
    ]) {
      const t = await task(w);
      await db.deliverable.create({
        data: {
          workspaceId,
          taskId: t.id,
          addedById: membershipId,
          kind: "LINK",
          url: "https://example.com/v2",
          version: 2,
          sharedAt: at(3),
        },
      });
      expected.set(await request(t, { asked, version: 2 }), settled);
    }

    // Nothing known: when it was sent.
    expected.set(await request(await task(w), { asked: at(9) }), at(9));

    const migration = readFileSync(
      fileURLToPath(
        new URL(
          "../../prisma/migrations/20261226100000_approval_settled_at/migration.sql",
          import.meta.url,
        ),
      ),
      "utf8",
    );
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      await client.query(`
        DROP TRIGGER "approvals_settled" ON "approvals";
        DROP FUNCTION "approvals_stamp_settled"();
        ALTER TABLE "approvals" DROP COLUMN "settled_at";
      `);
      await client.query(migration);
    } finally {
      await client.end();
    }

    const rows = await db.approval.findMany({ where: { workspaceId } });
    expect(Object.fromEntries(rows.map((row) => [row.id, row.settledAt]))).toEqual(
      Object.fromEntries(expected),
    );
  });
});
