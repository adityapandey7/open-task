// Seeding a workspace with people, clients and projects for S12 and S13.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import {
  companyFor,
  createSession,
  createUser,
  insertUser,
  query,
  type TestUser,
} from "./auth-db";
import { expectNoSidewaysScroll } from "./helpers";
import { saveScreenshot } from "./screenshot";

export interface Member extends TestUser {
  membershipId: string;
  workspaceId: string;
}

const address = (name: string) =>
  `${name.split(" ")[0].toLowerCase()}-${randomUUID().slice(0, 12)}@brightlane.in`;

async function withIds(user: TestUser): Promise<Member> {
  const [found] = await query<{ id: string; workspace_id: string }>(
    "SELECT id, workspace_id FROM memberships WHERE user_id = $1",
    [user.userId],
  );
  return { ...user, membershipId: found.id, workspaceId: found.workspace_id };
}

export const newAdmin = async () =>
  withIds(
    await createUser({
      role: "ADMIN",
      name: "Priya Sharma",
      email: address("Priya"),
      workspaceName: "Brightlane Studio",
    }),
  );

export async function addMember(
  admin: Member,
  name: string,
  role: string,
  /** For a client user: their company; one of the workspace's if not said. */
  clientId?: string,
): Promise<Member> {
  const user = { userId: randomUUID(), name, email: address(name) };
  await insertUser(user);
  await query(
    `INSERT INTO memberships (id, workspace_id, user_id, role, client_id, updated_at)
     VALUES ($1, $2, $3, $4, $5, now())`,
    [
      randomUUID(),
      admin.workspaceId,
      user.userId,
      role,
      // A client user belongs to a company; others to none.
      clientId ?? (await companyFor(admin.workspaceId, role)),
    ],
  );
  return withIds(user);
}

/** A client user of one company, ready to sign in as. */
export const addClientUser = (
  admin: Member,
  name: string,
  clientId: string,
): Promise<Member> => addMember(admin, name, "CLIENT", clientId);

export async function addClient(
  admin: Member,
  name: string,
  managers: Member[] = [],
): Promise<string> {
  const id = randomUUID();
  await query(
    `INSERT INTO client_companies (id, workspace_id, name, created_at, updated_at)
     VALUES ($1, $2, $3, '2026-12-02T09:00:00Z', now())`,
    [id, admin.workspaceId, name],
  );
  for (const manager of managers) {
    await query(
      `INSERT INTO client_managers (id, workspace_id, client_id, membership_id)
       VALUES ($1, $2, $3, $4)`,
      [randomUUID(), admin.workspaceId, id, manager.membershipId],
    );
  }
  return id;
}

export async function addProject(
  admin: Member,
  clientId: string,
  name: string,
  created = "2026-12-02T09:00:00Z",
): Promise<string> {
  const id = randomUUID();
  await query(
    `INSERT INTO projects (id, workspace_id, client_id, name, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, now())`,
    [id, admin.workspaceId, clientId, name, created],
  );
  return id;
}

/** The workspace of the mockups. */
export async function studio() {
  const admin = await newAdmin();
  const arjun = await addMember(admin, "Arjun Mehta", "MANAGER");
  const rahul = await addMember(admin, "Rahul Verma", "MANAGER");
  const acme = await addClient(admin, "Acme Retail", [arjun]);
  const greenleaf = await addClient(admin, "GreenLeaf Foods", [arjun, rahul]);
  const northstar = await addClient(admin, "Northstar Clinics", [rahul]);
  const tidal = await addClient(admin, "Tidal Fitness");
  return { admin, arjun, rahul, acme, greenleaf, northstar, tidal };
}

export async function signIn(page: Page, user: TestUser) {
  // Park the page first: a late request from the previous page would otherwise
  // be redirected to sign-in once the cookies are gone and interrupt the next goto.
  if (page.url() !== "about:blank") await page.goto("about:blank");
  await page.context().clearCookies();
  await page
    .context()
    .addCookies([
      await createSession(user.userId, test.info().project.use.baseURL!),
    ]);
}

/** Opens a page as `user`, ready to be clicked. */
export async function openAs(page: Page, user: TestUser, path: string) {
  await signIn(page, user);
  await page.goto(path);
  await expect(page.locator("main h1")).toBeVisible();
  await page.waitForLoadState("networkidle");
}

export const dialog = (page: Page) => page.getByRole("dialog");
// Next adds its own empty alert region, so look inside the page content.
export const alert = (page: Page) => page.locator("main").getByRole("alert");
export const status = (page: Page) =>
  page
    .locator("main")
    .getByRole("status")
    .filter({ hasNotText: /^Loading (comments|subtasks|checklist)/ });
export const row = (page: Page, text: string) =>
  page.locator("main li.row").filter({ hasText: text });

export async function shot(page: Page, id: string, state?: string) {
  await expectNoSidewaysScroll(page);
  await saveScreenshot(page, id, state);
}

/** What is on screen now, for a dialog or sheet: its scrim covers only that. */
export async function viewShot(page: Page, id: string, state: string) {
  await expectNoSidewaysScroll(page);
  await page.screenshot({
    path: `e2e/__screenshots__/${id}-${test.info().project.name}-${state}.png`,
  });
}

/** --color-danger, as the browser computes it. */
export const DANGER = "rgb(165, 42, 30)";

/**
 * Resolves once the loading screen of `path` has been prefetched. Call it before
 * the link is first on screen, and await it before clicking: a click that beats
 * the prefetch (the mobile menu only then renders its links) has nothing to show
 * while the page itself is held.
 */
export function prefetched(page: Page, path: string) {
  return page.waitForEvent("requestfinished", (request) => {
    const segment = request.headers()["next-router-segment-prefetch"];
    return (
      new URL(request.url()).pathname === path &&
      !!segment?.endsWith("/__PAGE__")
    );
  });
}

/** Holds page loads of `path` until the returned function is called. */
export async function holdNavigation(page: Page, path: string) {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**${path}*`, async (route) => {
    const headers = route.request().headers();
    const prefetch =
      "next-router-prefetch" in headers ||
      "next-router-segment-prefetch" in headers;
    if (!prefetch) await released;
    await route.continue();
  });
  return release;
}

export interface SeedTask {
  title: string;
  owner: Member;
  /** Who gave it to the owner; the Admin if not said. */
  assignedBy?: Member;
  clientId?: string;
  projectId?: string;
  status?: string;
  priority?: string;
  description?: string;
  start?: string;
  due?: string;
  /** Internal if not said. */
  visibility?: "INTERNAL" | "SHARED";
  /** Tag names, made in the workspace if they do not exist. */
  tags?: string[];
  /** The stored approval state of the task; none if not said. */
  approval?: "PENDING" | "APPROVED" | "CHANGES_REQUESTED";
  /** The T-key of its parent task (E08 S64): this task is a subtask of it. */
  parent?: string;
}

const STATUSES = [
  ["Not started", "NOT_STARTED"],
  ["In progress", "ACTIVE"],
  ["Under review", "ACTIVE", "REVIEW"],
  ["Waiting for client", "WAITING", "CLIENT_REVIEW"],
  ["Changes requested", "WAITING", "CHANGES"],
  ["Parked", "PARKED"],
  ["Completed", "DONE"],
];

/** The workspace's status ids by name, adding the defaults if there are none. */
export async function statusIds(admin: Member): Promise<Map<string, string>> {
  for (const [position, [name, category, role]] of STATUSES.entries()) {
    await query(
      `INSERT INTO task_statuses
         (id, workspace_id, name, category, role, position, updated_at)
       VALUES ($1, $2, $3, $4, $5::"StatusRole", $6, now())
       ON CONFLICT (workspace_id, name) DO NOTHING`,
      [randomUUID(), admin.workspaceId, name, category, role ?? null, position + 1],
    );
  }
  const rows = await query<{ id: string; name: string }>(
    "SELECT id, name::text FROM task_statuses WHERE workspace_id = $1",
    [admin.workspaceId],
  );
  return new Map(rows.map((row) => [row.name, row.id]));
}

export interface SeedVersion {
  version: number;
  /** A file name, or an address for a link. */
  of: string;
  by: Member;
  /** When it was added, an ISO time. */
  added: string;
  /** When it was shared with the client, if it was. */
  shared?: string;
}

/**
 * A deliverable version straight into the database (S34). A file has a made-up
 * stored name, so it can be listed but not downloaded.
 */
export async function addVersion(
  admin: Member,
  taskKey: string,
  seed: SeedVersion,
): Promise<string> {
  const id = randomUUID();
  const link = /^https?:\/\//.test(seed.of);
  await query(
    `INSERT INTO deliverables (id, workspace_id, task_id, kind, url, file_name,
       size, storage_key, added_by_id, version, shared_at, created_at)
     SELECT $1, $2, id, $3::"DeliverableKind", $4, $5, $6, $7, $8, $9, $10, $11
     FROM tasks WHERE workspace_id = $2 AND number = $12`,
    [
      id,
      admin.workspaceId,
      link ? "LINK" : "FILE",
      link ? seed.of : null,
      link ? null : seed.of,
      link ? null : 4_400_000,
      link ? null : randomUUID().replaceAll("-", ""),
      seed.by.membershipId,
      seed.version,
      seed.shared ?? null,
      seed.added,
      Number(taskKey.slice(2)),
    ],
  );
  return id;
}

export interface SeedApproval {
  status: "PENDING" | "APPROVED" | "CHANGES_REQUESTED" | "SUPERSEDED";
  /** Who sent it to the client. */
  requestedBy: Member;
  requested: string;
  decidedBy?: Member;
  decided?: string;
  note?: string;
  supersededByVersion?: number;
  /** When it was withdrawn or replaced; now if not said. */
  settled?: string;
  /** How it was decided; the portal if not said. */
  via?: "PORTAL" | "TOKEN";
}

/**
 * A request for a decision, and the decision, straight into the database.
 * Returns the request's id.
 */
export async function addApproval(
  admin: Member,
  taskKey: string,
  deliverableId: string,
  seed: SeedApproval,
): Promise<string> {
  const decided = seed.status === "APPROVED" || seed.status === "CHANGES_REQUESTED";
  const id = randomUUID();
  await query(
    `INSERT INTO approvals (id, workspace_id, task_id, deliverable_id, status,
       requested_by_id, requested_at, decided_by_id, decided_at, decided_via,
       note, superseded_by_version, settled_at)
     SELECT $1, $2, id, $3, $4::"ApprovalStatus", $5, $6, $7, $8,
       $9::"DecisionChannel", $10, $11, $13::timestamptz
     FROM tasks WHERE workspace_id = $2 AND number = $12`,
    [
      id,
      admin.workspaceId,
      deliverableId,
      seed.status,
      seed.requestedBy.membershipId,
      seed.requested,
      decided ? seed.decidedBy!.membershipId : null,
      decided ? seed.decided! : null,
      decided ? (seed.via ?? "PORTAL") : null,
      seed.note ?? null,
      seed.supersededByVersion ?? null,
      Number(taskKey.slice(2)),
      // Left out, the database fills it in: when it was decided, or now.
      seed.settled ?? null,
    ],
  );
  return id;
}

/**
 * A no-login approval link straight into the database (S44): returns the token,
 * which the server would hash with the run's APPROVAL_LINK_SECRET. `expires` and
 * `revoked` are ISO times; a link expires in 14 days unless said.
 */
export async function addApprovalLink(
  admin: Member,
  approvalId: string,
  recipient: Member,
  options: { expires?: string; revoked?: string } = {},
): Promise<string> {
  const token = randomBytes(32).toString("hex");
  const hash = createHash("sha256")
    .update(`${token}${process.env.E2E_APPROVAL_LINK_SECRET}`)
    .digest("hex");
  await query(
    `INSERT INTO approval_link_tokens (id, workspace_id, approval_id, membership_id,
       token_hash, expires_at, revoked_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      randomUUID(),
      admin.workspaceId,
      approvalId,
      recipient.membershipId,
      hash,
      options.expires ?? new Date(Date.now() + 14 * 86_400_000).toISOString(),
      options.revoked ?? null,
    ],
  );
  return token;
}

/** Tasks straight into the database, assigned by the Admin. Returns T-ids. */
export async function addTasks(
  admin: Member,
  tasks: SeedTask[],
): Promise<string[]> {
  const statuses = await statusIds(admin);
  const keys: string[] = [];
  for (const task of tasks) {
    const [{ number }] = await query<{ number: number }>(
      `UPDATE workspaces SET last_task_number = last_task_number + 1
       WHERE id = $1 RETURNING last_task_number AS number`,
      [admin.workspaceId],
    );
    const id = randomUUID();
    await query(
      `INSERT INTO tasks (id, workspace_id, number, title, description,
         client_id, project_id, owner_id, assigned_by_id, status_id, priority,
         start_date, due_date, visibility, updated_at, parent_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
         $14::"Visibility", now(),
         (SELECT id FROM tasks WHERE workspace_id = $2 AND number = $15))`,
      [
        id,
        admin.workspaceId,
        number,
        task.title,
        task.description ?? "",
        task.clientId ?? null,
        task.projectId ?? null,
        task.owner.membershipId,
        (task.assignedBy ?? admin).membershipId,
        statuses.get(task.status ?? "Not started"),
        task.priority ?? "MEDIUM",
        task.start ?? null,
        task.due ?? null,
        task.visibility ?? "INTERNAL",
        task.parent ? Number(task.parent.slice(2)) : null,
      ],
    );
    if (task.approval) {
      await query(
        `UPDATE tasks SET approval_state = $2::"TaskApprovalState" WHERE id = $1`,
        [id, task.approval],
      );
    }
    for (const name of task.tags ?? []) {
      await query(
        `INSERT INTO tags (id, workspace_id, name)
         VALUES ($1, $2, $3) ON CONFLICT (workspace_id, name) DO NOTHING`,
        [randomUUID(), admin.workspaceId, name],
      );
      await query(
        `INSERT INTO task_tags (id, workspace_id, task_id, tag_id)
         SELECT $1, $2, $3, id FROM tags WHERE workspace_id = $2 AND name = $4`,
        [randomUUID(), admin.workspaceId, id, name],
      );
    }
    keys.push(`T-${number}`);
  }
  return keys;
}

/**
 * An activity entry of a task at a given time (S38 dates "shared" and
 * "completed" from these), straight into the database.
 */
export async function addTaskLog(
  admin: Member,
  taskKey: string,
  field: "status" | "visibility",
  newValue: string,
  at: string,
  /** Who made the change (the Admin if not said) and what it was before. */
  extra: { by?: Member; old?: string } = {},
): Promise<void> {
  await query(
    `INSERT INTO activity_entries (id, workspace_id, entity_type, entity_id,
       actor_id, field, old_value, new_value, source, created_at)
     SELECT $1, $2, 'task', id, $3, $4, $8, $5, 'APP'::"ChangeSource", $6
     FROM tasks WHERE workspace_id = $2 AND number = $7`,
    [
      randomUUID(),
      admin.workspaceId,
      (extra.by ?? admin).membershipId,
      field,
      newValue,
      at,
      Number(taskKey.slice(2)),
      extra.old ?? null,
    ],
  );
}

/** Any field's activity entry, for the entries a client must never be told. */
export async function addRawLog(
  admin: Member,
  taskKey: string,
  field: string,
  oldValue: string | null,
  newValue: string | null,
  at: string,
): Promise<void> {
  await query(
    `INSERT INTO activity_entries (id, workspace_id, entity_type, entity_id,
       actor_id, field, old_value, new_value, source, created_at)
     SELECT $1, $2, 'task', id, $3, $4, $5, $6, 'APP'::"ChangeSource", $7
     FROM tasks WHERE workspace_id = $2 AND number = $8`,
    [
      randomUUID(),
      admin.workspaceId,
      admin.membershipId,
      field,
      oldValue,
      newValue,
      at,
      Number(taskKey.slice(2)),
    ],
  );
}

/** A comment straight into the database (S33), at a given time. */
export async function addComment(
  admin: Member,
  taskKey: string,
  by: Member,
  body: string,
  visibility: "INTERNAL" | "SHARED",
  at: string,
): Promise<void> {
  await query(
    `INSERT INTO comments (id, workspace_id, task_id, author_id, body, visibility, created_at)
     SELECT $1, $2, id, $3, $4, $5::"Visibility", $6
     FROM tasks WHERE workspace_id = $2 AND number = $7`,
    [
      randomUUID(),
      admin.workspaceId,
      by.membershipId,
      body,
      visibility,
      at,
      Number(taskKey.slice(2)),
    ],
  );
}

/** A saved view straight into the database (S52); returns its id. */
export async function addSavedView(
  owner: Member,
  surface: "TASKS" | "DASHBOARD" | "MY_WORK",
  name: string,
  search: string,
  /** Shared with the team (S53). */
  shared = false,
): Promise<string> {
  const id = randomUUID();
  await query(
    `INSERT INTO saved_views
       (id, workspace_id, owner_id, surface, name, name_key, query, shared, updated_at)
     VALUES ($1, $2, $3, $4::"SavedViewSurface", $5, $6, $7, $8, now())`,
    [
      id,
      owner.workspaceId,
      owner.membershipId,
      surface,
      name,
      name.toLowerCase().replace(/\s+/g, " ").trim(),
      search,
      shared,
    ],
  );
  return id;
}

/** Whether a saved view exists and is shared: null if it does not exist (S53). */
export async function savedViewShared(id: string): Promise<boolean | null> {
  const [row] = await query<{ shared: boolean }>(
    "SELECT shared FROM saved_views WHERE id = $1",
    [id],
  );
  return row ? row.shared : null;
}

/** The names of a person's saved views on a page, A to Z (S52). */
export async function savedViewNames(
  owner: Member,
  surface: "TASKS" | "DASHBOARD" | "MY_WORK",
): Promise<string[]> {
  const rows = await query<{ name: string }>(
    `SELECT name FROM saved_views
     WHERE workspace_id = $1 AND owner_id = $2 AND surface = $3::"SavedViewSurface"
     ORDER BY name_key`,
    [owner.workspaceId, owner.membershipId, surface],
  );
  return rows.map((row) => row.name);
}

/** The stored query of a person's view of that name (S52). */
export async function savedViewQuery(
  owner: Member,
  name: string,
): Promise<string | undefined> {
  const [row] = await query<{ query: string }>(
    "SELECT query FROM saved_views WHERE workspace_id = $1 AND owner_id = $2 AND name = $3",
    [owner.workspaceId, owner.membershipId, name],
  );
  return row?.query;
}
