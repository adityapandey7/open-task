// S31: a client user reaches their own company's Shared records and nothing
// else. Two workspaces, each with clients X and Y, every portal function and
// every staff function probed as an X user.
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  inject,
  it,
} from "vitest";
import { startingChoices } from "../../src/lib/notification-prefs";
import { canOpen } from "../../src/server/policy/areas";
import { forWorkspace } from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { findActiveActor } from "../../src/server/identity";
import { notify } from "../../src/server/notify";
import { PORTAL_REGISTRY } from "../../src/server/portal/registry";
import {
  getPortalActivity,
  getPortalApproval,
  getPortalApprovalCount,
  getPortalApprovals,
  getPortalComments,
  getPortalCompany,
  getPortalDecision,
  getPortalDeliverable,
  getPortalHome,
  getPortalProjects,
  getPortalTask,
} from "../../src/server/portal/read";
import { getPortalPeople } from "../../src/server/portal/people";
import { openPortalFile } from "../../src/server/portal/files";
import { postPortalComment } from "../../src/server/portal/write";
import { localStorage } from "../../src/server/storage";
import type { WorkActor } from "../../src/server/work/actor";
import * as bulk from "../../src/server/work/bulk";
import * as approvalMessages from "../../src/server/work/approval-messages";
import * as approvalReminder from "../../src/server/work/approval-reminder";
import * as checklist from "../../src/server/work/checklist";
import * as customFields from "../../src/server/work/custom-fields";
import * as customValues from "../../src/server/work/custom-values";
import * as clientApproval from "../../src/server/work/client-approval";
import * as clients from "../../src/server/work/clients";
import * as comments from "../../src/server/work/comments";
import * as recurrence from "../../src/server/work/recurrence";
import * as subtasksWork from "../../src/server/work/subtasks";
import * as deliverables from "../../src/server/work/deliverables";
import * as emailReply from "../../src/server/work/email-reply";
import * as report from "../../src/server/work/report";
import * as emailSource from "../../src/server/work/email-source";
import * as history from "../../src/server/work/history";
import * as imports from "../../src/server/work/imports";
import * as importMapping from "../../src/server/work/import-mapping";
import * as importRun from "../../src/server/work/import-run";
import * as exportWork from "../../src/server/work/export";
import * as workspaceExport from "../../src/server/work/workspace-export";
import * as dataRequests from "../../src/server/work/data-requests";
import * as calendar from "../../src/server/work/calendar";
import * as capture from "../../src/server/work/capture";
import * as kanban from "../../src/server/work/kanban";
import * as myWork from "../../src/server/work/my-work";
import * as notifications from "../../src/server/work/notifications";
import * as preferences from "../../src/server/work/notification-preferences";
import * as projects from "../../src/server/work/projects";
import * as quickAdd from "../../src/server/work/quick-add";
import * as rulePages from "../../src/server/work/rule-pages";
import * as savedViews from "../../src/server/work/saved-views";
import * as split from "../../src/server/work/split";
import * as statusSettings from "../../src/server/work/status-settings";
import * as tagSettings from "../../src/server/work/tag-settings";
import * as taskPanels from "../../src/server/work/task-panels";
import * as taskStatus from "../../src/server/work/task-status";
import * as workspaceMode from "../../src/server/work/workspace-mode";
import * as templates from "../../src/server/work/templates";
import * as templateSetup from "../../src/server/work/template-setup";
import { TEST_TEMPLATE } from "../support/test-template";
import * as tasks from "../../src/server/work/tasks";
import * as dashboard from "../../src/server/work/dashboard";
import * as taskQuery from "../../src/server/work/task-query";
import { parseTaskQuery } from "../../src/lib/task-query";
import * as watchersTags from "../../src/server/work/watchers-tags";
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
  directory = await mkdtemp(join(tmpdir(), "opentask-portal-"));
  await createMigratedDatabase(url, configured);
});
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
  await rm(directory, { recursive: true, force: true });
});

const store = () => localStorage(directory);
const PDF = Buffer.from(`%PDF-1.7\n${"x".repeat(100)}`);
const upload = () => ({
  name: "banners.pdf",
  size: PDF.length,
  content: (async function* () {
    yield PDF;
  })(),
});

const SECRET_INTERNAL = "INTERNAL-ONLY-NOTE";
const SHARED_NOTE = "Shared with the client";
/** A version of every Shared task that was never shared. */
const INTERNAL_DRAFT = "https://example.com/INTERNAL-DRAFT";

interface Seeded {
  key: string;
  /** An Internal comment, and (on a Shared task) a Shared one. */
  internalCommentId: string;
  sharedCommentId: string | null;
  deliverableId: string | null;
  storageKey: string | null;
  /** A request waiting on this task (S36 probes), if one was seeded. */
  approvalId: string | null;
}
interface Company {
  id: string;
  user: WorkActor;
  internal: Seeded;
  shared: Seeded;
  /** Shared too, with a link deliverable. */
  sharedLink: Seeded;
  /** A pending invitation sent by a colleague of `user`, not by `user`. */
  invitationId: string;
}
interface Site {
  workspaceId: string;
  admin: WorkActor;
  /** A saved view shared with the team (S53). */
  viewId: string;
  x: Company;
  y: Company;
}

async function member(
  workspaceId: string,
  role: WorkActor["role"],
  clientId: string | null,
): Promise<WorkActor> {
  const user = await db.user.create({
    data: { email: `${randomUUID()}@example.test`, name: `The ${role}` },
  });
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId },
  });
  return { workspaceId, membershipId: id, role, clientId };
}

async function seedTask(
  admin: WorkActor,
  clientId: string,
  options: { shared: boolean; deliverable: "file" | "link" | null },
): Promise<Seeded> {
  const made = await tasks.createTask(
    admin,
    {
      title: `Task ${randomUUID().slice(0, 6)}`,
      description: "",
      clientId,
      projectId: "",
      ownerId: admin.membershipId,
      statusId: "",
      priority: "MEDIUM",
      startDate: "",
      dueDate: "",
    },
    db,
  );
  if (made.status !== "ok") throw new Error(JSON.stringify(made));
  const { key } = made;
  if (options.shared) {
    await db.task.update({
      where: {
        workspaceId_number: {
          workspaceId: admin.workspaceId,
          number: Number(key.slice(2)),
        },
      },
      data: { visibility: "SHARED" },
    });
  }
  const post = async (visibility: "INTERNAL" | "SHARED", body: string) => {
    const result = await comments.postComment(
      admin,
      key,
      { body, visibility, mentions: [] },
      db,
    );
    if (result.status !== "ok") throw new Error(JSON.stringify(result));
    return result.comment.id;
  };
  const internalCommentId = await post("INTERNAL", SECRET_INTERNAL);
  const sharedCommentId = options.shared
    ? await post("SHARED", SHARED_NOTE)
    : null;
  if (options.deliverable === "file") {
    expect(
      await deliverables.uploadFile(admin, key, upload(), "", db, store),
    ).toEqual({ status: "ok" });
  } else if (options.deliverable === "link") {
    expect(
      await deliverables.saveLink(
        admin,
        key,
        "https://example.com/proof",
        "",
        db,
      ),
    ).toEqual({ status: "ok" });
  }
  const row = await forWorkspace(admin, db).deliverables.find(
    (await forWorkspace(admin, db).tasks.findByNumber(Number(key.slice(2))))!
      .id,
  );
  if (options.shared && row) {
    // The first version was shared; a newer one stays internal (S34).
    await db.deliverable.update({
      where: { id: row.id },
      data: { sharedAt: new Date("2026-12-04T11:00:00Z") },
    });
    expect(
      await deliverables.saveLink(admin, key, INTERNAL_DRAFT, row.id, db),
    ).toEqual({ status: "ok" });
  }
  return {
    key,
    internalCommentId,
    sharedCommentId,
    deliverableId: row?.id ?? null,
    storageKey: row?.storageKey ?? null,
    approvalId: null,
  };
}

/** A request waiting on the task, about its first version. */
async function requestOn(
  workspaceId: string,
  requestedById: string,
  seeded: Seeded,
): Promise<void> {
  if (!seeded.deliverableId) return;
  const task = await db.task.findFirstOrThrow({
    where: { workspaceId, number: Number(seeded.key.slice(2)) },
  });
  const { id } = await db.approval.create({
    data: {
      workspaceId,
      taskId: task.id,
      deliverableId: seeded.deliverableId,
      requestedById,
    },
  });
  seeded.approvalId = id;
}

async function site(label: string, fillers: number): Promise<Site> {
  const { id: workspaceId } = await db.workspace.create({
    data: { name: `Workspace ${label}` },
  });
  const admin = await member(workspaceId, "ADMIN", null);
  const data = forWorkspace(admin, db);
  const [x, y] = await Promise.all([
    data.clients.create(`Client X ${label}`),
    data.clients.create(`Client Y ${label}`),
  ]);
  // So that this workspace's numbers do not exist in the other one.
  for (let i = 0; i < fillers; i++) {
    await seedTask(admin, x.id, { shared: false, deliverable: null });
  }
  const company = async (id: string, first: "file" | "link"): Promise<Company> => {
    const colleague = await member(workspaceId, "CLIENT", id);
    const invitation = await db.invitation.create({
      data: {
        workspaceId,
        email: `${randomUUID()}@example.test`,
        role: "CLIENT",
        clientId: id,
        invitedById: colleague.membershipId,
        tokenHash: randomUUID(),
        expires: new Date(Date.now() + 5 * 86_400_000),
      },
    });
    return {
      id,
      user: await member(workspaceId, "CLIENT", id),
      internal: await seedTask(admin, id, {
        shared: false,
        deliverable: first === "file" ? "link" : "file",
      }),
      shared: await seedTask(admin, id, { shared: true, deliverable: first }),
      sharedLink: await seedTask(admin, id, { shared: true, deliverable: "link" }),
      invitationId: invitation.id,
    };
  };
  // A view the Admin shared with the whole team (S53): no client user's to see.
  const view = await db.savedView.create({
    data: {
      workspaceId,
      ownerId: admin.membershipId,
      surface: "TASKS",
      name: "Shared with everyone",
      nameKey: "shared with everyone",
      query: "group=client",
      shared: true,
    },
  });
  const made = {
    workspaceId,
    admin,
    viewId: view.id,
    x: await company(x.id, "file"),
    y: await company(y.id, "file"),
  };
  // Requests that the other company's inbox must never show. Not on A's X
  // Shared tasks: their own tests read those versions' decisions.
  const targets = [
    made.x.internal,
    made.y.internal,
    made.y.shared,
    made.y.sharedLink,
    ...(label === "A" ? [] : [made.x.shared, made.x.sharedLink]),
  ];
  for (const seeded of targets) {
    await requestOn(workspaceId, admin.membershipId, seeded);
  }
  return made;
}

let a: Site;
let b: Site;
beforeAll(async () => {
  a = await site("A", 0);
  b = await site("B", 12);
});

const nothing = (value: unknown): boolean => {
  if (value === null || value === undefined || value === false) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") {
    const { status, ...rest } = value as Record<string, unknown>;
    if (typeof status === "string") {
      return [
        "denied",
        "gone",
        "no-clients",
        "not-allowed",
        "cannot-watch",
        // The no-login page's answer to every link that does not work (S44).
        "refused",
        // The workspace export's download answers every refusal alike (E11 S91).
        "unavailable",
      ].includes(status);
    }
    return Object.values(rest).every(nothing);
  }
  return false;
};

describe("what an X user reads of their own Shared tasks", () => {
  it("is the whitelisted fields, with Shared comments only", async () => {
    const { user, shared } = a.x;
    const task = await getPortalTask(user, shared.key, db);
    expect(task).toMatchObject({ key: shared.key, status: "Not started" });
    expect(Object.keys(task!).sort()).toEqual([
      "category",
      "description",
      "dueDate",
      "key",
      "project",
      "status",
      "title",
    ]);
    const page = await getPortalComments(user, shared.key, undefined, db);
    expect(page!.comments.map((c) => c.body)).toEqual([SHARED_NOTE]);
    expect(JSON.stringify(page)).not.toContain(SECRET_INTERNAL);
    expect(Object.keys(page!.comments[0]).sort()).toEqual([
      "at",
      "author",
      "body",
      "byLink",
      "id",
      "mine",
      "side",
    ]);
    expect(page!.comments[0]).toMatchObject({
      author: "The ADMIN",
      side: "team",
      mine: false,
    });
    const file = await getPortalDeliverable(user, shared.key, db);
    // Only the shared version; the newer internal one is not even counted.
    expect(file!.versions).toHaveLength(1);
    expect(file!.versions[0]).toMatchObject({
      kind: "file",
      name: "banners.pdf",
      version: 1,
      current: true,
      decision: null,
    });
    expect(JSON.stringify(file)).not.toContain(shared.storageKey);
    expect(JSON.stringify(file)).not.toContain("INTERNAL-DRAFT");
    const link = await getPortalDeliverable(user, a.x.sharedLink.key, db);
    expect(link!.versions).toHaveLength(1);
    expect(link!.versions[0]).toMatchObject({ kind: "link", host: "example.com" });
    expect(JSON.stringify(link)).not.toContain("INTERNAL-DRAFT");
    expect(await getPortalCompany(user, db)).toEqual({ name: "Client X A" });
  });
});

describe("the project list (S33)", () => {
  it("is the viewer's own company's Shared tasks and nothing else", async () => {
    const keys = async (user: WorkActor) =>
      (await getPortalProjects(user, db))!
        .flatMap((project) => project.tasks)
        .map((task) => task.key)
        .sort();
    expect(await keys(a.x.user)).toEqual([a.x.shared.key, a.x.sharedLink.key].sort());
    expect(await keys(a.y.user)).toEqual([a.y.shared.key, a.y.sharedLink.key].sort());
    expect(await keys(b.x.user)).toEqual([b.x.shared.key, b.x.sharedLink.key].sort());
    const text = JSON.stringify(await getPortalProjects(a.x.user, db));
    for (const hidden of [a.x.internal.key, a.y.shared.key, b.x.shared.key]) {
      expect(text).not.toContain(`"${hidden}"`);
    }
    // Tasks with no project read as one group, named null.
    expect((await getPortalProjects(a.x.user, db))!.map((p) => p.name)).toEqual([null]);
    expect(Object.keys((await getPortalProjects(a.x.user, db))![0].tasks[0]).sort()).toEqual([
      "category",
      "dueDate",
      "key",
      "status",
      "title",
    ]);
  });

  it("is empty for a company with nothing shared, and null for the team", async () => {
    const site = await db.workspace.create({ data: { name: "Quiet" } });
    const admin = await member(site.id, "ADMIN", null);
    const quiet = await forWorkspace(admin, db).clients.create("Quiet Co");
    await seedTask(admin, quiet.id, { shared: false, deliverable: null });
    const user = await member(site.id, "CLIENT", quiet.id);
    expect(await getPortalProjects(user, db)).toEqual([]);
    expect(await getPortalProjects(admin, db)).toBeNull();
  });
});

describe("the portal Home (S38)", () => {
  it("lists and counts the viewer's own company's Shared tasks and requests and nothing else", async () => {
    const home = (await getPortalHome(a.x.user, db))!;
    const keys = home.recent.map((task) => task.key).sort();
    expect(keys).toEqual([a.x.shared.key, a.x.sharedLink.key].sort());
    // X's Shared tasks have no pending request seeded in site A.
    expect(home.counts.awaiting).toBe(0);
    expect(home.requests).toEqual([]);
    const text = JSON.stringify(home);
    for (const hidden of [
      a.x.internal.key,
      a.y.shared.key,
      a.y.sharedLink.key,
      b.x.shared.key,
    ]) {
      expect(text).not.toContain(`"${hidden}"`);
    }
    // B's X has requests on its Shared tasks (and Y's and Internal ones, which
    // do not count): only its own two.
    const other = (await getPortalHome(b.x.user, db))!;
    expect(other.counts.awaiting).toBe(2);
    expect(other.requests.map((r) => r.key).sort()).toEqual(
      [b.x.shared.key, b.x.sharedLink.key].sort(),
    );
    expect(await getPortalHome(a.admin, db)).toBeNull();
  });
});

describe("a client user's comment (S33)", () => {
  const countComments = (workspaceId: string) =>
    db.comment.count({ where: { workspaceId } });

  it("is Shared, theirs and visible to the team, and to their colleague but not another company", async () => {
    // Not `shared`: later tests count that task's comments.
    const shared = a.x.sharedLink;
    const colleague = await member(a.workspaceId, "CLIENT", a.x.id);
    const before = await countComments(a.workspaceId);
    const result = await postPortalComment(
      a.x.user,
      shared.key,
      // A forged visibility is not read.
      { body: "  Please make the logo bigger.  ", visibility: "INTERNAL" },
      db,
    );
    expect(result).toMatchObject({
      status: "ok",
      comment: { author: "The CLIENT", side: "client", mine: true, body: "Please make the logo bigger." },
    });
    expect(await countComments(a.workspaceId)).toBe(before + 1);
    const stored = await db.comment.findFirstOrThrow({
      where: { workspaceId: a.workspaceId, body: "Please make the logo bigger." },
    });
    expect(stored.visibility).toBe("SHARED");
    // The team reads it with the rest.
    const staff = await comments.getComments(a.admin, shared.key, undefined, db);
    expect(staff!.comments.at(-1)).toMatchObject({
      body: "Please make the logo bigger.",
      visibility: "SHARED",
      author: "The CLIENT",
    });
    // A colleague reads it as someone else's; another company reads nothing.
    const theirs = await getPortalComments(colleague, shared.key, undefined, db);
    expect(theirs!.comments.at(-1)).toMatchObject({ side: "client", mine: false });
    expect(await getPortalComments(a.y.user, shared.key, undefined, db)).toBeNull();
    // The post is in the task's activity, saying who and what kind, not the text.
    const entries = await db.activityEntry.findMany({
      where: { workspaceId: a.workspaceId, field: "comment", actorId: a.x.user.membershipId },
    });
    expect(entries.map((e) => e.newValue)).toEqual(["SHARED"]);
  });

  it("is refused for every task they may not comment on, and changes nothing", async () => {
    const before = await countComments(a.workspaceId);
    const beforeB = await countComments(b.workspaceId);
    for (const target of [
      a.x.internal.key, // their own company's Internal task
      a.y.shared.key, // another company's
      a.y.internal.key,
      b.x.shared.key, // another workspace's
      "T-99999",
      "nonsense",
      undefined,
    ]) {
      expect(
        await postPortalComment(a.x.user, target, { body: "Hello" }, db),
        String(target),
      ).toEqual({ status: "denied" });
    }
    expect(await countComments(a.workspaceId)).toBe(before);
    expect(await countComments(b.workspaceId)).toBe(beforeB);
  });

  it("is refused for the team and for anyone who is no longer a client user", async () => {
    const before = await countComments(a.workspaceId);
    const guest = await member(a.workspaceId, "GUEST", null);
    for (const actor of [
      a.admin,
      await member(a.workspaceId, "MANAGER", null),
      await member(a.workspaceId, "MEMBER", null),
      guest,
      { ...a.admin, clientId: a.x.id }, // a forged company
      { ...a.x.user, clientId: null },
    ]) {
      expect(
        await postPortalComment(actor, a.x.shared.key, { body: "Hello" }, db),
      ).toEqual({ status: "denied" });
    }
    // Deactivated, or moved to another company, after the session was read.
    const gone = await member(a.workspaceId, "CLIENT", a.x.id);
    const moved = await member(a.workspaceId, "CLIENT", a.x.id);
    await db.membership.update({
      where: { id: gone.membershipId },
      data: { deactivatedAt: new Date() },
    });
    await db.membership.update({
      where: { id: moved.membershipId },
      data: { clientId: a.y.id },
    });
    for (const actor of [gone, moved]) {
      expect(
        await postPortalComment(actor, a.x.shared.key, { body: "Hello" }, db),
      ).toEqual({ status: "denied" });
    }
    expect(await countComments(a.workspaceId)).toBe(before);
  });

  it("is refused when empty or too long, and a Shared task turned Internal takes none", async () => {
    const before = await countComments(a.workspaceId);
    expect(await postPortalComment(a.x.user, a.x.shared.key, { body: " \n " }, db)).toEqual({
      status: "invalid",
      error: "Write a comment before posting.",
    });
    expect(
      await postPortalComment(a.x.user, a.x.shared.key, { body: "x".repeat(5_001) }, db),
    ).toMatchObject({ status: "invalid" });
    for (const body of [undefined, null, 4, { toString: () => "x" }]) {
      await expect(
        postPortalComment(a.x.user, a.x.shared.key, { body }, db),
      ).rejects.toThrow(TypeError);
    }
    expect(await postPortalComment(a.x.user, a.x.shared.key, "Hello", db).catch(() => "threw")).toBe(
      "threw",
    );
    expect(await countComments(a.workspaceId)).toBe(before);

    const number = Number(a.x.sharedLink.key.slice(2));
    const where = { workspaceId_number: { workspaceId: a.workspaceId, number } };
    await db.task.update({ where, data: { visibility: "INTERNAL" } });
    try {
      expect(
        await postPortalComment(a.x.user, a.x.sharedLink.key, { body: "Late" }, db),
      ).toEqual({ status: "denied" });
    } finally {
      await db.task.update({ where, data: { visibility: "SHARED" } });
    }
    expect(await countComments(a.workspaceId)).toBe(before);
  });
});

describe("decisions on shared versions (S34)", () => {
  it("shows the decision to the company, as (you) only to the one who made it, and never to another company", async () => {
    const { admin, workspaceId } = a;
    const colleague = await member(workspaceId, "CLIENT", a.x.id);
    const task = await db.task.findFirstOrThrow({
      where: { workspaceId, number: Number(a.x.sharedLink.key.slice(2)) },
    });
    const version = await db.deliverable.findFirstOrThrow({
      where: { taskId: task.id, sharedAt: { not: null } },
    });
    await db.approval.create({
      data: {
        workspaceId,
        taskId: task.id,
        deliverableId: version.id,
        status: "CHANGES_REQUESTED",
        requestedById: admin.membershipId,
        decidedById: a.x.user.membershipId,
        decidedAt: new Date("2026-12-08T16:20:00Z"),
        decidedVia: "PORTAL",
        note: "Bigger headline, please",
      },
    });
    const mine = await getPortalDeliverable(a.x.user, a.x.sharedLink.key, db);
    expect(mine!.versions[0].decision).toEqual({
      status: "changes",
      by: "The CLIENT",
      you: true,
      at: "8 Dec 2026, 21:50",
      note: "Bigger headline, please",
    });
    const theirs = await getPortalDeliverable(colleague, a.x.sharedLink.key, db);
    expect(theirs!.versions[0].decision).toMatchObject({ you: false });
    expect(JSON.stringify(theirs)).not.toContain("@");
    // Another company, and the same task key of another workspace.
    expect(
      await getPortalDeliverable(a.y.user, a.x.sharedLink.key, db),
    ).toBeNull();
    // The staff view names the company, and sees the internal version too.
    const staff = await deliverables.getDeliverable(admin, a.x.sharedLink.key, db);
    expect(staff!.versions.map((v) => [v.version, v.sharedAt !== null])).toEqual([
      [2, false],
      [1, true],
    ]);
    expect(staff!.versions[1].decision).toMatchObject({
      status: "changes",
      company: "Client X A",
      note: "Bigger headline, please",
    });
    // A second request on the same task is allowed once the first is decided.
    await db.approval.create({
      data: {
        workspaceId,
        taskId: task.id,
        deliverableId: version.id,
        requestedById: admin.membershipId,
      },
    });
    await expect(
      db.approval.create({
        data: {
          workspaceId,
          taskId: task.id,
          deliverableId: version.id,
          requestedById: admin.membershipId,
        },
      }),
    ).rejects.toThrow();
  });
});

describe("registered portal functions probed as an X user", () => {
  const foreign = (
    site: Site,
    company: "x" | "y",
    seeded: "internal" | "shared" | "sharedLink",
  ) => {
    const record = site[company][seeded];
    return {
      taskKey: record.key,
      commentId: record.internalCommentId,
      clientId: site[company].id,
      invitationId: site[company].invitationId,
      approvalId: record.approvalId ?? randomUUID(),
      versionId: record.deliverableId ?? randomUUID(),
    };
  };
  // Another company's, Internal ones, and (past A's numbers) workspace B's.
  const cases = [
    ["another company's Shared task", () => foreign(a, "y", "shared")],
    ["another company's Shared task with a link", () => foreign(a, "y", "sharedLink")],
    ["another company's Internal task", () => foreign(a, "y", "internal")],
    ["their own company's Internal task", () => foreign(a, "x", "internal")],
    ["the other workspace's X Shared task", () => foreign(b, "x", "shared")],
    ["the other workspace's Y Shared task", () => foreign(b, "y", "shared")],
    ["the other workspace's Internal task", () => foreign(b, "x", "internal")],
  ] as const;

  it("has numbers in B that A does not have", () => {
    expect(Number(b.x.shared.key.slice(2))).toBeGreaterThan(
      Number(a.y.sharedLink.key.slice(2)),
    );
  });

  for (const [name, entry] of Object.entries(PORTAL_REGISTRY)) {
    if ("ownCompanyOnly" in entry && entry.ownCompanyOnly) continue;
    it.each(cases)(`${name} finds nothing for %s`, async (_label, target) => {
      expect(nothing(await entry.probe(a.x.user, target(), db))).toBe(true);
    });
  }

  it("finds nothing for any function when a comment id of another task is the cursor", async () => {
    for (const cursor of [
      a.y.shared.sharedCommentId,
      a.x.shared.internalCommentId, // Internal comment of their own task
      a.x.sharedLink.sharedCommentId, // Shared comment of another of their tasks
      b.x.shared.sharedCommentId,
      "not-an-id",
      "",
    ]) {
      expect(
        await getPortalComments(a.x.user, a.x.shared.key, cursor, db),
        String(cursor),
      ).toBeNull();
    }
    // A real Shared comment of this very task is a cursor.
    expect(
      await getPortalComments(a.x.user, a.x.shared.key, a.x.shared.sharedCommentId, db),
    ).toMatchObject({ comments: [], earlier: 0 });
  });

  it("answers the same for a missing task as for a foreign one", async () => {
    const missing = await getPortalTask(a.x.user, "T-99999", db);
    const foreignTask = await getPortalTask(a.x.user, a.y.shared.key, db);
    expect(missing).toBeNull();
    expect(foreignTask).toStrictEqual(missing);
    expect(await getPortalComments(a.x.user, "T-99999", undefined, db)).toStrictEqual(
      await getPortalComments(a.x.user, a.y.shared.key, undefined, db),
    );
  });

  it("is not found by counting: only their own Shared tasks answer", async () => {
    const highest = Number(b.y.sharedLink.key.slice(2)) + 5;
    const own = new Set([a.x.shared.key, a.x.sharedLink.key]);
    const answered: string[] = [];
    for (let n = 0; n <= highest; n++) {
      const key = `T-${n}`;
      const results = [
        await getPortalTask(a.x.user, key, db),
        await getPortalComments(a.x.user, key, undefined, db),
        await getPortalDeliverable(a.x.user, key, db),
      ];
      if (results.some((r) => r !== null)) {
        answered.push(key);
        expect(results.every((r) => r !== null), key).toBe(true);
      }
    }
    expect(new Set(answered)).toEqual(own);
  });

  it("treats malformed keys as missing", async () => {
    for (const key of [
      undefined,
      null,
      "",
      "T-0",
      "T--1",
      "t-1",
      "1",
      "T-1; DROP TABLE tasks",
      "T-99999999999999999999",
      { toString: () => a.x.shared.key },
      [a.x.shared.key],
      0,
    ]) {
      expect(await getPortalTask(a.x.user, key, db), String(key)).toBeNull();
    }
  });

  it("is empty for anyone who is not a client user", async () => {
    const staff = [
      a.admin,
      await member(a.workspaceId, "MANAGER", null),
      await member(a.workspaceId, "MEMBER", null),
      await member(a.workspaceId, "GUEST", null),
      // A forged actor: a staff role that names a company.
      { ...a.admin, clientId: a.x.id },
    ];
    for (const actor of staff) {
      for (const entry of Object.values(PORTAL_REGISTRY)) {
        expect(
          nothing(
            await entry.probe(
              actor,
              {
                taskKey: a.x.shared.key,
                commentId: a.x.shared.sharedCommentId!,
                clientId: a.y.id,
                invitationId: a.x.invitationId,
                approvalId: a.y.shared.approvalId!,
                versionId: a.x.shared.deliverableId!,
              },
              db,
            ),
          ),
        ).toBe(true);
      }
    }
    // And a client user without a company.
    const lost = { ...a.x.user, clientId: null };
    expect(await getPortalTask(lost, a.x.shared.key, db)).toBeNull();
    expect(await getPortalCompany(lost, db)).toBeNull();
  });
});

describe("phone numbers and WhatsApp choices (S40)", () => {
  it("are in no portal read, whoever's they are", async () => {
    // Everyone in workspace B has a number and WhatsApp on, the viewer included.
    const users = await db.user.findMany({
      where: { membership: { is: { workspaceId: b.workspaceId } } },
      select: { id: true },
    });
    const phones: string[] = [];
    for (const [index, { id }] of users.entries()) {
      const phone = `+9198${String(index).padStart(2, "0")}${randomUUID().replace(/\D/g, "").padEnd(6, "7").slice(0, 6)}`;
      phones.push(phone);
      await db.user.update({
        where: { id },
        data: { phone, whatsappOptInAt: new Date() },
      });
    }
    expect(phones.length).toBeGreaterThan(3);
    const user = b.x.user;
    const reads = {
      company: await getPortalCompany(user, db),
      projects: await getPortalProjects(user, db),
      home: await getPortalHome(user, db),
      activity: await getPortalActivity(user, undefined, db),
      task: await getPortalTask(user, b.x.shared.key, db),
      comments: await getPortalComments(user, b.x.shared.key, undefined, db),
      deliverable: await getPortalDeliverable(user, b.x.shared.key, db),
      count: await getPortalApprovalCount(user, db),
      waiting: await getPortalApprovals(user, "waiting", db),
      decided: await getPortalApprovals(user, "decided", db),
      approval: await getPortalApproval(user, b.x.shared.approvalId!, db),
      decision: await getPortalDecision(user, b.x.shared.key, db),
      people: await getPortalPeople(user, db),
    };
    // The reads answered (nothing is hidden by there being nothing to read).
    expect(reads.task).not.toBeNull();
    expect(reads.people!.people.length).toBeGreaterThan(0);
    const text = JSON.stringify(reads);
    for (const phone of phones) {
      expect(text).not.toContain(phone);
      expect(text).not.toContain(phone.slice(1));
    }
    expect(text.toLowerCase()).not.toMatch(/phone|whatsapp/);
  });
});

describe("the approvals inbox (S36)", () => {
  interface Inbox {
    workspaceId: string;
    admin: WorkActor;
    x: WorkActor;
    colleague: WorkActor;
    y: WorkActor;
    xId: string;
    keys: Record<string, Seeded>;
    approvals: Record<string, string>;
  }
  let inbox: Inbox;

  async function request(
    workspaceId: string,
    admin: WorkActor,
    seeded: Seeded,
    data: Record<string, unknown>,
    deliverableId = seeded.deliverableId!,
  ) {
    const task = await db.task.findFirstOrThrow({
      where: { workspaceId, number: Number(seeded.key.slice(2)) },
    });
    const made = await db.approval.create({
      data: {
        workspaceId,
        taskId: task.id,
        deliverableId,
        requestedById: admin.membershipId,
        ...data,
      },
    });
    return made.id;
  }

  beforeAll(async () => {
    const { id: workspaceId } = await db.workspace.create({
      data: { name: "Inbox" },
    });
    const admin = await member(workspaceId, "ADMIN", null);
    const data = forWorkspace(admin, db);
    const [x, y] = await Promise.all([
      data.clients.create("Inbox X"),
      data.clients.create("Inbox Y"),
    ]);
    const viewer = await member(workspaceId, "CLIENT", x.id);
    const colleague = await member(workspaceId, "CLIENT", x.id);
    const other = await member(workspaceId, "CLIENT", y.id);
    const task = (client: string, shared: boolean, deliverable: "file" | "link") =>
      seedTask(admin, client, { shared, deliverable });
    const keys = {
      w1: await task(x.id, true, "file"),
      w2: await task(x.id, true, "link"),
      d1: await task(x.id, true, "file"),
      d2: await task(x.id, true, "link"),
      r1: await task(x.id, true, "file"),
      wd: await task(x.id, true, "link"),
      hidden: await task(x.id, false, "file"),
      unshared: await task(x.id, true, "file"),
      other: await task(y.id, true, "file"),
    };
    const draft = async (seeded: Seeded) =>
      (
        await db.deliverable.findFirstOrThrow({
          where: { taskId: (await db.task.findFirstOrThrow({ where: { workspaceId, number: Number(seeded.key.slice(2)) } })).id, version: 2 },
        })
      ).id;
    const approvals: Record<string, string> = {
      w1: await request(workspaceId, admin, keys.w1, { requestedAt: new Date("2026-12-09T09:00:00Z") }),
      w2: await request(workspaceId, admin, keys.w2, { requestedAt: new Date("2026-12-08T09:00:00Z") }),
      d1: await request(workspaceId, admin, keys.d1, {
        status: "APPROVED",
        decidedById: colleague.membershipId,
        decidedAt: new Date("2026-12-06T09:40:00Z"),
        decidedVia: "PORTAL",
        note: "Looks great",
      }),
      d2: await request(workspaceId, admin, keys.d2, {
        status: "CHANGES_REQUESTED",
        decidedById: viewer.membershipId,
        decidedAt: new Date("2026-12-09T10:05:00Z"),
        decidedVia: "PORTAL",
        note: "Bigger headline",
      }),
      r1: await request(workspaceId, admin, keys.r1, {
        status: "SUPERSEDED",
        supersededByVersion: 2,
        settledAt: new Date("2026-12-02T08:00:00Z"),
      }),
      wd:await request(workspaceId, admin, keys.wd, { status: "SUPERSEDED" }),
      hidden: await request(workspaceId, admin, keys.hidden, {}),
      // About a version that was never shared.
      unshared: await request(workspaceId, admin, keys.unshared, {}, await draft(keys.unshared)),
      other: await request(workspaceId, admin, keys.other, {}),
    };
    // Version 2 of the replaced one was shared on 1 Dec, a day before it took over.
    await db.deliverable.update({
      where: { id: await draft(keys.r1) },
      data: { sharedAt: new Date("2026-12-01T08:00:00Z") },
    });
    inbox = { workspaceId, admin, x: viewer, colleague, y: other, xId: x.id, keys, approvals };
  });

  const keysOf = (page: { items: { key: string }[] } | null) =>
    page!.items.map((item) => item.key);

  it("lists only their company's waiting requests, newest sent first", async () => {
    const { keys } = inbox;
    const page = await getPortalApprovals(inbox.x, "waiting", db);
    expect(keysOf(page)).toEqual([keys.w1.key, keys.w2.key]);
    expect(page!.waiting).toBe(2);
    expect(await getPortalApprovalCount(inbox.x, db)).toBe(2);
    expect(await getPortalApprovalCount(inbox.colleague, db)).toBe(2);
    expect(keysOf(await getPortalApprovals(inbox.y, "waiting", db))).toEqual([keys.other.key]);
    expect(await getPortalApprovalCount(inbox.y, db)).toBe(1);
    // Anything but "decided" is the first tab.
    expect(keysOf(await getPortalApprovals(inbox.x, "nonsense", db))).toEqual(keysOf(page));
    // Another workspace's client users see none of it.
    expect(keysOf(await getPortalApprovals(a.x.user, "waiting", db))).not.toContain(keys.w1.key);
  });

  it("leaves out requests on Internal tasks and about versions that were never shared", async () => {
    const { keys } = inbox;
    const text = JSON.stringify([
      await getPortalApprovals(inbox.x, "waiting", db),
      await getPortalApprovals(inbox.x, "decided", db),
    ]);
    for (const hidden of [keys.hidden.key, keys.unshared.key, keys.other.key]) {
      expect(text).not.toContain(`"${hidden}"`);
    }
    expect(text).not.toContain("INTERNAL-DRAFT");
    // A task taken back to Internal drops out at once, and returns.
    const where = {
      workspaceId_number: {
        workspaceId: inbox.workspaceId,
        number: Number(keys.w2.key.slice(2)),
      },
    };
    await db.task.update({ where, data: { visibility: "INTERNAL" } });
    try {
      expect(keysOf(await getPortalApprovals(inbox.x, "waiting", db))).toEqual([keys.w1.key]);
      expect(await getPortalApprovalCount(inbox.x, db)).toBe(1);
    } finally {
      await db.task.update({ where, data: { visibility: "SHARED" } });
    }
  });

  it("lists decided and replaced requests, newest first, and not withdrawn ones", async () => {
    const { keys } = inbox;
    const page = await getPortalApprovals(inbox.x, "decided", db);
    expect(page!.items.map((item) => [item.key, item.state])).toEqual([
      [keys.d2.key, "changes"],
      [keys.d1.key, "approved"],
      [keys.r1.key, "replaced"],
    ]);
    expect(page!.waiting).toBe(2);
    expect(page!.items[0].decision).toEqual({
      by: "The CLIENT",
      you: true,
      at: "9 Dec 2026, 15:35",
      note: "Bigger headline",
    });
    expect(page!.items[1].decision).toMatchObject({ you: false, note: "Looks great" });
    expect(page!.items[2]).toMatchObject({
      decision: null,
      replacedBy: 2,
      replacedOn: "2 Dec 2026",
    });
    // The colleague sees the viewer's decision as someone else's.
    const theirs = await getPortalApprovals(inbox.colleague, "decided", db);
    expect(theirs!.items.map((item) => item.decision?.you)).toEqual([false, true, undefined]);
  });

  it("says only whitelisted things: names, no email, no storage key", async () => {
    const page = await getPortalApprovals(inbox.x, "waiting", db);
    expect(Object.keys(page!.items[0]).sort()).toEqual([
      "dueDate",
      "decision",
      "id",
      "key",
      "project",
      "replacedBy",
      "replacedOn",
      "sentAt",
      "sentBy",
      "sentOn",
      "source",
      "state",
      "taskStatus",
      "title",
      "version",
      "versionId",
      "withdrawnAt",
    ].sort());
    expect(page!.items[0]).toMatchObject({
      version: 1,
      sentBy: "The ADMIN",
      source: { kind: "file", name: "banners.pdf", type: "PDF", preview: "pdf" },
    });
    expect(page!.items[1].source).toEqual({
      kind: "link",
      url: "https://example.com/proof",
      host: "example.com",
    });
    const text = JSON.stringify([page, await getPortalApprovals(inbox.x, "decided", db)]);
    expect(text).not.toContain("@");
    expect(text).not.toContain(inbox.keys.w1.storageKey!);
  });

  it("explains what became of a request that no longer waits, to its own company only", async () => {
    const { approvals } = inbox;
    expect(await getPortalApproval(inbox.x, approvals.w1, db)).toMatchObject({ state: "waiting" });
    expect(await getPortalApproval(inbox.x, approvals.d1, db)).toMatchObject({ state: "approved" });
    expect(await getPortalApproval(inbox.x, approvals.wd, db)).toMatchObject({ state: "withdrawn" });
    for (const id of [
      approvals.other, // another company's
      approvals.hidden, // on an Internal task
      approvals.unshared, // about a version never shared
      randomUUID(),
      "not-an-id",
      "",
      undefined,
      null,
      4,
      { toString: () => approvals.w1 },
    ]) {
      expect(await getPortalApproval(inbox.x, id, db), String(id)).toBeNull();
    }
    expect(await getPortalApproval(inbox.y, approvals.w1, db)).toBeNull();
    expect(await getPortalApproval(inbox.admin, approvals.w1, db)).toBeNull();
    expect(await getPortalApprovals(inbox.admin, "waiting", db)).toBeNull();
    expect(await getPortalApprovalCount(inbox.admin, db)).toBeNull();
  });

  it("is only the actor's company, whatever a forged one claims", async () => {
    const forged = { ...inbox.x, clientId: inbox.y.clientId };
    // The company is the actor's own: a forged actor is the other company's.
    expect(keysOf(await getPortalApprovals(forged, "waiting", db))).toEqual([inbox.keys.other.key]);
    const noCompany = { ...inbox.x, clientId: null };
    expect(await getPortalApprovals(noCompany, "waiting", db)).toBeNull();
  });
});

describe("the portal file route's function (S36)", () => {
  let own: Seeded;
  let internalFile: Seeded;
  beforeAll(async () => {
    own = await seedTask(a.admin, a.x.id, { shared: true, deliverable: "file" });
    internalFile = await seedTask(a.admin, a.x.id, { shared: false, deliverable: "file" });
  });

  it("gives a client user the shared file of their company's Shared task, to show or save", async () => {
    const file = await openPortalFile(a.x.user, own.key, own.deliverableId, db, store);
    expect(file).toMatchObject({
      fileName: "banners.pdf",
      contentType: "application/pdf",
      inline: true,
      size: PDF.length,
    });
    const chunks: Buffer[] = [];
    for await (const chunk of file!.content) chunks.push(Buffer.from(chunk));
    expect(Buffer.concat(chunks).equals(PDF)).toBe(true);
  });

  it("answers null alike for everything else", async () => {
    const refusing = () => {
      throw new Error("storage was reached");
    };
    const files = await readdir(directory);
    const targets: [string, unknown, unknown][] = [
      ["their Internal task's file", internalFile.key, internalFile.deliverableId],
      ["another company's file", a.y.shared.key, a.y.shared.deliverableId],
      ["another workspace's file", b.x.shared.key, b.x.shared.deliverableId],
      ["a file of another task under this key", own.key, a.y.shared.deliverableId],
      ["a link's version", a.x.sharedLink.key, a.x.sharedLink.deliverableId],
      ["a guessed version", own.key, randomUUID()],
      ["the storage key", own.key, own.storageKey],
      ["a path", own.key, "../x"],
      ["nothing", own.key, undefined],
      ["a number", own.key, 4],
      ["no task", "T-99999", own.deliverableId],
      ["a malformed task", "nonsense", own.deliverableId],
    ];
    for (const [label, key, id] of targets) {
      expect(await openPortalFile(a.x.user, key, id, db, refusing), label).toBeNull();
    }
    for (const actor of [
      a.admin,
      await member(a.workspaceId, "MEMBER", null),
      await member(a.workspaceId, "GUEST", null),
      { ...a.x.user, clientId: null },
      { ...a.admin, clientId: a.x.id },
      a.y.user,
    ]) {
      expect(
        await openPortalFile(actor, own.key, own.deliverableId, db, refusing),
      ).toBeNull();
    }
    expect(await readdir(directory)).toEqual(files);
  });

  it("does not show a version the team never shared", async () => {
    // Version 2 of a Shared task is the internal draft, a link: nothing to open.
    const unshared = await seedTask(a.admin, a.x.id, { shared: true, deliverable: "file" });
    const task = await db.task.findFirstOrThrow({
      where: { workspaceId: a.workspaceId, number: Number(unshared.key.slice(2)) },
    });
    const draft = await db.deliverable.findFirstOrThrow({
      where: { taskId: task.id },
      orderBy: { version: "desc" },
    });
    // A third version, a file, that was never shared.
    expect(
      await deliverables.uploadFile(a.admin, unshared.key, upload(), draft.id, db, store),
    ).toEqual({ status: "ok" });
    const newest = await db.deliverable.findFirstOrThrow({
      where: { taskId: task.id },
      orderBy: { version: "desc" },
    });
    expect(newest.version).toBe(3);
    expect(newest.sharedAt).toBeNull();
    expect(newest.storageKey).not.toBeNull();
    expect(await openPortalFile(a.x.user, unshared.key, newest.id, db, store)).toBeNull();
  });
});

describe("the existing file download path", () => {
  it("serves a client user nothing, by file id, task or storage key", async () => {
    const refusing = () => {
      throw new Error("storage was reached");
    };
    const files = await readdir(directory);
    for (const seeded of [a.x.shared, a.x.internal, a.y.shared, b.x.shared]) {
      for (const id of [seeded.deliverableId, seeded.storageKey, "", "../x"]) {
        for (const key of [a.x.shared.key, seeded.key]) {
          expect(
            await deliverables.openDownload(a.x.user, key, id, db, refusing),
            `${key} ${id}`,
          ).toBeNull();
        }
      }
    }
    expect(await readdir(directory)).toEqual(files);
  });
});

/** The functions a probe table covers; see below. */
type Probe = (
  actor: WorkActor,
  x: {
    key: string;
    id: string;
    commentId: string;
    fileId: string;
    /** A saved view shared with the team (S53), in the target's workspace. */
    viewId: string;
  },
) => Promise<unknown>;

const NOW = new Date("2026-12-10T10:00:00Z");
const staffProbes: Record<string, Probe> = {
  // client-approval.ts (S35)
  getClientApproval: (u, x) => clientApproval.getClientApproval(u, x.key, db),
  sendToClient: (u, x) =>
    clientApproval.sendToClient(u, x.key, x.fileId, db),
  withdrawApproval: (u, x) =>
    clientApproval.withdrawApproval(u, x.key, randomUUID(), db),
  // approval-messages.ts (S42): what was sent, and Retry
  getSentMessages: (u, x) => approvalMessages.getSentMessages(u, x.key, db),
  getReminder: (u, x) => approvalReminder.getReminder(u, x.key, db),
  retryApprovalMessage: (u, x) =>
    approvalMessages.retryApprovalMessage(u, x.key, randomUUID(), db),
  // A client user decides through the portal's function, never this one.
  decideApproval: (u, x) =>
    clientApproval.decideApproval(
      u,
      x.key,
      randomUUID(),
      { decision: "approve", note: "Hostile" },
      db,
    ),
  // clients.ts
  listClients: (u) => clients.listClients(u, db),
  findVisibleClient: (u, x) =>
    clients.findVisibleClient(u, x.id, forWorkspace(u, db)),
  getClient: (u, x) => clients.getClient(u, x.id, db),
  listManagerChoices: (u) => clients.listManagerChoices(u, db),
  createClient: (u) => clients.createClient(u, { name: "Hostile", managerIds: [] }, db),
  updateClient: (u, x) =>
    clients.updateClient(u, x.id, { name: "Hostile", managerIds: [] }, db),
  // comments.ts
  getComments: (u, x) => comments.getComments(u, x.key, undefined, db),
  postComment: (u, x) =>
    comments.postComment(u, x.key, { body: "hi", visibility: "SHARED", mentions: [] }, db),
  // deliverables.ts
  getDeliverable: (u, x) => deliverables.getDeliverable(u, x.key, db),
  saveLink: (u, x) =>
    deliverables.saveLink(u, x.key, "https://example.com/z", x.fileId, db),
  removeDeliverable: (u, x) =>
    deliverables.removeDeliverable(u, x.key, x.fileId, db, store),
  uploadFile: (u, x) =>
    deliverables.uploadFile(u, x.key, upload(), x.fileId, db, store),
  openDownload: (u, x) =>
    deliverables.openDownload(u, x.key, x.fileId, db, store),
  // history.ts
  getHistory: (u, x) => history.getHistory(u, x.key, undefined, db),
  // my-work.ts
  getMyWork: (u) => myWork.getMyWork(u, NOW, db),
  getWorkSection: async (u) => ({
    waiting: await myWork.getWorkSection(u, "waiting", NOW, db),
    review: await myWork.getWorkSection(u, "review", NOW, db),
    assigned: await myWork.getWorkSection(u, "assigned", NOW, db),
  }),
  // S52: My Work with filters and grouping gives a client user nothing either
  countMyWork: (u, x) =>
    myWork.countMyWork(
      u,
      new URLSearchParams(`client=${x.id}&tag=${x.id}&approval=pending&due=overdue`),
      NOW,
      db,
    ),
  // notifications.ts (E07 S58): a client user has no inbox, whatever id they name
  getUnreadCount: (u) => notifications.getUnreadCount(u, db),
  getPanel: (u) => notifications.getPanel(u, NOW, db),
  getNotificationPage: (u) =>
    notifications.getNotificationPage(u, "1", NOW, db),
  readNotification: (u, x) => notifications.readNotification(u, x.id, NOW, db),
  readAllNotifications: (u) => notifications.readAllNotifications(u, NOW, db),
  openNotification: (u, x) => notifications.openNotification(u, x.id, NOW, db),
  // notification-preferences.ts (E07 S59): a client user has no choices to read or save
  getOwnPreferences: (u) => preferences.getOwnPreferences(u, db),
  saveOwnPreferences: (u) =>
    preferences.saveOwnPreferences(u, startingChoices(), db),
  // saved-views.ts (S52): a client user keeps, lists and opens no views
  listSavedViews: async (u) => ({
    tasks: await savedViews.listSavedViews(u, "TASKS", db),
    dashboard: await savedViews.listSavedViews(u, "DASHBOARD", db),
    myWork: await savedViews.listSavedViews(u, "MY_WORK", db),
  }),
  // S53: a view shared with the whole team is still not a client user's to see
  getSavedView: (u, x) => savedViews.getSavedView(u, "TASKS", x.viewId, db),
  saveView: async (u) => ({
    plain: await savedViews.saveView(u, "TASKS", "Hostile", "client=x&group=client", db),
    shared: await savedViews.saveView(u, "TASKS", "Hostile", "client=x&group=client", db, true),
  }),
  saveCopy: (u, x) => savedViews.saveCopy(u, x.viewId, "Hostile", db),
  renameView: (u, x) => savedViews.renameView(u, x.viewId, "Hostile", db),
  updateView: (u, x) => savedViews.updateView(u, x.viewId, "group=client", db),
  deleteView: (u, x) => savedViews.deleteView(u, x.viewId, db),
  shareView: (u, x) => savedViews.shareView(u, x.viewId, db),
  unshareView: (u, x) => savedViews.unshareView(u, x.viewId, db),
  // projects.ts
  listProjects: (u) => projects.listProjects(u, db),
  getProject: (u, x) => projects.getProject(u, x.id, db),
  listClientProjects: (u, x) => projects.listClientProjects(u, x.id, db),
  mayAddProject: async (u) => projects.mayAddProject(u, { managers: [] }),
  addProject: (u, x) => projects.addProject(u, x.id, "Hostile project", db),
  // quick-add.ts
  previewQuickAdd: (u) => quickAdd.previewQuickAdd(u, "Do a thing", NOW, db),
  // split.ts
  createForAllClients: (u) =>
    split.createForAllClients(
      u,
      { title: "Hostile", description: "", ownerId: u.membershipId, statusId: "", priority: "MEDIUM", startDate: "", dueDate: "" },
      true,
      randomUUID(),
      db,
    ),
  getSplit: (u) => split.getSplit(u, randomUUID(), db),
  // status-settings.ts
  getStatusSettings: (u) => statusSettings.getStatusSettings(u, db),
  getPostApprovalSetting: (u) => statusSettings.getPostApprovalSetting(u, db),
  addStatus: (u) =>
    statusSettings.addStatus(u, "", { name: "Hostile", category: "ACTIVE" }, db),
  renameStatus: (u) => statusSettings.renameStatus(u, "", randomUUID(), "Hostile", db),
  moveStatus: (u) => statusSettings.moveStatus(u, "", randomUUID(), "up", db),
  removeStatus: (u) =>
    statusSettings.removeStatus(u, "", randomUUID(), randomUUID(), db),
  setPostApprovalStatus: (u) =>
    statusSettings.setPostApprovalStatus(u, "", randomUUID(), db),
  // tag-settings.ts (S107)
  getTagSettings: (u) => tagSettings.getTagSettings(u, db),
  removeUnusedTag: (u) => tagSettings.removeUnusedTag(u, randomUUID(), db),
  // task-panels.ts
  getTaskPanels: (u, x) => taskPanels.getTaskPanels(u, x.key, db),
  // task-status.ts
  setStatus: (u, x) => taskStatus.setStatus(u, x.key, randomUUID(), 0, db),
  sendForReview: (u, x) => taskStatus.sendForReview(u, x.key, 0, db),
  decideReview: (u, x) =>
    taskStatus.decideReview(u, x.key, 0, "approve", "", db),
  getStatusPanel: (u, x) => taskStatus.getStatusPanel(u, x.key, db),
  // tasks.ts
  mayCreateTask: (u) => tasks.mayCreateTask(u, db),
  getTaskForm: (u) => tasks.getTaskForm(u, db),
  createTask: (u, x) =>
    tasks.createTask(
      u,
      {
        title: "Hostile",
        description: "",
        clientId: x.id,
        projectId: "",
        ownerId: u.membershipId,
        statusId: "",
        priority: "MEDIUM",
        startDate: "",
        dueDate: "",
      },
      db,
    ),
  findVisibleTask: (u, x) =>
    tasks.findVisibleTask(u, x.key, forWorkspace(u, db)),
  holdVisibleTask: (u, x) =>
    forWorkspace(u, db).transaction((tx) =>
      tasks.holdVisibleTask(u, Number(x.key.slice(2)), tx),
    ),
  getTask: (u, x) => tasks.getTask(u, x.key, db),
  getTaskEdit: (u, x) => tasks.getTaskEdit(u, x.key, db),
  updateTask: (u, x) => tasks.updateTask(u, x.key, 0, { title: "Hostile" }, db),
  listFilter: (u) => tasks.listFilter(u, forWorkspace(u, db)),
  listTasks: (u) => tasks.listTasks(u, {}, db),
  // task-query.ts: no staff filter for a client user, however it is asked
  permittedFilter: (u) => taskQuery.permittedFilter(u, {}, forWorkspace(u, db)),
  taskQueryFilter: (u) =>
    taskQuery.taskQueryFilter(
      u,
      parseTaskQuery(new URLSearchParams("")),
      new Date(),
      forWorkspace(u, db),
    ),
  taskFilterFromUrl: (u, x) =>
    taskQuery.taskFilterFromUrl(
      u,
      new URLSearchParams(`client=${x.id}`),
      new Date(),
      forWorkspace(u, db),
    ),
  // task-query.ts (S49): no filter options, no filtered list, no count
  filterOptions: (u) => taskQuery.filterOptions(u, db),
  filteredTasks: (u, x) =>
    taskQuery.filteredTasks(
      u,
      // S50: the tag, approval and due filters give a client user nothing either
      // S51: and grouped, a client user gets no headings either
      new URLSearchParams(`client=${x.id}&tag=${x.id}&approval=pending&due=this-week&group=client`),
      new Date(),
      db,
    ),
  countMatching: (u, x) =>
    taskQuery.countMatching(
      u,
      new URLSearchParams(`client=${x.id}&tag=${x.id}&approval=pending&due=this-week`),
      new Date(),
      db,
    ),
  // dashboard.ts (S47): no counts and no list for a client user
  getDashboardSummary: (u) => dashboard.getDashboardSummary(u, new Date(), db),
  getAttention: (u) => dashboard.getAttention(u, new Date(), db),
  getDashboardList: (u, x) =>
    dashboard.getDashboardList(
      u,
      new URLSearchParams(`client=${x.id}&tag=${x.id}&approval=pending&due=overdue&group=assignee`),
      new Date(),
      db,
    ),
  // bulk.ts (S54): a client user may not edit in bulk, whichever task they name
  mayBulkEdit: async (u) => bulk.mayBulkEdit(u),
  bulkUpdate: async (u, x) => ({
    forStatus: await bulk.bulkUpdate(
      u,
      [{ key: x.key, version: 0 }],
      { kind: "status", statusId: randomUUID() },
      { confirmCompleted: true },
      db,
    ),
    forAssignee: await bulk.bulkUpdate(
      u,
      [{ key: x.key, version: 0 }],
      { kind: "assignee", ownerId: u.membershipId },
      { confirmCompleted: true },
      db,
    ),
    forDates: await bulk.bulkUpdate(
      u,
      [{ key: x.key, version: 0 }],
      { kind: "dates", dueDate: "2026-12-18" },
      { confirmCompleted: true },
      db,
    ),
  }),
  getBulkOptions: (u) => bulk.getBulkOptions(u, db),
  // kanban.ts and dashboard.ts (S55): no board, no column, however it is asked
  kanbanBoard: (u, x) =>
    kanban.kanbanBoard(
      u,
      new URLSearchParams(`view=kanban&client=${x.id}&tag=${x.id}&approval=pending&due=overdue`),
      new Date(),
      db,
    ),
  kanbanColumn: async (u, x) => {
    const statuses = await forWorkspace(u, db).statuses.list();
    return {
      first: await kanban.kanbanColumn(
        u,
        new URLSearchParams(`view=kanban&client=${x.id}`),
        statuses[0]?.id ?? randomUUID(),
        0,
        new Date(),
        db,
      ),
      later: await kanban.kanbanColumn(
        u,
        new URLSearchParams("view=kanban"),
        statuses[statuses.length - 1]?.id ?? randomUUID(),
        50,
        new Date(),
        db,
      ),
    };
  },
  getDashboardBoard: (u, x) =>
    dashboard.getDashboardBoard(
      u,
      new URLSearchParams(`view=kanban&client=${x.id}&group=client`),
      new Date(),
      db,
    ),
  // calendar.ts and dashboard.ts (S56): no month, no day, however it is asked
  calendarMonth: (u, x) =>
    calendar.calendarMonth(
      u,
      new URLSearchParams(`view=calendar&client=${x.id}&tag=${x.id}&due=overdue`),
      new Date(),
      db,
    ),
  calendarDay: async (u, x) => ({
    today: await calendar.calendarDay(
      u,
      new URLSearchParams(`view=calendar&client=${x.id}`),
      new Date().toISOString().slice(0, 10),
      new Date(),
      db,
    ),
    any: await calendar.calendarDay(
      u,
      new URLSearchParams("view=calendar"),
      "2026-12-18",
      new Date(),
      db,
    ),
  }),
  getDashboardCalendar: (u, x) =>
    dashboard.getDashboardCalendar(
      u,
      new URLSearchParams(`view=calendar&month=2026-12&client=${x.id}`),
      new Date(),
      db,
    ),
  // watchers-tags.ts
  addWatcher: (u, x) => watchersTags.addWatcher(u, x.key, u.membershipId, db),
  removeWatcher: (u, x) =>
    watchersTags.removeWatcher(u, x.key, u.membershipId, db),
  addTag: (u, x) => watchersTags.addTag(u, x.key, "hostile", db),
  removeTag: (u, x) => watchersTags.removeTag(u, x.key, randomUUID(), db),
  // checklist.ts (E08 S63): a client user has no checklist to read or change
  getChecklist: (u, x) => checklist.getChecklist(u, x.key, db),
  addChecklistItem: (u, x) =>
    checklist.addChecklistItem(u, x.key, "hostile step", db),
  tickChecklistItem: (u, x) =>
    checklist.tickChecklistItem(u, x.key, randomUUID(), true, db),
  editChecklistItem: (u, x) =>
    checklist.editChecklistItem(u, x.key, randomUUID(), "hostile step", db),
  removeChecklistItem: (u, x) =>
    checklist.removeChecklistItem(u, x.key, randomUUID(), db),
  restoreChecklistItem: (u, x) =>
    checklist.restoreChecklistItem(
      u,
      x.key,
      { text: "hostile step", done: false, position: 1 },
      db,
    ),
  // recurrence.ts (E08 S65): a client user has no rules to read, make, edit or stop
  createRule: (u) =>
    recurrence.createRule(
      u,
      {
        title: "hostile rule",
        clientId: u.clientId,
        ownerId: u.membershipId,
        freq: "DAILY",
        startDate: "2099-01-01",
      },
      new Date("2026-12-18T05:00:00Z"),
      db,
    ),
  editRule: (u, x) =>
    recurrence.editRule(u, x.id, { title: "hostile rule" }, new Date("2026-12-18T05:00:00Z"), db),
  stopRule: (u, x) => recurrence.stopRule(u, x.id, new Date("2026-12-18T05:00:00Z"), db),
  getRule: (u, x) => recurrence.getRule(u, x.id, db),
  listRules: (u) => recurrence.listRules(u, db),
  // rule-pages.ts (E08 S66): the rule screens' view models are for staff
  getRuleList: (u) => rulePages.getRuleList(u, undefined, new Date("2026-12-18T05:00:00Z"), db),
  getRulePage: (u, x) => rulePages.getRulePage(u, x.id, new Date("2026-12-18T05:00:00Z"), db),
  getRuleForm: (u, x) =>
    rulePages.getRuleForm(u, { rule: x.id }, new Date("2026-12-18T05:00:00Z"), db),
  getRepeatPanel: (u, x) => rulePages.getRepeatPanel(u, x.key, db),
  // subtasks.ts (E08 S64): a client user has no subtask panel to read or add to
  getSubtasks: (u, x) => subtasksWork.getSubtasks(u, x.key, db),
  addSubtask: (u, x) =>
    subtasksWork.addSubtask(
      u,
      x.key,
      {
        title: "hostile subtask",
        ownerId: u.membershipId,
        statusId: randomUUID(),
        dueDate: "",
        visibility: "SHARED",
      },
      db,
    ),
  // kanban.ts (S64): the drop of a card, as a client user
  moveCard: (u, x) => kanban.moveCard(u, x.key, randomUUID(), 1, db),
  // workspace-mode.ts (E08 S67): a client user never sees or changes the mode
  getWorkspaceMode: (u) => workspaceMode.getWorkspaceMode(u, db),
  readAdvancedMode: (u) => workspaceMode.readAdvancedMode(u, db),
  setWorkspaceMode: (u) => workspaceMode.setWorkspaceMode(u, true, db),
  // custom-fields.ts (E08 S68): a client user sees and defines no custom field
  getCustomFields: (u) => customFields.getCustomFields(u, db),
  getCustomField: (u) => customFields.getCustomField(u, randomUUID(), db),
  createCustomField: (u) =>
    customFields.createCustomField(
      u,
      { name: "Hostile field", type: "TEXT" },
      db,
    ),
  updateCustomField: (u) =>
    customFields.updateCustomField(u, randomUUID(), { name: "Hostile" }, db),
  moveCustomField: (u) =>
    customFields.moveCustomField(u, randomUUID(), "up", db),
  archiveCustomField: (u) =>
    customFields.archiveCustomField(u, randomUUID(), db),
  restoreCustomField: (u) =>
    customFields.restoreCustomField(u, randomUUID(), db),
  // custom-values.ts (E08 S69): a client user sees and fills no custom field
  getCustomPanel: (u, x) => customValues.getCustomPanel(u, x.key, db),
  setCustomValue: (u, x) =>
    customValues.setCustomValue(u, x.key, randomUUID(), "Hostile", db),
  // templates.ts (E09 S70): a client user applies no template, whatever it holds
  applyTemplate: (u) =>
    templates.applyTemplate(u, TEST_TEMPLATE.id, { clientName: "Hostile Co" }, db, {
      registry: [TEST_TEMPLATE],
    }),
  // template-setup.ts (E09 S71): a client user reads no picker, no hint, no notice
  getTemplatePicker: (u) => templateSetup.getTemplatePicker(u, db, [TEST_TEMPLATE]),
  showsTemplateHint: (u) => templateSetup.showsTemplateHint(u, db, [TEST_TEMPLATE]),
  getModeNotice: (u) => templateSetup.getModeNotice(u, "Hostile Studio", db),
  dismissModeNotice: (u) =>
    templateSetup.dismissModeNotice(u, randomUUID(), new Date(), db),
  // capture.ts (E10 S80): a client user reads no address, sender or unmatched message and changes none
  getCaptureSettings: (u) => capture.getCaptureSettings(u, new Date(), db),
  setAddressActive: (u) =>
    capture.setAddressActive(u, { projectId: randomUUID() }, true, db),
  rotateAddress: (u) => capture.rotateAddress(u, randomUUID(), new Date(), db),
  addSender: (u) =>
    capture.addSender(
      u,
      { kind: "EMAIL", value: "hostile@example.com", mapTo: "" },
      db,
    ),
  removeSender: (u) => capture.removeSender(u, randomUUID(), db),
  // imports.ts (E09 S74): a client user reads no import page and uploads nothing
  getImportGate: (u) => imports.getImportGate(u, db),
  uploadImportFile: (u) =>
    imports.uploadImportFile(
      u,
      {
        name: "hostile.csv",
        size: 18,
        content: (async function* () {
          yield Buffer.from("Task\r\nHostile task\r\n");
        })(),
      },
      db,
    ),
  // imports.ts (E09 S77): a client user reads no Google Sheet; the fetcher is never asked
  importGoogleSheet: (u) =>
    imports.importGoogleSheet(
      u,
      "https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUpVa7TvB2q9HwPcEfGh/edit",
      {
        fetchCsv: async () => {
          throw new Error("A client user's request reached the fetcher.");
        },
      },
      db,
    ),
  // import-mapping.ts (E09 S75): a client user maps and previews nothing, whatever the id
  openImportMapping: (u) => importMapping.openImportMapping(u, randomUUID(), db),
  previewImport: (u) =>
    importMapping.previewImport(u, randomUUID(), { mapping: ["title"], dateOrder: null, fixes: [] }, {}, db),
  saveImportMapping: (u) =>
    importMapping.saveImportMapping(u, randomUUID(), { mapping: ["title"], dateOrder: null, fixes: [] }, db),
  // import-run.ts (E09 S76): a client user opens, starts, resumes, polls and downloads nothing
  openImportRun: (u) => importRun.openImportRun(u, randomUUID(), db),
  readImportProgress: (u) => importRun.readImportProgress(u, randomUUID(), db),
  startImport: (u) => importRun.startImport(u, randomUUID(), db),
  resumeImport: (u) => importRun.resumeImport(u, randomUUID(), db),
  buildImportReport: (u) => importRun.buildImportReport(u, randomUUID(), db),
  // export.ts (E09 S78): a client user exports nothing, however the view is asked for
  openExport: (u) =>
    exportWork.openExport(u, new URLSearchParams("format=csv"), new Date(), db),
  // email-source.ts (E10 S82): a client user reads no source, no original and sets no client, whatever the task
  getEmailSource: (u, x) => emailSource.getEmailSource(u, x.key, db),
  getOriginal: (u, x) => emailSource.getOriginal(u, x.key, db),
  getTriageForm: (u, x) => emailSource.getTriageForm(u, x.key, db),
  setTriageClient: (u, x) =>
    emailSource.setTriageClient(u, x.key, { clientId: x.id, version: 0, handOver: true }, db),
  // task-query.ts (E10 S82): a client user is counted nothing
  emailCounts: (u) => taskQuery.emailCounts(u, db),
  // email-reply.ts (E10 S85): a client user reads no reply and no note about one
  getReply: (u, x) => emailReply.getReply(u, x.key, randomUUID(), db),
  getReplyNote: (u, x) => emailReply.getReplyNote(u, x.key, new Date(), db),
  // report.ts (E10 S86): a client user sees no reported Done and decides none
  getReportView: (u, x) => report.getReportView(u, x.key, db),
  getReportState: (u, x) => report.getReportState(u, x.key, db),
  getReportOutcome: (u, x) => report.getReportOutcome(u, x.key, db),
  confirmReport: (u, x) => report.confirmReport(u, x.key, 0, null, {}, db),
  dismissReport: (u, x) => report.dismissReport(u, x.key, null, db),
  // workspace-export.ts (E11 S91): a client user asks for, reads and downloads nothing
  openWorkspaceExport: (u) => workspaceExport.openWorkspaceExport(u, "Hostile Studio", db),
  requestWorkspaceExport: (u) => workspaceExport.requestWorkspaceExport(u, db),
  openWorkspaceDownload: (u) => workspaceExport.openWorkspaceDownload(u, randomUUID(), db),
  // data-requests.ts (E11 S93): a client user lists, starts, retries, reads and downloads nothing
  openDataRequests: (u) => dataRequests.openDataRequests(u, "Hostile Studio", db),
  openStartRequest: (u) => dataRequests.openStartRequest(u, "Hostile Studio", db),
  startAccessRequest: (u) =>
    dataRequests.startAccessRequest(u, { kind: "member", id: u.membershipId }, db),
  startErasureRequest: (u) =>
    dataRequests.startErasureRequest(u, { kind: "member", id: u.membershipId }, db),
  reopenRequest: (u) => dataRequests.reopenRequest(u, randomUUID(), db),
  openDataRequest: (u) => dataRequests.openDataRequest(u, randomUUID(), db),
  openDataRequestDownload: (u) => dataRequests.openDataRequestDownload(u, randomUUID(), db),
};

/** Exported by src/server/work but not a function that serves an actor. */
const NOT_FOR_ACTORS = [
  "assignment", // fact helper
  "changesBetween",
  "recordChanges", // takes a transaction from its caller
  "usableConditions", // pure: takes the viewer's options and a parsed query (My Work, scopedFilter)
  "ignoredWithCustom", // pure: takes the viewer's options and a parsed query (E08 S69)
  "taskPage", // takes a filter built from the viewer's scope (listTasks, getDashboardList)
  "maySee", // pure
  "insertComment", // takes a transaction from its caller
  "settleApproval", // takes a held task from its caller (decideApproval, decidePortalApproval)
  "queueRequest", // takes a transaction from its caller (sendToClient)
  "deliverRequest", // takes the ids sendToClient queued
  "approvalReminderHandler", // a job handler: it takes a job, not an actor
  "describe", // pure wording
  "importLookups", // takes the data of its caller (openImportMapping, previewImport, saveImportMapping, the import run)
  "mayExport", // pure: the role table (the Tasks page, the export route)
  "importRunAlive", // takes ids of its caller (the run pages and startImport), reads no actor's data
  "importRunHandler", // a job handler: it takes a job, not an actor
  "createImportRunHandler", // makes a job handler
  "createExportHandler", // makes a job handler (E11 S91)
  "workspaceExportHandler", // a job handler: it takes a job, not an actor
  "createExpireHandler", // makes a job handler
  "workspaceExpireHandler", // a job handler: it takes a job, not an actor
  "FilesUnreadableError", // an error class
  "registerEraser", // adds an eraser at start-up (E11 S93); takes no actor
  "registeredErasers", // the list of them
  "messageEraser", // an eraser, run by an erasure after its own checks; takes no actor
  "sentEraser", // the same, for the messages the app sent out (S141)
  "failRequest", // marks a request FAILED for the erasure that ran it, after that erasure's own checks (E11 S93)
  "LIMITED", // the answer of an upload over the hour's limit (E02 S108)
  "overUploadLimit", // counts the caller's own uploads, after the upload's own checks; says yes or no
  "createAccessHandler", // makes a job handler
  "dataRequestExpireHandler", // a job handler: it takes a job, not an actor
  "SECTION_LIMIT",
  "mayEverOwn",
  "GONE",
  "orNull",
  "logged",
  "DEFAULT_STATUSES",
  "workspaceStatuses", // takes scoped data, not an actor
  "defaultStatus",
  "statusWithRole",
  "couldDecideReview", // pure
  "returnStatus", // pure
  "toChoice",
  "NO_NOTE",
  "applyFields", // takes a held task from its caller (updateTask, bulkUpdate)
  "applyStatus", // takes a held task from its caller (setStatus, bulkUpdate)
  "mayBeGiven", // takes a transaction from its caller
  "listRow", // pure: shapes a line its caller has read (taskPage, kanbanBoard)
  "mayMoveCard", // pure: the role table on a line its caller has read (kanbanBoard)
  "recurrenceGenerateHandler", // a job handler: it takes a job, not an actor
  "insertTask", // takes a transaction from its caller (createTask, addSubtask, the recurrence engine)
  "openSubtasksOf", // takes scoped data from its caller (setStatus, applyFields)
  "mayManage", // takes scoped data and a client id from its caller (the recurrence engine)
  "maySetUp", // takes scoped data from its caller (the rule form, the Repeat panel)
  "ruleNumbers", // takes scoped data from its caller (rule pages, getTask)
  "askWords", // pure: joins names
  "RULE_TABS", // a constant
  "UNMATCHED_READ", // a constant
  "storeEmailFile", // takes an upload of its caller (the inbound pipeline): no actor, no task
  "discardFile", // takes a storage key of its caller
  "NOTE_DAYS", // a constant
  "announceReport", // takes the caller's transaction (the inbound reply); tells staff only
  "settleReport", // takes the caller's transaction and an actor id of its caller (the status change, the decision)
  "CHOOSE_A_CLIENT", // a constant
  "GONE_CLIENT", // a constant
];

const workDir = join(__dirname, "..", "..", "src", "server", "work");
const EXPORTED =
  /^export\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm;
const exported = readdirSync(workDir)
  .filter((file) => file.endsWith(".ts"))
  .flatMap((file) => {
    const text = readFileSync(join(workDir, file), "utf8");
    return [...text.matchAll(EXPORTED)].map((match) => match[1]);
  });

describe("every staff function, called directly as a client user", () => {
  it("is covered: a new export needs a probe here or a reason not to", () => {
    const covered = new Set([...Object.keys(staffProbes), ...NOT_FOR_ACTORS]);
    expect(exported.filter((name) => !covered.has(name))).toEqual([]);
    expect(
      [...covered].filter((name) => !exported.includes(name)),
      "stale entries",
    ).toEqual([]);
  });

  it("denies, finds nothing or lists nothing, and changes nothing", async () => {
    const count = async () => ({
      tasks: await db.task.count({ where: { workspaceId: a.workspaceId } }),
      comments: await db.comment.count({ where: { workspaceId: a.workspaceId } }),
      deliverables: await db.deliverable.count({ where: { workspaceId: a.workspaceId } }),
      approvals: await db.approval.count({ where: { workspaceId: a.workspaceId } }),
      activity: await db.activityEntry.count({ where: { workspaceId: a.workspaceId } }),
      clients: await db.clientCompany.count({ where: { workspaceId: a.workspaceId } }),
      projects: await db.project.count({ where: { workspaceId: a.workspaceId } }),
      statuses: await db.taskStatus.count({ where: { workspaceId: a.workspaceId } }),
      watchers: await db.taskWatcher.count({ where: { workspaceId: a.workspaceId } }),
      tags: await db.tag.count({ where: { workspaceId: a.workspaceId } }),
      members: await db.membership.count({ where: { workspaceId: a.workspaceId } }),
      savedViews: await db.savedView.count({ where: { workspaceId: a.workspaceId } }),
      checklistItems: await db.checklistItem.count({ where: { workspaceId: a.workspaceId } }),
      rules: await db.recurrenceRule.count({ where: { workspaceId: a.workspaceId } }),
      runs: await db.recurrenceRun.count({ where: { workspaceId: a.workspaceId } }),
      customFields: await db.customField.count({ where: { workspaceId: a.workspaceId } }),
      customFieldOptions: await db.customFieldOption.count({
        where: { workspaceId: a.workspaceId },
      }),
      customFieldValues: await db.customFieldValue.count({
        where: { workspaceId: a.workspaceId },
      }),
      modeNotices: await db.modeNotice.count({ where: { workspaceId: a.workspaceId } }),
      importBatches: await db.importBatch.count({ where: { workspaceId: a.workspaceId } }),
      importRows: await db.importRow.count({ where: { workspaceId: a.workspaceId } }),
      captureAddresses: await db.captureAddress.count({ where: { workspaceId: a.workspaceId } }),
      allowedSenders: await db.allowedSender.count({ where: { workspaceId: a.workspaceId } }),
      inboundMessages: await db.inboundMessage.count({ where: { workspaceId: a.workspaceId } }),
      advanced: await db.workspace.count({
        where: { id: a.workspaceId, advancedMode: true },
      }),
      notifications: await db.notification.count({ where: { workspaceId: a.workspaceId } }),
      preferences: await db.notificationPreference.count({
        where: { workspaceId: a.workspaceId },
      }),
    });
    const before = await count();
    const dir = await readdir(directory);
    // Their own Shared task is the dangerous one.
    const target = {
      key: a.x.shared.key,
      id: a.x.id,
      commentId: a.x.shared.sharedCommentId!,
      fileId: a.x.shared.deliverableId!,
      viewId: a.viewId,
    };
    const answers: Record<string, unknown> = {};
    for (const [name, probe] of Object.entries(staffProbes)) {
      answers[name] = await probe(a.x.user, target);
    }
    for (const [name, answer] of Object.entries(answers)) {
      expect(nothing(answer), `${name}: ${JSON.stringify(answer)}`).toBe(true);
    }
    expect(await count()).toEqual(before);
    expect(await readdir(directory)).toEqual(dir);
  });

  it("denies the same calls aimed at another company's and workspace's records", async () => {
    for (const record of [a.y.shared, a.y.internal, b.x.shared]) {
      const target = {
        key: record.key,
        id: record === b.x.shared ? b.x.id : a.y.id,
        commentId: record.internalCommentId,
        fileId: record.deliverableId ?? "",
        viewId: record === b.x.shared ? b.viewId : a.viewId,
      };
      for (const [name, probe] of Object.entries(staffProbes)) {
        const answer = await probe(a.x.user, target);
        expect(nothing(answer), `${name}: ${JSON.stringify(answer)}`).toBe(true);
      }
    }
  });

  it("still serves the staff the same records", async () => {
    // The guard is on the audience, not on the data.
    expect(await tasks.getTask(a.admin, a.x.shared.key, db)).toMatchObject({
      key: a.x.shared.key,
    });
    expect(
      (await comments.getComments(a.admin, a.x.shared.key, undefined, db))!
        .comments,
    ).toHaveLength(2);
  });
});

describe("losing access", () => {
  it("is at once for a deactivated client user", async () => {
    const user = await member(a.workspaceId, "CLIENT", a.x.id);
    const email = (await db.membership.findUniqueOrThrow({
      where: { id: user.membershipId },
      select: { user: { select: { email: true } } },
    })).user.email;
    expect(await getPortalTask(user, a.x.shared.key, db)).not.toBeNull();
    expect(await findActiveActor({ email }, db)).not.toBeNull();

    await db.membership.update({
      where: { id: user.membershipId },
      data: { deactivatedAt: new Date() },
    });
    // The next request has no actor at all...
    expect(await findActiveActor({ email }, db)).toBeNull();
    // ...and a write already under way holds the membership and is refused.
    const held = await forWorkspace(user, db).transaction((tx) =>
      tasks.holdVisibleTask(user, Number(a.x.shared.key.slice(2)), tx, "client"),
    );
    expect(held).toBeNull();
  });

  it("is at once when the role changes", async () => {
    const user = await member(a.workspaceId, "CLIENT", a.x.id);
    const email = (await db.membership.findUniqueOrThrow({
      where: { id: user.membershipId },
      select: { user: { select: { email: true } } },
    })).user.email;
    await db.membership.update({
      where: { id: user.membershipId },
      data: { role: "MEMBER", clientId: null },
    });
    const now = (await findActiveActor({ email }, db))!;
    expect(now.role).toBe("MEMBER");
    expect(await getPortalTask(now, a.x.shared.key, db)).toBeNull();
    // The old session's actor still says CLIENT: a held write refuses it too.
    expect(
      await forWorkspace(user, db).transaction((tx) =>
        tasks.holdVisibleTask(user, Number(a.x.shared.key.slice(2)), tx, "client"),
      ),
    ).toBeNull();
  });

  it("is at once when the company changes", async () => {
    const user = await member(a.workspaceId, "CLIENT", a.x.id);
    await db.membership.update({
      where: { id: user.membershipId },
      data: { clientId: a.y.id },
    });
    expect(
      await forWorkspace(user, db).transaction((tx) =>
        tasks.holdVisibleTask(user, Number(a.x.shared.key.slice(2)), tx, "client"),
      ),
    ).toBeNull();
    const moved = { ...user, clientId: a.y.id };
    expect(await getPortalTask(moved, a.x.shared.key, db)).toBeNull();
    expect(await getPortalTask(moved, a.y.shared.key, db)).not.toBeNull();
  });

  it("holds a Shared task of their company for a write, and nothing else", async () => {
    const hold = (key: string, user = a.x.user) =>
      forWorkspace(user, db).transaction((tx) =>
        tasks.holdVisibleTask(user, Number(key.slice(2)), tx, "client"),
      );
    expect(await hold(a.x.shared.key)).toMatchObject({
      facts: { ownCompany: true, sharedWithClient: true },
    });
    expect(await hold(a.x.internal.key)).toBeNull();
    expect(await hold(a.y.shared.key)).toBeNull();
    expect(await hold(b.x.shared.key)).toBeNull();
    // A staff actor cannot use the client audience, and a client the staff one.
    expect(
      await forWorkspace(a.admin, db).transaction((tx) =>
        tasks.holdVisibleTask(a.admin, Number(a.x.shared.key.slice(2)), tx, "client"),
      ),
    ).toBeNull();
  });
});

// E07 S124: notifications are for staff. The portal has no inbox, and the
// shared pipeline refuses to store one for a client user.
describe("notifications and a client user", () => {
  /** What src/server/notify exports, each with the reason it is not a client function. */
  const NOTIFY_EXPORTS: Record<string, string> = {
    notify: "takes the caller's transaction; leaves out Clients (probed below)",
    resolveEscalationTargets: "takes scoped data; returns staff only",
    // The three events (S58): each takes the caller's transaction and goes through notify.
    notifyAssigned: "takes the caller's transaction; goes through notify, which leaves out Clients",
    notifyMentioned: "takes the caller's transaction; goes through notify, which leaves out Clients",
    notifyDecided: "takes the caller's transaction; goes through notify, which leaves out Clients",
    // E10 S86: a reported Done; told to the confirmers and the reporter, through notify.
    notifyReportArrived: "takes the caller's transaction; goes through notify, which leaves out Clients",
    notifyReportDecided: "takes the caller's transaction; goes through notify, which leaves out Clients",
    // S59: takes scoped data and membership ids; reads choices only.
    resolveChannels: "takes scoped data; reads stored choices, serves no actor",
    // S60: the instant email and WhatsApp messages. All run inside notify's
    // transaction or as a job; none takes an actor, and a Client is never a recipient.
    queueInstant: "takes the caller's transaction and only the rows notify stored, which leave out Clients",
    notifyDeliverHandler: "a job handler; sends nothing to a Client, who is skipped at delivery",
    taskViewers: "takes scoped data; answers who may see a task, serves no actor",
    // S61: the daily digest. Jobs, built for a staff member's own My Work; a Client has no digest.
    digestLines: "reads My Work for a staff actor, returns null for a Client (no task list)",
    notifyDigestHandler: "a job handler; ends without a digest for a Client",
    notifyDigestSendHandler: "a job handler; skips a Client at delivery",
    // S62: overdue escalation. A job and a target lookup; neither serves an actor,
    // and notify leaves a Client out of every recipient list.
    notifyEscalationHandler: "a job handler; goes through notify, which leaves out Clients",
    resolveStageTwoTargets: "takes scoped data; returns staff only (Managers or Admins)",
    // E10 S87: the WhatsApp due-date reminder. Jobs; a Client owns no task and is
    // never reminded (staff only, checked in the job and again at delivery).
    notifyReminderHandler: "a job handler; reminds staff owners only, never a Client",
    notifyReminderSendHandler: "a job handler; skips a Client and an opted-out person at delivery",
  };

  it("exports nothing that serves an actor without being listed here", () => {
    const dir = join(__dirname, "..", "..", "src", "server", "notify");
    const names = readdirSync(dir)
      .filter((file) => file.endsWith(".ts"))
      .flatMap((file) =>
        [...readFileSync(join(dir, file), "utf8").matchAll(EXPORTED)].map(
          (match) => match[1],
        ),
      );
    expect(names.filter((name) => !(name in NOTIFY_EXPORTS))).toEqual([]);
    expect(Object.keys(NOTIFY_EXPORTS).filter((name) => !names.includes(name))).toEqual([]);
  });

  it("is not in the portal registry", () => {
    expect(Object.keys(PORTAL_REGISTRY).filter((name) => /notif/i.test(name))).toEqual([]);
  });

  it("stores nothing for a client user, on their own Shared task or any other", async () => {
    const own = (await forWorkspace(a.admin, db).tasks.findByNumber(Number(a.x.shared.key.slice(2))))!;
    const other = (await forWorkspace(a.admin, db).tasks.findByNumber(Number(a.y.shared.key.slice(2))))!;
    for (const task of [own, other]) {
      const result = await forWorkspace(a.admin, db).transaction((tx) =>
        notify(tx, {
          event: "MENTIONED",
          taskId: task.id,
          actorId: a.admin.membershipId,
          recipientIds: [a.x.user.membershipId],
          keyFor: (id) => `mention:${randomUUID()}:${id}`,
          now: new Date(),
        }),
      );
      expect(result.stored).toBe(0);
      expect(result.skipped).toEqual([{ id: a.x.user.membershipId, reason: "client" }]);
    }
    expect(
      await db.notification.count({ where: { workspaceId: a.workspaceId, recipientId: a.x.user.membershipId } }),
    ).toBe(0);
  });

  // E07 S58: the inbox functions refuse a client user even for a row someone
  // wrote by hand, and they leave that row as it was.
  it("serves a client user nothing from a row stored by hand, and does not mark it read", async () => {
    const own = (await forWorkspace(a.admin, db).tasks.findByNumber(Number(a.x.shared.key.slice(2))))!;
    const row = await db.notification.create({
      data: {
        workspaceId: a.workspaceId,
        recipientId: a.x.user.membershipId,
        event: "ASSIGNED",
        taskId: own.id,
        actorId: a.admin.membershipId,
        dedupeKey: `assign:${randomUUID()}`,
      },
    });
    const now = new Date("2026-12-12T09:00:00Z");
    expect(await notifications.getUnreadCount(a.x.user, db)).toBeNull();
    expect(await notifications.getPanel(a.x.user, now, db)).toBeNull();
    expect(await notifications.getNotificationPage(a.x.user, "1", now, db)).toBeNull();
    expect(await notifications.readNotification(a.x.user, row.id, now, db)).toBe(false);
    expect(await notifications.readAllNotifications(a.x.user, now, db)).toBeNull();
    expect(await notifications.openNotification(a.x.user, row.id, now, db)).toBeNull();
    expect((await db.notification.findUniqueOrThrow({ where: { id: row.id } })).readAt).toBeNull();
    await db.notification.delete({ where: { id: row.id } });
  });
});

// E08 S63: a checklist is for staff. Nothing about it is in a whitelist, so a
// Client reads none of it: not the task, the activity, the lists or the home.
describe("checklists and a client user", () => {
  it("never reach the portal, though the team has ticked and edited them", async () => {
    const SECRET = `CHECKLIST-STEP-${randomUUID()}`;
    const added = await checklist.addChecklistItem(a.admin, a.x.shared.key, SECRET, db);
    expect(added.status).toBe("ok");
    if (added.status !== "ok" || !added.added) throw new Error("not added");
    await checklist.tickChecklistItem(a.admin, a.x.shared.key, added.added, true, db);
    await checklist.editChecklistItem(a.admin, a.x.shared.key, added.added, `${SECRET}-edited`, db);

    // The team does see it.
    const seen = await checklist.getChecklist(a.admin, a.x.shared.key, db);
    expect(seen!.items.map((item) => item.text)).toContain(`${SECRET}-edited`);

    const user = a.x.user;
    const task = await getPortalTask(user, a.x.shared.key, db);
    expect(Object.keys(task!)).not.toContain("checklist");
    const reads = {
      company: await getPortalCompany(user, db),
      projects: await getPortalProjects(user, db),
      home: await getPortalHome(user, db),
      activity: await getPortalActivity(user, undefined, db),
      task,
      comments: await getPortalComments(user, a.x.shared.key, undefined, db),
      deliverable: await getPortalDeliverable(user, a.x.shared.key, db),
      decision: await getPortalDecision(user, a.x.shared.key, db),
    };
    for (const [name, read] of Object.entries(reads)) {
      const text = JSON.stringify(read);
      expect(text, name).not.toContain(SECRET);
      expect(text.toLowerCase(), name).not.toContain("checklist");
    }
    // And the client's own call for it answers nothing.
    expect(await checklist.getChecklist(user, a.x.shared.key, db)).toBeNull();
  });
});

// E08 S65: a recurrence rule is for staff. Even a task a rule made and the team
// then shared shows the client nothing of the rule, its checklist or its history.
describe("recurrence rules and a client user", () => {
  it("never reach the portal, though the team shares a task a rule made", async () => {
    const SECRET = `RULE-STEP-${randomUUID()}`;
    const made = await recurrence.createRule(
      a.admin,
      {
        title: `Rule ${randomUUID()}`,
        clientId: a.x.id,
        ownerId: a.admin.membershipId,
        freq: "DAILY",
        startDate: "2026-12-18",
        checklist: [SECRET],
      },
      new Date("2026-12-18T05:00:00Z"),
      db,
    );
    if (made.status !== "ok") throw new Error(JSON.stringify(made));
    const row = await db.task.findFirstOrThrow({
      where: { workspaceId: a.workspaceId, recurrenceRuleId: made.id },
    });
    await db.task.update({ where: { id: row.id }, data: { visibility: "SHARED" } });
    const key = `T-${row.number}`;

    const user = a.x.user;
    const task = await getPortalTask(user, key, db);
    expect(task).not.toBeNull();
    const reads = {
      projects: await getPortalProjects(user, db),
      home: await getPortalHome(user, db),
      activity: await getPortalActivity(user, undefined, db),
      task,
      comments: await getPortalComments(user, key, undefined, db),
    };
    for (const [name, read] of Object.entries(reads)) {
      const text = JSON.stringify(read);
      expect(text, name).not.toContain(SECRET);
      expect(text, name).not.toContain(made.id);
      expect(text.toLowerCase(), name).not.toContain("recurr");
    }
    // No notice about a rule reaches a client user's inbox either.
    expect(
      await notifications.getPanel(user, new Date("2026-12-18T06:00:00Z"), db),
    ).toBeNull();
  });
});

describe("a client user and the team's pages", () => {
  it("has no staff area to open, so /home and /tasks send them to the portal", () => {
    for (const area of ["home", "tasks", "projects", "clients", "people", "settings"] as const) {
      expect(canOpen("CLIENT", area), area).toBe(false);
    }
  });
});
