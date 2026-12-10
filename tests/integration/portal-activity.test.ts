// S39: the portal Activity log against a real database. A real send, comment
// and decision are what the log tells; Internal comments, versions, owners and
// priorities, other companies' events and other workspaces' never appear, and a
// guessed cursor gets nothing.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { PORTAL_REGISTRY } from "../../src/server/portal/registry";
import { getPortalActivity } from "../../src/server/portal/read";
import { decidePortalApproval, postPortalComment } from "../../src/server/portal/write";
import type { WorkActor } from "../../src/server/work/actor";
import { sendToClient } from "../../src/server/work/client-approval";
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

const INTERNAL_COMMENT = "INTERNAL-COMMENT-SECRET";
const INTERNAL_TITLE = "INTERNAL-TASK-SECRET";
const OTHER_TITLE = "OTHER-COMPANY-TASK";
const STAFF_EMAIL_PART = "staff-secret";

async function person(
  workspaceId: string,
  role: WorkActor["role"],
  name: string,
  clientId: string | null = null,
  email = `${randomUUID()}@example.test`,
): Promise<WorkActor> {
  const user = await db.user.create({ data: { email, name } });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId },
  });
  return { workspaceId, membershipId: id, role, clientId };
}

async function build(seeded: { workspaceId: string; membershipId: string }) {
  const { workspaceId } = seeded;
  const admin: WorkActor = { ...seeded, role: "ADMIN" };
  const neha = await person(
    workspaceId,
    "MEMBER",
    "Neha Iyer",
    null,
    `${STAFF_EMAIL_PART}-${randomUUID()}@example.test`,
  );
  const data = forWorkspace(admin, db);
  const acme = await data.clients.create("Acme Retail");
  const northstar = await data.clients.create("Northstar");
  const anita = await person(workspaceId, "CLIENT", "Anita Rao", acme.id);
  const rohan = await person(workspaceId, "CLIENT", "Rohan Kulkarni", acme.id);
  const nina = await person(workspaceId, "CLIENT", "Nina Shah", northstar.id);
  const statuses = await workspaceStatuses(data);
  const id = (name: string) => statuses.find((s) => s.name === name)!.id;
  return { admin, neha, acme, northstar, anita, rohan, nina, id, workspaceId };
}
type World = Awaited<ReturnType<typeof build>>;

let number = 0;
async function taskFor(w: World, clientId: string, title: string, shared = false) {
  const n = ++number;
  const row = await db.task.create({
    data: {
      workspaceId: w.workspaceId,
      number: n,
      title,
      ownerId: w.neha.membershipId,
      assignedById: w.admin.membershipId,
      statusId: w.id("In progress"),
      clientId,
      visibility: shared ? "SHARED" : "INTERNAL",
    },
  });
  return { key: `T-${n}`, id: row.id };
}

const log = (
  w: World,
  taskId: string,
  field: string,
  oldValue: string | null,
  newValue: string | null,
  createdAt: string,
  actor: WorkActor = w.neha,
) =>
  db.activityEntry.create({
    data: {
      workspaceId: w.workspaceId,
      entityType: "task",
      entityId: taskId,
      actorId: actor.membershipId,
      source: "APP",
      field,
      oldValue,
      newValue,
      createdAt: new Date(createdAt),
    },
  });

async function version(w: World, taskId: string, n: number, sharedAt: string | null) {
  return db.deliverable.create({
    data: {
      workspaceId: w.workspaceId,
      taskId,
      kind: "LINK",
      url: `https://example.com/v${n}`,
      version: n,
      addedById: w.neha.membershipId,
      sharedAt: sharedAt ? new Date(sharedAt) : null,
    },
  });
}

const comment = (
  w: World,
  taskId: string,
  by: WorkActor,
  body: string,
  visibility: "INTERNAL" | "SHARED",
  createdAt: string,
) =>
  db.comment.create({
    data: {
      workspaceId: w.workspaceId,
      taskId,
      authorId: by.membershipId,
      body,
      visibility,
      createdAt: new Date(createdAt),
    },
  });

describe("what the log tells a client", () => {
  it("is a real send, comment and decision, in order, and nothing else", async () => {
    const seeded = await seedTwoWorkspaces(db);
    const w = await build(seeded.a);
    const t = await taskFor(w, w.acme.id, "Homepage design");
    // Before it was shared: Internal work the client must never hear of.
    await log(w, t.id, "owner", "m-old", "m-secret-owner", "2026-12-01T10:00:00Z");
    await log(w, t.id, "priority", "LOW", "URGENT", "2026-12-01T10:01:00Z");
    await comment(w, t.id, w.neha, INTERNAL_COMMENT, "INTERNAL", "2026-12-01T10:02:00Z");
    const draft = await version(w, t.id, 1, null);
    // The real send shares the task and version 1, and asks for approval.
    expect(await sendToClient(w.admin, t.key, draft.id, db)).toMatchObject({
      status: "ok",
    });
    // After: an Internal comment among Shared ones, and a Shared one.
    await comment(w, t.id, w.neha, INTERNAL_COMMENT, "INTERNAL", new Date().toISOString());
    const posted = await postPortalComment(w.anita, t.key, { body: "Looks good so far" }, db);
    expect(posted.status).toBe("ok");
    const pending = await db.approval.findFirstOrThrow({
      where: { taskId: t.id, status: "PENDING" },
    });
    expect(
      await decidePortalApproval(
        w.anita,
        t.key,
        pending.id,
        { decision: "approve", note: "Bigger headline" },
        db,
      ),
    ).toMatchObject({ status: "ok" });

    const page = (await getPortalActivity(w.anita, undefined, db))!;
    // The decision and the status it causes happen together, and the sending
    // writes three at once: only the order between those groups is fixed.
    const kinds = page.events.map((e) => e.kind);
    expect(kinds.slice(0, 2).sort()).toEqual(["approved", "status"]);
    expect(kinds[2]).toBe("comment");
    expect(kinds.slice(3).sort()).toEqual(["shared", "status", "version"]);
    expect(page.next).toBeNull();
    const by = (kind: string) => page.events.find((e) => e.kind === kind)?.by;
    expect(by("approved")).toEqual({ name: "Anita Rao", you: true });
    expect(by("comment")).toEqual({ name: "Anita Rao", you: true });
    expect(by("shared")).toEqual({ name: "Team member", you: false });
    expect(
      page.events
        .filter((e) => e.kind === "status")
        .map((e) => e.status)
        .sort(),
    ).toEqual(["Awaiting your approval", "Completed"]);
    // A colleague sees the same events with the names of others: not "You".
    const theirs = (await getPortalActivity(w.rohan, undefined, db))!;
    expect(
      theirs.events.find((e) => e.kind === "approved")?.by,
    ).toEqual({ name: "Anita Rao", you: false });
    expect(theirs.events.every((e) => e.by?.you !== true)).toBe(true);
    // Nothing of the Internal history, nor the comment texts, nor a person's email.
    const text = JSON.stringify([page, theirs]);
    for (const secret of [
      INTERNAL_COMMENT,
      "m-secret-owner",
      "URGENT",
      "Looks good so far",
      "Bigger headline",
      "@",
    ]) {
      expect(text, secret).not.toContain(secret);
    }
  });

  it("leaks nothing: Internal comments, events and versions, staff emails and assignees", async () => {
    const seeded = await seedTwoWorkspaces(db);
    const w = await build(seeded.a);
    const shared = await taskFor(w, w.acme.id, "Shared task", true);
    await log(w, shared.id, "visibility", "INTERNAL", "SHARED", "2026-12-01T10:00:00Z");
    // Internal records on the shared task itself.
    await comment(w, shared.id, w.neha, INTERNAL_COMMENT, "INTERNAL", "2026-12-02T10:00:00Z");
    await comment(w, shared.id, w.admin, `${INTERNAL_COMMENT} 2`, "INTERNAL", "2026-12-02T11:00:00Z");
    await version(w, shared.id, 1, null);
    await version(w, shared.id, 2, null);
    for (const [field, from, to] of [
      ["owner", "a", "m-secret-assignee"],
      ["assignedBy", "a", "m-secret-assigner"],
      ["priority", "LOW", "URGENT"],
      ["description", null, "INTERNAL-BRIEF"],
      ["title", "old", "INTERNAL-RENAME"],
      ["watcher", null, "m-secret-watcher"],
      ["tag", null, "internal-tag"],
      ["dueDate", null, "2027-01-01"],
      ["deliverable", null, "INTERNAL-DRAFT.pdf"],
      ["approval", null, "sent:2"],
      ["review", null, "sent"],
      ["comment", null, "INTERNAL"],
    ] as const) {
      await log(w, shared.id, field, from, to, "2026-12-03T10:00:00Z");
    }
    // Internal churn: the internal review status reads as work in progress.
    await log(w, shared.id, "status", "In progress", "Under review", "2026-12-03T11:00:00Z");
    await log(w, shared.id, "status", "Under review", "In progress", "2026-12-03T12:00:00Z");
    // An Internal task of their own company, with a shared-looking history.
    const internal = await taskFor(w, w.acme.id, INTERNAL_TITLE);
    await log(w, internal.id, "visibility", "INTERNAL", "SHARED", "2026-12-01T10:00:00Z");
    await log(w, internal.id, "status", "In progress", "Completed", "2026-12-04T10:00:00Z");
    await comment(w, internal.id, w.neha, "x", "SHARED", "2026-12-04T10:00:00Z");
    await version(w, internal.id, 1, "2026-12-04T10:00:00Z");
    // Another company's, in the same workspace.
    const other = await taskFor(w, w.northstar.id, OTHER_TITLE, true);
    await log(w, other.id, "visibility", "INTERNAL", "SHARED", "2026-12-01T10:00:00Z");
    await comment(w, other.id, w.nina, "hello", "SHARED", "2026-12-05T10:00:00Z");
    await version(w, other.id, 1, "2026-12-05T11:00:00Z");
    // Another workspace's company of the same name.
    const b = await build(seeded.b);
    const foreign = await taskFor(b, b.acme.id, "OTHER-WORKSPACE-TASK", true);
    await log(b, foreign.id, "visibility", "INTERNAL", "SHARED", "2026-12-01T10:00:00Z");
    await comment(b, foreign.id, b.anita, "hello", "SHARED", "2026-12-05T10:00:00Z");

    const page = (await getPortalActivity(w.anita, undefined, db))!;
    // Only the sharing of the one Shared task: all of the rest is Internal.
    expect(page.events.map((e) => [e.kind, e.title])).toEqual([
      ["shared", "Shared task"],
    ]);
    const text = JSON.stringify(page);
    for (const secret of [
      INTERNAL_COMMENT,
      INTERNAL_TITLE,
      OTHER_TITLE,
      "OTHER-WORKSPACE",
      "m-secret",
      "URGENT",
      "INTERNAL-",
      "internal-tag",
      "2027-01-01",
      "Under review",
      STAFF_EMAIL_PART,
      "@",
    ]) {
      expect(text, secret).not.toContain(secret);
    }
    // The other company and workspace read only theirs.
    const northstar = (await getPortalActivity(w.nina, undefined, db))!;
    expect(northstar.events.map((e) => e.title).sort()).toEqual([OTHER_TITLE, OTHER_TITLE, OTHER_TITLE]);
    const elsewhere = (await getPortalActivity(b.anita, undefined, db))!;
    expect(new Set(elsewhere.events.map((e) => e.title))).toEqual(
      new Set(["OTHER-WORKSPACE-TASK"]),
    );
  });

  it("gives the team and a company with nothing shared nothing", async () => {
    const seeded = await seedTwoWorkspaces(db);
    const w = await build(seeded.a);
    await taskFor(w, w.acme.id, "Internal only");
    expect(await getPortalActivity(w.anita, undefined, db)).toEqual({
      events: [],
      next: null,
    });
    for (const actor of [
      w.admin,
      w.neha,
      { ...w.admin, clientId: w.acme.id },
      { ...w.anita, clientId: null },
    ]) {
      expect(await getPortalActivity(actor, undefined, db)).toBeNull();
    }
  });
});

describe("the cursor", () => {
  it("is only ever a position in the viewer's own log: guessed, foreign and malformed ones get nothing or an empty page", async () => {
    const seeded = await seedTwoWorkspaces(db);
    const w = await build(seeded.a);
    const mine = await taskFor(w, w.acme.id, "Mine", true);
    const theirs = await taskFor(w, w.northstar.id, OTHER_TITLE, true);
    for (let n = 0; n < 60; n++) {
      await comment(w, mine.id, w.neha, `c${n}`, "SHARED", new Date(Date.UTC(2026, 11, 2, 10, n)).toISOString());
      await comment(w, theirs.id, w.nina, `n${n}`, "SHARED", new Date(Date.UTC(2026, 11, 2, 10, n)).toISOString());
    }
    await log(w, mine.id, "visibility", "INTERNAL", "SHARED", "2026-12-01T10:00:00Z");
    const first = (await getPortalActivity(w.anita, undefined, db))!;
    expect(first.events).toHaveLength(50);
    expect(first.next).not.toBeNull();
    const second = (await getPortalActivity(w.anita, first.next, db))!;
    expect(second.events).toHaveLength(11);
    expect(second.next).toBeNull();
    const ids = [...first.events, ...second.events].map((e) => e.id);
    expect(new Set(ids).size).toBe(61);
    expect(JSON.stringify([first, second])).not.toContain(OTHER_TITLE);

    for (const bad of [
      "",
      "garbage",
      randomUUID(),
      // An id of another company's comment, in a cursor of the right shape.
      `1:1:${(await db.comment.findFirstOrThrow({ where: { taskId: theirs.id } })).id}`,
      "1:9:00000000-0000-4000-8000-000000000000",
      "99999999999:5:00000000-0000-4000-8000-000000000000'; DROP TABLE tasks;--",
      42,
      {},
      [first.next],
    ]) {
      const answer = await getPortalActivity(w.anita, bad, db);
      expect(
        answer === null || JSON.stringify(answer).includes(OTHER_TITLE) === false,
        String(bad),
      ).toBe(true);
      if (answer) expect(answer.events.every((e) => e.title === "Mine")).toBe(true);
    }
    // Malformed ones are refused outright.
    for (const bad of ["", "garbage", randomUUID(), 42, {}, [first.next]]) {
      expect(await getPortalActivity(w.anita, bad, db), String(bad)).toBeNull();
    }
    // Staff cannot use one at all.
    expect(await getPortalActivity(w.admin, first.next, db)).toBeNull();
    expect(await db.task.count({ where: { workspaceId: w.workspaceId } })).toBe(2);
  });
});

describe("the registry entry", () => {
  it("probes the cursor and answers nothing to the team", async () => {
    const entry = PORTAL_REGISTRY.getPortalActivity;
    expect(entry.ownCompanyOnly).toBe(true);
    const seeded = await seedTwoWorkspaces(db);
    const w = await build(seeded.a);
    const t = await taskFor(w, w.acme.id, "Probed", true);
    await log(w, t.id, "visibility", "INTERNAL", "SHARED", "2026-12-01T10:00:00Z");
    const foreign = {
      taskKey: t.key,
      commentId: randomUUID(),
      clientId: w.northstar.id,
      invitationId: randomUUID(),
      approvalId: randomUUID(),
      versionId: randomUUID(),
    };
    expect(await entry.probe(w.admin, foreign, db)).toEqual({
      first: null,
      byForeignId: null,
      byGarbage: null,
    });
    const own = (await entry.probe(w.anita, foreign, db)) as {
      first: { events: unknown[] };
      byForeignId: { events: unknown[] };
      byGarbage: unknown;
    };
    expect(own.first.events).toHaveLength(1);
    // Nothing is older than a guessed position at the start of time.
    expect(own.byForeignId.events).toHaveLength(0);
    expect(own.byGarbage).toBeNull();
  });
});
