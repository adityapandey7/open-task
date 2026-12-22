// S44: what the no-login approval page reads and writes, against a real
// database. Opening a link changes nothing; a token reaches one request and
// nothing else (two workspaces, two companies, two requests); every kind of
// dead link answers the same; the first decision wins; a decided request stays
// readable, read-only, without the colleague's note; a file is served only for
// a working link.
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  inject,
  it,
  vi,
} from "vitest";
import {
  mintApprovalLink,
  revokeApprovalLinks,
} from "../../src/server/auth/approval-links";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import {
  decideLinkedApproval,
  getLinkedApproval,
  openLinkedFile,
  postLinkedComment,
} from "../../src/server/portal/link";
import { localStorage } from "../../src/server/storage";
import type { WorkActor } from "../../src/server/work/actor";
import {
  getClientApproval,
  sendToClient,
  withdrawApproval,
} from "../../src/server/work/client-approval";
import { getComments } from "../../src/server/work/comments";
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
let directory: string;
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "opentask-link-page-"));
  await createMigratedDatabase(url, configured);
});
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
  await rm(directory, { recursive: true, force: true });
});
beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", "s".repeat(40));
  vi.stubEnv("APPROVAL_LINK_SECRET", "");
});
afterEach(() => vi.unstubAllEnvs());

const DAY = 86_400_000;
const INTERNAL_NOTE = "INTERNAL-NOTE-ONLY-US";
const PHONE = "+919876543210";

async function person(
  workspaceId: string,
  role: WorkActor["role"],
  name: string,
  clientId: string | null = null,
) {
  const user = await db.user.create({
    data: {
      email: `${name.split(" ")[0].toLowerCase()}-${randomUUID()}@secret-mail.test`,
      name,
      phone: PHONE,
    },
  });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId },
  });
  const actor: WorkActor = { workspaceId, membershipId: id, role, clientId };
  return { actor, email: user.email };
}

async function build(seeded: { workspaceId: string; membershipId: string }) {
  const { workspaceId } = seeded;
  const admin: WorkActor = { ...seeded, role: "ADMIN" };
  const data = forWorkspace(admin, db);
  const neha = await person(workspaceId, "MEMBER", "Neha Iyer");
  const acme = await data.clients.create("Acme Retail");
  const northstar = await data.clients.create("Northstar");
  const anita = await person(workspaceId, "CLIENT", "Anita Rao", acme.id);
  const rohan = await person(workspaceId, "CLIENT", "Rohan Kulkarni", acme.id);
  const nina = await person(workspaceId, "CLIENT", "Nina Shah", northstar.id);
  const statuses = await workspaceStatuses(data);
  const id = (name: string) => statuses.find((s) => s.name === name)!.id;
  return { admin, data, neha, acme, northstar, anita, rohan, nina, id };
}
type World = Awaited<ReturnType<typeof build>>;

let number = 0;
/** A task of `company`, sent to the client: a request waits. */
async function sent(
  w: World,
  options: { company?: "acme" | "northstar"; file?: boolean } = {},
) {
  const n = ++number;
  const clientId = (options.company === "northstar" ? w.northstar : w.acme).id;
  const row = await db.task.create({
    data: {
      workspaceId: w.admin.workspaceId,
      number: n,
      title: `Task ${n} homepage`,
      ownerId: w.neha.actor.membershipId,
      assignedById: w.admin.membershipId,
      statusId: w.id("In progress"),
      clientId,
    },
  });
  const storageKey = randomUUID().replaceAll("-", "");
  // An earlier version and an internal comment that must never reach the page.
  await db.deliverable.create({
    data: {
      workspaceId: w.admin.workspaceId,
      taskId: row.id,
      addedById: w.neha.actor.membershipId,
      kind: "LINK",
      url: `https://example.com/EARLIER-VERSION-${n}`,
      version: 1,
    },
  });
  const version = await db.deliverable.create({
    data: options.file
      ? {
          workspaceId: w.admin.workspaceId,
          taskId: row.id,
          addedById: w.neha.actor.membershipId,
          kind: "FILE",
          fileName: "homepage.pdf",
          size: 120,
          storageKey,
          version: 2,
        }
      : {
          workspaceId: w.admin.workspaceId,
          taskId: row.id,
          addedById: w.neha.actor.membershipId,
          kind: "LINK",
          url: `https://example.com/work-${n}`,
          version: 2,
        },
  });
  await db.comment.create({
    data: {
      workspaceId: w.admin.workspaceId,
      taskId: row.id,
      authorId: w.neha.actor.membershipId,
      body: INTERNAL_NOTE,
      visibility: "INTERNAL",
    },
  });
  expect(await sendToClient(w.admin, `T-${n}`, version.id, db)).toMatchObject({
    status: "ok",
  });
  const approval = await db.approval.findFirstOrThrow({
    where: { taskId: row.id, status: "PENDING" },
  });
  await db.approvalLinkToken.deleteMany({ where: { approvalId: approval.id } });
  return { key: `T-${n}`, id: row.id, approvalId: approval.id, storageKey };
}

async function mint(
  w: World,
  approvalId: string,
  to: { actor: WorkActor },
  now?: Date,
): Promise<string> {
  const token = await w.data.transaction((tx) =>
    mintApprovalLink(
      tx,
      { approvalId, membershipId: to.actor.membershipId },
      now,
    ),
  );
  expect(token).toMatch(/^[0-9a-f]{64}$/);
  return token!;
}

const snapshot = async (taskId: string, approvalId: string) => ({
  approval: await db.approval.findUniqueOrThrow({ where: { id: approvalId } }),
  task: await db.task.findUniqueOrThrow({ where: { id: taskId } }),
  links: await db.approvalLinkToken.findMany({
    where: { approvalId },
    orderBy: { createdAt: "asc" },
  }),
  activity: await db.activityEntry.count({ where: { entityId: taskId } }),
  comments: await db.comment.count({ where: { taskId } }),
});

async function world() {
  const seeded = await seedTwoWorkspaces(db);
  return { a: await build(seeded.a), b: await build(seeded.b) };
}

const approve = { decision: "approve" };
const REFUSED = { status: "refused" };

describe("what the page may show", () => {
  it("is the one request, whitelisted: names only, nothing else about the task or the people", async () => {
    const { a } = await world();
    const t = await sent(a);
    const other = await sent(a);
    const token = await mint(a, t.approvalId, a.anita);
    const page = await getLinkedApproval(token, db);
    expect(page).toEqual({
      id: t.approvalId,
      state: "waiting",
      workspaceName: "Workspace a",
      viewer: { name: "Anita Rao", company: "Acme Retail" },
      // The seeded Admin has no name, so the page says so without an address.
      sentBy: "Team member",
      key: t.key,
      title: `Task ${t.key.slice(2)} homepage`,
      dueDate: null,
      version: 2,
      sentAt: expect.stringMatching(/^\d{1,2} \w{3} \d{4}, \d\d:\d\d IST$/),
      decision: null,
      source: {
        kind: "link",
        url: `https://example.com/work-${t.key.slice(2)}`,
        host: "example.com",
      },
    });
    const text = JSON.stringify(page);
    for (const hidden of [
      INTERNAL_NOTE,
      "EARLIER-VERSION",
      PHONE,
      "secret-mail.test",
      other.key,
      "Rohan",
      "Nina",
    ]) {
      expect(text, hidden).not.toContain(hidden);
    }
  });

  it("changes nothing however often it is opened (a scanner, a preview, a second tab)", async () => {
    const { a } = await world();
    const t = await sent(a);
    const token = await mint(a, t.approvalId, a.anita);
    const before = await snapshot(t.id, t.approvalId);
    const first = await getLinkedApproval(token, db);
    const second = await getLinkedApproval(token, db);
    expect(second).toEqual(first);
    expect(first).not.toBeNull();
    expect(await openLinkedFile(token, db, () => {
      throw new Error("a link version has no file");
    })).toBeNull();
    expect(await snapshot(t.id, t.approvalId)).toEqual(before);
    // Still deciding works, once.
    expect(await decideLinkedApproval(token, t.approvalId, approve, db)).toEqual({
      status: "ok",
      result: "approved",
    });
  });
});

describe("a token reaches one request", () => {
  it("not another request, company or workspace", async () => {
    const { a, b } = await world();
    const mine = await sent(a);
    const northstars = await sent(a, { company: "northstar" });
    const theirs = await sent(b);
    const anitas = await mint(a, mine.approvalId, a.anita);
    const ninas = await mint(a, northstars.approvalId, a.nina);
    const bobs = await mint(b, theirs.approvalId, b.anita);

    expect((await getLinkedApproval(anitas, db))?.key).toBe(mine.key);
    expect((await getLinkedApproval(ninas, db))?.key).toBe(northstars.key);
    expect((await getLinkedApproval(bobs, db))?.viewer.company).toBe("Acme Retail");
    expect((await getLinkedApproval(bobs, db))?.workspaceName).toBe("Workspace b");

    const before = [
      await snapshot(mine.id, mine.approvalId),
      await snapshot(northstars.id, northstars.approvalId),
      await snapshot(theirs.id, theirs.approvalId),
    ];
    // Anita's link, with other requests' ids, decides none of them.
    for (const target of [northstars.approvalId, theirs.approvalId, randomUUID(), "x"]) {
      expect(await decideLinkedApproval(anitas, target, approve, db)).toEqual(REFUSED);
    }
    expect(
      await decideLinkedApproval(ninas, mine.approvalId, approve, db),
    ).toEqual(REFUSED);
    expect([
      await snapshot(mine.id, mine.approvalId),
      await snapshot(northstars.id, northstars.approvalId),
      await snapshot(theirs.id, theirs.approvalId),
    ]).toEqual(before);
  });
});

describe("every link that does not work answers the same", () => {
  it("unknown, malformed, expired, revoked, withdrawn, replaced and a deactivated recipient", async () => {
    const { a } = await world();
    const unknown = "e".repeat(64);
    const expired = await sent(a);
    const expiredToken = await mint(a, expired.approvalId, a.anita, new Date(Date.now() - 15 * DAY));
    const revoked = await sent(a);
    const revokedToken = await mint(a, revoked.approvalId, a.anita);
    await a.data.transaction((tx) => revokeApprovalLinks(tx, revoked.approvalId));
    const withdrawn = await sent(a);
    const withdrawnToken = await mint(a, withdrawn.approvalId, a.anita);
    expect(await withdrawApproval(a.admin, withdrawn.key, withdrawn.approvalId, db)).toMatchObject({ status: "ok" });
    const replaced = await sent(a);
    const replacedToken = await mint(a, replaced.approvalId, a.anita);
    // A newer version sent: the old request is superseded.
    await db.approval.update({
      where: { id: replaced.approvalId },
      data: { status: "SUPERSEDED", supersededByVersion: 3 },
    });
    const deactivated = await sent(a);
    const deactivatedToken = await mint(a, deactivated.approvalId, a.rohan);
    await db.membership.update({
      where: { id: a.rohan.actor.membershipId },
      data: { deactivatedAt: new Date() },
    });
    for (const [reason, token, approvalId] of [
      ["unknown", unknown, expired.approvalId],
      ["malformed", "not-a-token", expired.approvalId],
      ["expired", expiredToken, expired.approvalId],
      ["revoked", revokedToken, revoked.approvalId],
      ["withdrawn", withdrawnToken, withdrawn.approvalId],
      ["replaced", replacedToken, replaced.approvalId],
      ["deactivated", deactivatedToken, deactivated.approvalId],
    ] as const) {
      expect(await getLinkedApproval(token, db), reason).toBeNull();
      expect(await decideLinkedApproval(token, approvalId, approve, db), reason).toEqual(REFUSED);
      expect(await postLinkedComment(token, { body: "Hello" }, db), reason).toEqual(REFUSED);
      expect(
        await openLinkedFile(token, db, () => {
          throw new Error("storage was reached");
        }),
        reason,
      ).toBeNull();
    }
    expect(await db.comment.count({ where: { viaLink: true } })).toBe(0);
  });

  it("a decide attempted after the request was withdrawn while the page was open", async () => {
    const { a } = await world();
    const t = await sent(a);
    const token = await mint(a, t.approvalId, a.anita);
    expect(await getLinkedApproval(token, db)).not.toBeNull();
    await withdrawApproval(a.admin, t.key, t.approvalId, db);
    const before = await snapshot(t.id, t.approvalId);
    expect(await decideLinkedApproval(token, t.approvalId, { decision: "changes", note: "Hi" }, db)).toEqual(REFUSED);
    expect(await getLinkedApproval(token, db)).toBeNull();
    expect(await snapshot(t.id, t.approvalId)).toEqual(before);
  });
});

describe("deciding", () => {
  it("is recorded by link under the recipient's name; the first decision wins; a colleague reads it read-only", async () => {
    const { a } = await world();
    const t = await sent(a);
    const anitas = await mint(a, t.approvalId, a.anita);
    const rohans = await mint(a, t.approvalId, a.rohan);

    expect(
      await decideLinkedApproval(anitas, t.approvalId, { decision: "approve", note: "PRIVATE-COLLEAGUE-NOTE" }, db),
    ).toEqual({ status: "ok", result: "approved" });
    const row = await db.approval.findUniqueOrThrow({ where: { id: t.approvalId } });
    expect(row).toMatchObject({
      status: "APPROVED",
      decidedVia: "TOKEN",
      decidedById: a.anita.actor.membershipId,
    });

    // Rohan's decision is too late and changes nothing.
    const before = await snapshot(t.id, t.approvalId);
    expect(
      await decideLinkedApproval(rohans, t.approvalId, { decision: "changes", note: "Nope" }, db),
    ).toEqual({ status: "decided" });
    expect(await snapshot(t.id, t.approvalId)).toEqual(before);

    // Both links now show the decided request, read-only.
    const mine = await getLinkedApproval(anitas, db);
    const his = await getLinkedApproval(rohans, db);
    expect(mine).toMatchObject({
      state: "approved",
      decision: { by: "Anita Rao", company: "Acme Retail", byLink: true, you: true },
    });
    expect(his).toMatchObject({
      state: "approved",
      decision: { by: "Anita Rao", company: "Acme Retail", byLink: true, you: false },
    });
    expect(JSON.stringify([mine, his])).not.toContain("PRIVATE-COLLEAGUE-NOTE");
    // And nobody can comment on a decided request from a link.
    expect(await postLinkedComment(rohans, { body: "More" }, db)).toEqual(REFUSED);

    // Staff see it as "by link".
    const staff = await getClientApproval(a.admin, t.key, db);
    expect(staff?.decided).toMatchObject({ result: "approved", byLink: true });
  });

  it("changes need a note, which is also posted as a Shared comment by link", async () => {
    const { a } = await world();
    const t = await sent(a);
    const token = await mint(a, t.approvalId, a.anita);
    const before = await snapshot(t.id, t.approvalId);
    expect(await decideLinkedApproval(token, t.approvalId, { decision: "changes", note: "  " }, db)).toMatchObject({ status: "invalid" });
    expect(
      await decideLinkedApproval(token, t.approvalId, { decision: "changes", note: "x".repeat(5001) }, db),
    ).toMatchObject({ status: "invalid" });
    expect(await snapshot(t.id, t.approvalId)).toEqual(before);
    expect(
      await decideLinkedApproval(token, t.approvalId, { decision: "changes", note: "Make the hero larger" }, db),
    ).toEqual({ status: "ok", result: "changes" });
    const comments = await getComments(a.admin, t.key, undefined, db);
    expect(comments?.comments.at(-1)).toMatchObject({
      body: "Make the hero larger",
      visibility: "SHARED",
      viaLink: true,
    });
    expect(await getLinkedApproval(token, db)).toMatchObject({
      state: "changes",
      decision: { byLink: true, you: true },
    });
  });

  it("a malformed decision is a programming error, not a refusal", async () => {
    const { a } = await world();
    const t = await sent(a);
    const token = await mint(a, t.approvalId, a.anita);
    await expect(
      decideLinkedApproval(token, t.approvalId, { decision: "maybe" }, db),
    ).rejects.toThrow(TypeError);
  });
});

describe("a comment by link", () => {
  it("is Shared, marked by link, written under the recipient's name, and decides nothing", async () => {
    const { a } = await world();
    const t = await sent(a);
    const token = await mint(a, t.approvalId, a.anita);
    const result = await postLinkedComment(token, { body: "Is tile two Services?" }, db);
    expect(result).toMatchObject({
      status: "ok",
      comment: { body: "Is tile two Services?" },
    });
    const row = await db.comment.findFirstOrThrow({ where: { taskId: t.id, viaLink: true } });
    expect(row).toMatchObject({
      visibility: "SHARED",
      authorId: a.anita.actor.membershipId,
      body: "Is tile two Services?",
    });
    expect((await db.approval.findUniqueOrThrow({ where: { id: t.approvalId } })).status).toBe("PENDING");
    // The link still works.
    expect(await getLinkedApproval(token, db)).toMatchObject({ state: "waiting" });
  });

  it("is plain text of 1 to 5,000 characters", async () => {
    const { a } = await world();
    const t = await sent(a);
    const token = await mint(a, t.approvalId, a.anita);
    expect(await postLinkedComment(token, { body: "   " }, db)).toMatchObject({ status: "invalid" });
    expect(await postLinkedComment(token, { body: "x".repeat(5001) }, db)).toMatchObject({ status: "invalid" });
    expect(await postLinkedComment(token, { body: "x".repeat(5000) }, db)).toMatchObject({ status: "ok" });
    await expect(postLinkedComment(token, { body: 5 }, db)).rejects.toThrow(TypeError);
  });
});

describe("the file", () => {
  it("is served only for a working link of a waiting request", async () => {
    const { a } = await world();
    const t = await sent(a, { file: true });
    const token = await mint(a, t.approvalId, a.anita);
    const storage = () => localStorage(directory);
    const pdf = Buffer.from(`%PDF-1.7\n${"x".repeat(100)}`);
    await storage().write(
      t.storageKey,
      (async function* () {
        yield pdf;
      })(),
    );
    const file = await openLinkedFile(token, db, storage);
    expect(file).toMatchObject({
      fileName: "homepage.pdf",
      contentType: "application/pdf",
      inline: true,
      size: pdf.length,
    });
    file?.content.destroy();
    expect(await getLinkedApproval(token, db)).toMatchObject({
      source: { kind: "file", name: "homepage.pdf", preview: "pdf" },
    });
    const refusing = () => {
      throw new Error("storage was reached");
    };
    expect(await openLinkedFile("a".repeat(64), db, refusing)).toBeNull();
    // Once decided the page is read-only and shows no file.
    await decideLinkedApproval(token, t.approvalId, approve, db);
    expect(await openLinkedFile(token, db, refusing)).toBeNull();
  });
});
