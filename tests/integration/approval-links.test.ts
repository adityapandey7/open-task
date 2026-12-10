// S43: no-login approval links against a real database. A link grants one
// request to one client user; every refusal (unknown, tampered, expired,
// revoked, withdrawn, superseded, deactivated recipient, another request,
// another company, another workspace) answers the same and changes nothing;
// a decision is recorded as TOKEN under the recipient's name, marks the link
// used and revokes every link of the request; the first decision wins.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import {
  decideByApprovalLink,
  hashApprovalLinkToken,
  mintApprovalLink,
  resolveApprovalLink,
  revokeApprovalLinks,
} from "../../src/server/auth/approval-links";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { decidePortalApproval } from "../../src/server/portal/write";
import type { WorkActor } from "../../src/server/work/actor";
import { sendToClient, withdrawApproval } from "../../src/server/work/client-approval";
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

type Role = WorkActor["role"];
const DAY = 86_400_000;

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
  const neha = await person(workspaceId, "MEMBER", "Neha Iyer");
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  const northstar = await data.clients.create("Northstar");
  const anita = await person(workspaceId, "CLIENT", "Anita Rao", acme.id);
  const rohan = await person(workspaceId, "CLIENT", "Rohan Kulkarni", acme.id);
  const nina = await person(workspaceId, "CLIENT", "Nina Shah", northstar.id);
  const statuses = await workspaceStatuses(data);
  const id = (name: string) => statuses.find((s) => s.name === name)!.id;
  return { admin, neha, acme, northstar, anita, rohan, nina, data, id };
}
type World = Awaited<ReturnType<typeof build>>;

let number = 0;
/** A task of Acme, sent to the client: a request waits. */
async function sent(w: World) {
  const n = ++number;
  const row = await db.task.create({
    data: {
      workspaceId: w.admin.workspaceId,
      number: n,
      title: `Task ${n}`,
      ownerId: w.neha.membershipId,
      assignedById: w.admin.membershipId,
      statusId: w.id("In progress"),
      clientId: w.acme.id,
    },
  });
  const version = await db.deliverable.create({
    data: {
      workspaceId: w.admin.workspaceId,
      taskId: row.id,
      addedById: w.neha.membershipId,
      kind: "LINK",
      url: `https://example.com/work-${n}`,
    },
  });
  expect(await sendToClient(w.admin, `T-${n}`, version.id, db)).toMatchObject({
    status: "ok",
  });
  const approval = await db.approval.findFirstOrThrow({
    where: { taskId: row.id, status: "PENDING" },
  });
  // Sending (S42) already made a link per recipient; these tests mint their own.
  await db.approvalLinkToken.deleteMany({ where: { approvalId: approval.id } });
  return { key: `T-${n}`, id: row.id, approvalId: approval.id };
}

/** A link for `to`, minted the way S42 will: inside a transaction. */
async function mint(
  w: World,
  approvalId: string,
  to: WorkActor,
  now?: Date,
): Promise<string | null> {
  return w.data.transaction((tx) =>
    mintApprovalLink(tx, { approvalId, membershipId: to.membershipId }, now),
  );
}

async function mintOrFail(w: World, approvalId: string, to: WorkActor, now?: Date) {
  const token = await mint(w, approvalId, to, now);
  expect(token).toMatch(/^[0-9a-f]{64}$/);
  return token!;
}

const approvalOf = (id: string) => db.approval.findUniqueOrThrow({ where: { id } });
const linksOf = (approvalId: string) =>
  db.approvalLinkToken.findMany({ where: { approvalId }, orderBy: { createdAt: "asc" } });
const snapshot = async (taskId: string, approvalId: string) => ({
  approval: await approvalOf(approvalId),
  task: await db.task.findUniqueOrThrow({ where: { id: taskId } }),
  activity: await db.activityEntry.count({ where: { entityId: taskId } }),
  comments: await db.comment.count({ where: { taskId } }),
});

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

const approve = { decision: "approve" };
const REFUSED = { status: "refused" };
const INVALID = { status: "invalid" };

describe("minting", () => {
  it("stores only a hash, for 14 days, and the link grants that request to that recipient", async () => {
    const { a } = await world();
    const t = await sent(a);
    const now = new Date();
    const token = await mintOrFail(a, t.approvalId, a.anita, now);

    const [row] = await linksOf(t.approvalId);
    expect(row).toMatchObject({
      workspaceId: a.admin.workspaceId,
      membershipId: a.anita.membershipId,
      tokenHash: hashApprovalLinkToken(token),
      usedAt: null,
      revokedAt: null,
    });
    expect(row.tokenHash).not.toBe(token);
    expect(row.expiresAt.getTime() - now.getTime()).toBe(14 * DAY);
    const found = await db.approvalLinkToken.count({ where: { tokenHash: token } });
    expect(found).toBe(0);

    expect(await resolveApprovalLink(token, { db })).toEqual({
      status: "valid",
      workspaceId: a.admin.workspaceId,
      approvalId: t.approvalId,
      membershipId: a.anita.membershipId,
      clientId: a.acme.id,
      taskNumber: Number(t.key.slice(2)),
    });
  });

  it("gives every link its own token", async () => {
    const { a } = await world();
    const t = await sent(a);
    const first = await mintOrFail(a, t.approvalId, a.anita);
    const second = await mintOrFail(a, t.approvalId, a.anita);
    expect(first).not.toBe(second);
  });

  it("refuses a recipient who could not use it: another company, deactivated, staff", async () => {
    const { a } = await world();
    const t = await sent(a);
    expect(await mint(a, t.approvalId, a.nina)).toBeNull();
    expect(await mint(a, t.approvalId, a.neha)).toBeNull();
    await db.membership.update({
      where: { id: a.rohan.membershipId },
      data: { deactivatedAt: new Date() },
    });
    expect(await mint(a, t.approvalId, a.rohan)).toBeNull();
    expect(await linksOf(t.approvalId)).toEqual([]);
  });

  it("refuses a request that no longer waits, or is not in this workspace", async () => {
    const { a, b } = await world();
    const t = await sent(a);
    const other = await sent(b);
    expect(await withdrawApproval(a.admin, t.key, t.approvalId, db)).toMatchObject({
      status: "ok",
    });
    expect(await mint(a, t.approvalId, a.anita)).toBeNull();
    // B's request through A's scope: not found, nothing written.
    expect(await mint(a, other.approvalId, a.anita)).toBeNull();
    expect(await mint(a, other.approvalId, b.anita)).toBeNull();
    expect(await db.approvalLinkToken.count({ where: { approvalId: other.approvalId } })).toBe(0);
  });
});

describe("refusals answer alike and change nothing", () => {
  it("unknown, malformed and tampered tokens", async () => {
    const { a } = await world();
    const t = await sent(a);
    const token = await mintOrFail(a, t.approvalId, a.anita);
    const before = await snapshot(t.id, t.approvalId);
    const tampered = `${token.slice(0, -1)}${token.endsWith("0") ? "1" : "0"}`;
    for (const bad of [
      tampered,
      "0".repeat(64),
      token.toUpperCase(),
      `${token}0`,
      token.slice(1),
      "",
      undefined,
      { token },
      hashApprovalLinkToken(token),
    ]) {
      expect(await resolveApprovalLink(bad, { db })).toEqual(INVALID);
      expect(await decideByApprovalLink(bad, approve, { db })).toEqual(REFUSED);
    }
    expect(await snapshot(t.id, t.approvalId)).toEqual(before);
  });

  it("an expired link", async () => {
    const { a } = await world();
    const t = await sent(a);
    const old = await mintOrFail(a, t.approvalId, a.anita, new Date(Date.now() - 15 * DAY));
    const before = await snapshot(t.id, t.approvalId);
    expect(await resolveApprovalLink(old, { db })).toEqual(INVALID);
    expect(await decideByApprovalLink(old, approve, { db })).toEqual(REFUSED);
    // One minted now works until 14 days have passed, not after.
    const fresh = await mintOrFail(a, t.approvalId, a.anita);
    const soon = new Date(Date.now() + 13 * DAY);
    const late = new Date(Date.now() + 15 * DAY);
    expect(await resolveApprovalLink(fresh, { db, now: soon })).toMatchObject({ status: "valid" });
    expect(await resolveApprovalLink(fresh, { db, now: late })).toEqual(INVALID);
    expect(await decideByApprovalLink(fresh, approve, { db, now: late })).toEqual(REFUSED);
    expect(await snapshot(t.id, t.approvalId)).toEqual(before);
  });

  it("a revoked link", async () => {
    const { a } = await world();
    const t = await sent(a);
    const token = await mintOrFail(a, t.approvalId, a.anita);
    const other = await mintOrFail(a, t.approvalId, a.rohan);
    expect(await a.data.transaction((tx) => revokeApprovalLinks(tx, t.approvalId))).toBe(2);
    const before = await snapshot(t.id, t.approvalId);
    for (const revoked of [token, other]) {
      expect(await resolveApprovalLink(revoked, { db })).toEqual(INVALID);
      expect(await decideByApprovalLink(revoked, approve, { db })).toEqual(REFUSED);
    }
    expect(await snapshot(t.id, t.approvalId)).toEqual(before);
    // Even once a portal decision closes the request, it stays dead.
    expect(
      await decidePortalApproval(
        { ...a.anita, clientId: a.acme.id },
        t.key,
        t.approvalId,
        approve,
        db,
      ),
    ).toMatchObject({ status: "ok" });
    expect(await resolveApprovalLink(token, { db })).toEqual(INVALID);
  });

  it("a deactivated recipient, though the request still waits for others", async () => {
    const { a } = await world();
    const t = await sent(a);
    const token = await mintOrFail(a, t.approvalId, a.anita);
    const rohans = await mintOrFail(a, t.approvalId, a.rohan);
    await db.membership.update({
      where: { id: a.anita.membershipId },
      data: { deactivatedAt: new Date() },
    });
    const before = await snapshot(t.id, t.approvalId);
    expect(await resolveApprovalLink(token, { db })).toEqual(INVALID);
    expect(await decideByApprovalLink(token, approve, { db })).toEqual(REFUSED);
    expect(await snapshot(t.id, t.approvalId)).toEqual(before);
    expect(await resolveApprovalLink(rohans, { db })).toMatchObject({ status: "valid" });
  });

  it("a recipient moved to another company", async () => {
    const { a } = await world();
    const t = await sent(a);
    const token = await mintOrFail(a, t.approvalId, a.anita);
    await db.membership.update({
      where: { id: a.anita.membershipId },
      data: { clientId: a.northstar.id },
    });
    const before = await snapshot(t.id, t.approvalId);
    expect(await resolveApprovalLink(token, { db })).toEqual(INVALID);
    expect(await decideByApprovalLink(token, approve, { db })).toEqual(REFUSED);
    expect(await snapshot(t.id, t.approvalId)).toEqual(before);
  });

  it("another company's client user, even with a forged link row", async () => {
    const { a } = await world();
    const t = await sent(a);
    const token = "c".repeat(64);
    await db.approvalLinkToken.create({
      data: {
        workspaceId: a.admin.workspaceId,
        approvalId: t.approvalId,
        membershipId: a.nina.membershipId,
        tokenHash: hashApprovalLinkToken(token),
        expiresAt: new Date(Date.now() + DAY),
      },
    });
    const before = await snapshot(t.id, t.approvalId);
    expect(await resolveApprovalLink(token, { db })).toEqual(INVALID);
    expect(await decideByApprovalLink(token, approve, { db })).toEqual(REFUSED);
    expect(await snapshot(t.id, t.approvalId)).toEqual(before);
  });

  it("another request than the link's", async () => {
    const { a } = await world();
    const t = await sent(a);
    const u = await sent(a);
    const token = await mintOrFail(a, t.approvalId, a.anita);
    const beforeT = await snapshot(t.id, t.approvalId);
    const beforeU = await snapshot(u.id, u.approvalId);
    expect(
      await decideByApprovalLink(token, { ...approve, approvalId: u.approvalId }, { db }),
    ).toEqual(REFUSED);
    expect(await snapshot(t.id, t.approvalId)).toEqual(beforeT);
    expect(await snapshot(u.id, u.approvalId)).toEqual(beforeU);
  });

  it("another workspace: a link reaches only its own workspace's request", async () => {
    const { a, b } = await world();
    const t = await sent(a);
    const other = await sent(b);
    const bToken = await mintOrFail(b, other.approvalId, b.anita);
    const before = await snapshot(t.id, t.approvalId);
    expect(await resolveApprovalLink(bToken, { db })).toMatchObject({
      workspaceId: b.admin.workspaceId,
      approvalId: other.approvalId,
    });
    expect(
      await decideByApprovalLink(bToken, { ...approve, approvalId: t.approvalId }, { db }),
    ).toEqual(REFUSED);
    expect(await snapshot(t.id, t.approvalId)).toEqual(before);
    // The database refuses a row that mixes workspaces.
    await expect(
      db.approvalLinkToken.create({
        data: {
          workspaceId: b.admin.workspaceId,
          approvalId: t.approvalId,
          membershipId: b.anita.membershipId,
          tokenHash: hashApprovalLinkToken("d".repeat(64)),
          expiresAt: new Date(Date.now() + DAY),
        },
      }),
    ).rejects.toThrow();
    await expect(
      db.approvalLinkToken.create({
        data: {
          workspaceId: a.admin.workspaceId,
          approvalId: t.approvalId,
          membershipId: b.anita.membershipId,
          tokenHash: hashApprovalLinkToken("e".repeat(64)),
          expiresAt: new Date(Date.now() + DAY),
        },
      }),
    ).rejects.toThrow();
  });

  it("the database refuses to store anything but a hash", async () => {
    const { a } = await world();
    const t = await sent(a);
    await expect(
      db.approvalLinkToken.create({
        data: {
          workspaceId: a.admin.workspaceId,
          approvalId: t.approvalId,
          membershipId: a.anita.membershipId,
          tokenHash: "not-a-hash",
          expiresAt: new Date(Date.now() + DAY),
        },
      }),
    ).rejects.toThrow();
  });
});

describe("closing a request revokes its links", () => {
  it("on withdraw", async () => {
    const { a } = await world();
    const t = await sent(a);
    const token = await mintOrFail(a, t.approvalId, a.anita);
    expect(await withdrawApproval(a.admin, t.key, t.approvalId, db)).toMatchObject({
      status: "ok",
    });
    expect((await linksOf(t.approvalId)).every((link) => link.revokedAt)).toBe(true);
    const before = await snapshot(t.id, t.approvalId);
    expect(await resolveApprovalLink(token, { db })).toEqual(INVALID);
    expect(await decideByApprovalLink(token, approve, { db })).toEqual(REFUSED);
    expect(await snapshot(t.id, t.approvalId)).toEqual(before);
  });

  it("on supersede, however it is written", async () => {
    const { a } = await world();
    const t = await sent(a);
    const token = await mintOrFail(a, t.approvalId, a.anita);
    await db.approval.update({
      where: { id: t.approvalId },
      data: { status: "SUPERSEDED", supersededByVersion: 2 },
    });
    expect((await linksOf(t.approvalId)).every((link) => link.revokedAt)).toBe(true);
    expect(await resolveApprovalLink(token, { db })).toEqual(INVALID);
    expect(await decideByApprovalLink(token, approve, { db })).toEqual(REFUSED);
  });

  it("on a portal decision, which still records PORTAL", async () => {
    const { a } = await world();
    const t = await sent(a);
    const token = await mintOrFail(a, t.approvalId, a.anita);
    expect(
      await decidePortalApproval(
        { ...a.rohan, clientId: a.acme.id },
        t.key,
        t.approvalId,
        approve,
        db,
      ),
    ).toMatchObject({ status: "ok" });
    const approval = await approvalOf(t.approvalId);
    expect(approval.decidedVia).toBe("PORTAL");
    const [link] = await linksOf(t.approvalId);
    expect(link.revokedAt).toEqual(approval.decidedAt);
    expect(link.usedAt).toBeNull();
    expect(await resolveApprovalLink(token, { db })).toMatchObject({ status: "decided" });
    expect(await decideByApprovalLink(token, approve, { db })).toMatchObject({
      status: "decided",
      you: false,
    });
  });
});

describe("deciding with a link", () => {
  it("records the decision as TOKEN under the recipient, marks the link used and revokes the rest", async () => {
    const { a } = await world();
    const t = await sent(a);
    const token = await mintOrFail(a, t.approvalId, a.anita);
    const rohans = await mintOrFail(a, t.approvalId, a.rohan);
    expect(
      await decideByApprovalLink(token, { ...approve, approvalId: t.approvalId }, { db }),
    ).toMatchObject({ status: "ok", result: "approved", version: 1 });

    const approval = await approvalOf(t.approvalId);
    expect(approval).toMatchObject({
      status: "APPROVED",
      decidedById: a.anita.membershipId,
      decidedVia: "TOKEN",
    });
    const links = await linksOf(t.approvalId);
    const used = links.find((link) => link.membershipId === a.anita.membershipId)!;
    const other = links.find((link) => link.membershipId === a.rohan.membershipId)!;
    expect(used.usedAt).not.toBeNull();
    expect(used.revokedAt).toEqual(approval.decidedAt);
    expect(other.usedAt).toBeNull();
    expect(other.revokedAt).toEqual(approval.decidedAt);
    // The same history a portal decision writes, by the recipient.
    const entries = await db.activityEntry.findMany({
      where: { entityId: t.id, field: "approval", newValue: "approved:1" },
    });
    expect(entries.map((e) => e.actorId)).toEqual([a.anita.membershipId]);
    expect(await resolveApprovalLink(rohans, { db })).toMatchObject({ status: "decided" });
  });

  it("posts a Request-changes note as the recipient's Shared comment", async () => {
    const { a } = await world();
    const t = await sent(a);
    const token = await mintOrFail(a, t.approvalId, a.anita);
    expect(
      await decideByApprovalLink(token, { decision: "changes", note: "Bigger logo" }, { db }),
    ).toMatchObject({ status: "ok", result: "changes" });
    expect(await approvalOf(t.approvalId)).toMatchObject({
      status: "CHANGES_REQUESTED",
      decidedVia: "TOKEN",
      note: "Bigger logo",
    });
    expect(
      await db.comment.findMany({
        where: { taskId: t.id },
        select: { authorId: true, body: true, visibility: true },
      }),
    ).toEqual([{ authorId: a.anita.membershipId, body: "Bigger logo", visibility: "SHARED" }]);
  });

  it("refuses a missing note without using the link", async () => {
    const { a } = await world();
    const t = await sent(a);
    const token = await mintOrFail(a, t.approvalId, a.anita);
    expect(
      await decideByApprovalLink(token, { decision: "changes", note: "" }, { db }),
    ).toMatchObject({ status: "invalid" });
    expect((await approvalOf(t.approvalId)).status).toBe("PENDING");
    expect((await linksOf(t.approvalId))[0]).toMatchObject({ usedAt: null, revokedAt: null });
  });

  it("records no second decision when the link is used again", async () => {
    const { a } = await world();
    const t = await sent(a);
    const token = await mintOrFail(a, t.approvalId, a.anita);
    expect(await decideByApprovalLink(token, approve, { db })).toMatchObject({ status: "ok" });
    const before = await snapshot(t.id, t.approvalId);
    const usedAt = (await linksOf(t.approvalId))[0].usedAt;
    expect(
      await decideByApprovalLink(token, { decision: "changes", note: "Wait" }, { db }),
    ).toMatchObject({ status: "decided", result: "approved", you: true });
    expect(await decideByApprovalLink(token, approve, { db })).toMatchObject({
      status: "decided",
    });
    expect(await snapshot(t.id, t.approvalId)).toEqual(before);
    expect((await linksOf(t.approvalId))[0].usedAt).toEqual(usedAt);
    expect(await resolveApprovalLink(token, { db })).toMatchObject({ status: "decided" });
  });

  it("lets only the first of two links decide at once", async () => {
    const { a } = await world();
    const t = await sent(a);
    const token = await mintOrFail(a, t.approvalId, a.anita);
    const rohans = await mintOrFail(a, t.approvalId, a.rohan);
    const outcomes = await Promise.all([
      decideByApprovalLink(token, approve, { db }),
      decideByApprovalLink(rohans, { decision: "changes", note: "No" }, { db }),
    ]);
    const statuses = outcomes.map((o) => o.status).sort();
    expect(statuses).toEqual(["decided", "ok"]);
    const approval = await approvalOf(t.approvalId);
    expect(approval.decidedVia).toBe("TOKEN");
    const links = await linksOf(t.approvalId);
    expect(links.filter((link) => link.usedAt !== null)).toHaveLength(1);
    expect(links.find((link) => link.usedAt)!.membershipId).toBe(approval.decidedById);
    expect(
      await db.activityEntry.count({ where: { entityId: t.id, field: "approval" } }),
    ).toBe(2); // sent, then one decision
  });

  it("refuses once the task is no longer shared with the client", async () => {
    const { a } = await world();
    const t = await sent(a);
    const token = await mintOrFail(a, t.approvalId, a.anita);
    await db.task.update({ where: { id: t.id }, data: { visibility: "INTERNAL" } });
    const before = await snapshot(t.id, t.approvalId);
    expect(await resolveApprovalLink(token, { db })).toEqual(INVALID);
    expect(await decideByApprovalLink(token, approve, { db })).toEqual(REFUSED);
    expect(await snapshot(t.id, t.approvalId)).toEqual(before);
  });
});
