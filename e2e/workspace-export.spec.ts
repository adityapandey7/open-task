// E11 S91: export all workspace data. One test per acceptance criterion plus
// every state of the mockup, each captured to e2e/__screenshots__/S91-<project>-<state>.png.
// Workspaces are seeded through the database. The export itself is the
// `export.workspace` job, driven through POST /api/jobs/run with the test clock and
// limited to this export's jobs (x-test-job-prefix), so parallel tests and
// --repeat-each never run each other's. The download is read from the real route.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addClient,
  addMember,
  addProject,
  addTasks,
  addVersion,
  newAdmin,
  openAs,
  shot,
  signIn,
  type Member,
} from "./client-work-db";
import { breakServerCalls, expectSizeLine, holdServerCalls } from "./helpers";
import { localTime } from "../src/lib/dates";
import { unzipText } from "../tests/support/unzip";

const hex = () => randomBytes(8).toString("hex");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const PAGE = "/settings/export";
const JOBS = "/api/jobs/run";
const FILE_TEXT = "%PDF-1.7 the brief for the launch";

const root = (page: Page) => page.locator("main .xp");
const title = (page: Page) => page.getByRole("heading", { level: 1, name: "Export workspace data" });
const requestButton = (page: Page, name = "Request export") =>
  root(page).getByRole("button", { name, exact: true });
const statusLine = (page: Page, text: string | RegExp) =>
  root(page).locator(".xp-status").filter({ hasText: text });
const alertWith = (page: Page, text: string | RegExp) =>
  root(page).getByRole("alert").filter({ hasText: text });
const noteWith = (page: Page, text: string | RegExp) =>
  root(page).getByRole("status").filter({ hasText: text });
const download = (page: Page) => root(page).getByRole("link", { name: "Download" });

interface Seeded {
  admin: Member;
  clientName: string;
  taskTitle: string;
  fileName: string;
  storageKey: string;
}

/** A workspace with a client, a project, a task and one uploaded file that is really in storage. */
async function seed(): Promise<Seeded> {
  const admin = await newAdmin();
  const clientName = `Northwind ${hex()}`;
  const client = await addClient(admin, clientName);
  const project = await addProject(admin, client, `Launch ${hex()}`);
  const taskTitle = `Plan the launch ${hex()}`;
  const [key] = await addTasks(admin, [{ title: taskTitle, owner: admin, clientId: client, projectId: project }]);
  const fileName = `brief-${hex()}.pdf`;
  const id = await addVersion(admin, key, { version: 1, of: fileName, by: admin, added: "2026-12-10T09:00:00Z" });
  const [{ storage_key }] = await query<{ storage_key: string }>(
    "SELECT storage_key FROM deliverables WHERE id = $1",
    [id],
  );
  const directory = process.env.E2E_FILE_STORAGE_DIR!;
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, storage_key), FILE_TEXT);
  return { admin, clientName, taskTitle, fileName, storageKey: storage_key };
}

interface ExportRow {
  id: string;
  status: string;
  failure: string | null;
  step: string;
  storage_key: string | null;
  expires_at: Date | null;
  file_name: string | null;
  file_count: number | null;
  record_count: number | null;
  table_count: number | null;
}

const latest = async (workspaceId: string) =>
  (
    await query<ExportRow>(
      `SELECT id, status::text, failure, step, storage_key, expires_at, file_name, file_count,
         record_count, table_count
       FROM workspace_exports WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [workspaceId],
    )
  )[0];

/** Runs this export's job as the every-minute scheduler would. */
const runJob = (page: Page, prefix: string, at = Date.now() + MINUTE) =>
  page.request.post(JOBS, {
    headers: {
      authorization: `Bearer ${process.env.E2E_CRON_SECRET}`,
      "x-test-now": new Date(at).toISOString(),
      "x-test-job-prefix": prefix,
    },
  });

const stored = async (key: string) => {
  try {
    await stat(join(process.env.E2E_FILE_STORAGE_DIR!, key));
    return true;
  } catch {
    return false;
  }
};

/** Presses Request export and waits until the page shows the export being made. */
async function ask(page: Page, workspaceId: string) {
  await requestButton(page).click();
  await expect(root(page).getByRole("heading", { name: "Export in progress" })).toBeVisible();
  const row = await latest(workspaceId);
  expect(row.status).toBe("PREPARING");
  return row.id;
}

/** Runs the job and waits for the page to offer the download. */
async function finish(page: Page, id: string) {
  const answer = await runJob(page, `export.workspace:${id}`);
  expect(answer.status()).toBe(200);
  await expect(download(page)).toBeVisible({ timeout: 20_000 });
}

/** Presses Download and reads the zip the browser saves. */
async function save(page: Page) {
  const saved = page.waitForEvent("download");
  await download(page).click();
  const file = await saved;
  const path = await file.path();
  return { name: file.suggestedFilename(), entries: unzipText(await readFile(path)) };
}

// ---- Criterion 1: an Admin requests an export and gets all records and files ----

test("an Admin requests an export and downloads a zip of all records and files", async ({ page }) => {
  const world = await seed();
  const { admin } = world;
  await openAs(page, admin, "/settings");
  const entry = page.locator("main li.row").filter({ hasText: "Export workspace data" });
  await expect(entry).toContainText("Download a copy of all records and files.");
  await entry.getByRole("link", { name: "Export workspace data" }).click();
  await expect(title(page)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${PAGE}$`));
  await page.waitForLoadState("networkidle");

  // State 1: idle, with what is in the file and who may download it.
  await expect(root(page).getByRole("heading", { name: "What is in the export" })).toBeVisible();
  await expect(root(page)).toContainText("Phone numbers are included only for you");
  await expect(statusLine(page, "No export has been made yet.")).toBeVisible();
  await shot(page, "S91", "idle");

  // State 2: requesting. The button locks so it cannot be pressed twice.
  const release = await holdServerCalls(page);
  await requestButton(page).click();
  await expect(root(page).getByRole("button", { name: "Requesting..." })).toHaveAttribute("aria-disabled", "true");
  await expect(statusLine(page, "Sending your request...")).toBeVisible();
  await shot(page, "S91", "requesting");
  release();

  // State 3: preparing.
  await expect(root(page).getByRole("heading", { name: "Export in progress" })).toBeVisible();
  const row = await latest(admin.workspaceId);
  expect(row.status).toBe("PREPARING");
  await query(
    "UPDATE workspace_exports SET step = 'files', progress = 55, files_done = 212, files_total = 384 WHERE id = $1",
    [row.id],
  );
  await expect(root(page).getByRole("progressbar", { name: "Export progress" })).toHaveAttribute(
    "aria-valuenow",
    "55",
    { timeout: 15_000 },
  );
  await expect(root(page).getByText("Adding uploaded files (212 of 384)")).toBeVisible();
  await expect(requestButton(page)).toHaveAttribute("aria-disabled", "true");
  await expect(root(page)).toContainText("Unavailable while this export is running.");
  await expect(statusLine(page, "Preparing your export: adding uploaded files, 55 percent.")).toBeVisible();
  await expect(root(page)).toContainText("You (Priya Sharma)");
  await shot(page, "S91", "preparing");
  // A second ask is refused while it runs.
  await requestButton(page).click({ force: true });
  expect(Number((await query<{ n: string }>("SELECT count(*)::text n FROM workspace_exports WHERE workspace_id = $1", [admin.workspaceId]))[0].n)).toBe(1);

  // State 4: ready.
  await finish(page, row.id);
  await expect(noteWith(page, "Your export is ready.")).toBeVisible();
  await expect(root(page)).toContainText(/\d+ spreadsheets, [\d,]+ records, 1 file/);
  await expect(root(page)).toContainText("you must be signed in as an Admin to download");
  await expect(root(page).locator(".xp-fn")).toHaveText(/-export-\d{4}-\d{2}-\d{2}\.zip$/);
  await expectSizeLine(page, root(page).locator(".xp-file"));
  await shot(page, "S91", "ready");

  const { name, entries } = await save(page);
  expect(name).toMatch(/^brightlane-studio-export-\d{4}-\d{2}-\d{2}\.zip$/);
  expect(entries["csv/clients.csv"]).toContain(world.clientName);
  expect(entries["csv/tasks.csv"]).toContain(world.taskTitle);
  expect(entries["README.txt"]).toContain("Brightlane Studio");
  expect(JSON.parse(entries["data.json"]).tables.tasks.map((t: { title: string }) => t.title)).toContain(
    world.taskTitle,
  );
  // The uploaded file, in its own folder, as it was stored.
  const filePath = Object.keys(entries).find((n) => n.startsWith("files/") && n.endsWith(world.fileName));
  expect(filePath).toBeTruthy();
  expect(entries[filePath!]).toBe(FILE_TEXT);
  expect(entries["csv/deliverables.csv"]).toContain(filePath!);
  const done = await latest(admin.workspaceId);
  expect(done).toMatchObject({ status: "READY", file_count: 1 });
  expect(done.record_count).toBeGreaterThan(5);
});

// ---- Criterion 2: nothing from another workspace ----

test("the export holds nothing from another workspace, and phone numbers only for the Admin who asked", async ({
  page,
}) => {
  const mine = await seed();
  const other = await seed();
  const colleague = await addMember(mine.admin, "Rahul Mehta", "ADMIN");
  const member = await addMember(mine.admin, "Neha Iyer", "MEMBER");
  await query("UPDATE users SET phone = $2 WHERE id = $1", [mine.admin.userId, "+911111122222"]);
  await query("UPDATE users SET phone = $2 WHERE id = $1", [colleague.userId, "+913333344444"]);
  await query("UPDATE users SET phone = $2 WHERE id = $1", [member.userId, "+914444455555"]);
  await query("UPDATE users SET phone = $2 WHERE id = $1", [other.admin.userId, "+915555566666"]);

  await openAs(page, mine.admin, PAGE);
  const id = await ask(page, mine.admin.workspaceId);
  await finish(page, id);
  const { entries } = await save(page);

  const all = Object.values(entries).join("\n");
  for (const foreign of [other.clientName, other.taskTitle, other.fileName, other.admin.workspaceId, other.admin.email]) {
    expect(all, foreign).not.toContain(foreign);
  }
  expect(Object.keys(entries).filter((n) => n.includes(other.fileName))).toEqual([]);
  for (const record of Object.values(JSON.parse(entries["data.json"]).tables) as Record<string, unknown>[][]) {
    for (const item of record) {
      if ("workspaceId" in item) expect(item.workspaceId).toBe(mine.admin.workspaceId);
    }
  }
  // Names and emails of members are in; only the asking Admin's phone is.
  expect(entries["csv/members.csv"]).toContain("Neha Iyer");
  expect(entries["csv/members.csv"]).toContain(member.email);
  expect(all).toContain("+911111122222");
  for (const hidden of ["+913333344444", "+914444455555", "+915555566666"]) expect(all, hidden).not.toContain(hidden);
});

// ---- Criterion 3: a non-Admin and an expired link are denied ----

test("a non-Admin, another workspace's Admin and a signed-out visitor are denied", async ({ page }) => {
  const world = await seed();
  const member = await addMember(world.admin, "Neha Iyer", "MEMBER");
  const manager = await addMember(world.admin, "Karan Mehta", "MANAGER");
  const stranger = await seed();

  await openAs(page, world.admin, PAGE);
  const id = await ask(page, world.admin.workspaceId);
  await finish(page, id);
  const link = `/api/export/workspace/${id}`;

  // The page itself: a refusal in words, not a form (state 9).
  for (const who of [member, manager]) {
    await openAs(page, who, PAGE);
    await expect(page.getByRole("heading", { level: 1, name: "Only Admins can export workspace data" })).toBeVisible();
    await expect(page.locator("main")).toContainText(`Your role is ${who === member ? "Member" : "Manager"}.`);
    await expect(page.locator("main")).not.toContainText(world.fileName);
    await expect(page.locator("main").getByRole("button", { name: /Request/ })).toHaveCount(0);
    if (who === member) await shot(page, "S91", "non-admin");
  }
  await openAs(page, member, "/settings");
  await expect(page.locator("main")).not.toContainText("Export workspace data");

  // The download: the same "not available" page and status for every refusal (state 10).
  for (const who of [member, manager, stranger.admin]) {
    await signIn(page, who);
    const answer = await page.goto(link);
    expect(answer!.status(), who.name).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "This download is not available" })).toBeVisible();
    expect(answer!.headers()["content-type"]).not.toContain("zip");
  }
  // Signed out: sent to sign in first.
  await page.context().clearCookies();
  await page.goto(link);
  await expect(page).toHaveURL(/\/sign-in/);

  // An unknown id reads the same as a real one that is not yours.
  await signIn(page, world.admin);
  const unknown = await page.goto(`/api/export/workspace/${randomUUID()}`);
  expect(unknown!.status()).toBe(404);

  // And the Admin of the workspace still downloads it.
  await signIn(page, world.admin);
  const response = await page.request.get(link);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe("application/zip");
  expect(response.headers()["content-disposition"]).toContain("attachment");
  expect(response.headers()["cache-control"]).toBe("no-store");
});

test("an expired link is denied, the page says so, and the expiry job removes the file", async ({ page }) => {
  const world = await seed();
  await openAs(page, world.admin, PAGE);
  const id = await ask(page, world.admin.workspaceId);
  await finish(page, id);
  const ready = await latest(world.admin.workspaceId);
  expect(await stored(ready.storage_key!)).toBe(true);
  const link = `/api/export/workspace/${id}`;

  // The 24 hours pass for the link (the route reads the time itself).
  await query("UPDATE workspace_exports SET expires_at = now() - interval '1 minute' WHERE id = $1", [id]);
  const answer = await page.goto(link);
  expect(answer!.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: "This download is not available" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to Export settings" })).toBeVisible();
  await shot(page, "S91", "link-denied");

  // The page: expired, with no Download, and a new export is offered (state 5).
  await openAs(page, world.admin, PAGE);
  await expect(noteWith(page, "Your last export has expired.")).toBeVisible();
  await expect(download(page)).toHaveCount(0);
  await expect(root(page).getByText("File deleted")).toBeVisible();
  await expect(statusLine(page, /^Last export expired on \d+ \w+ \d{4}\.$/)).toBeVisible();
  await expect(requestButton(page)).toBeVisible();
  await shot(page, "S91", "expired");

  // The job that removes the file runs 24 hours after the export was made.
  const early = await runJob(page, `export.expire:${id}`, Date.now() + 2 * HOUR);
  expect(early.status()).toBe(200);
  // Not due yet (its run time is 24 hours after the export): nothing was removed.
  expect(await stored(ready.storage_key!)).toBe(true);
  expect((await latest(world.admin.workspaceId)).status).toBe("READY");
  await runJob(page, `export.expire:${id}`, Date.now() + 26 * HOUR);
  expect((await latest(world.admin.workspaceId)).status).toBe("EXPIRED");
  expect(await stored(ready.storage_key!)).toBe(false);
  expect((await page.goto(link))!.status()).toBe(404);
});

// ---- The other states of the mockup ----

test("an export that fails shows a reference and offers Try again", async ({ page }) => {
  const world = await seed();
  // An uploaded file that can no longer be read.
  const directory = process.env.E2E_FILE_STORAGE_DIR!;
  await rm(join(directory, world.storageKey));

  await openAs(page, world.admin, PAGE);
  const id = await ask(page, world.admin.workspaceId);
  await runJob(page, `export.workspace:${id}`);
  const failed = alertWith(page, "The export did not finish.");
  await expect(failed).toBeVisible({ timeout: 20_000 });
  await expect(failed).toContainText("We could not read some uploaded files, so no download was made.");
  await expect(failed).toContainText("Nothing in your workspace was changed.");
  await expect(failed).toContainText(`reference EXP-${id.replaceAll("-", "").slice(0, 4).toUpperCase()}`);
  await expect(root(page).locator(".xp-badge.bad")).toHaveText("Failed");
  await expect(root(page)).toContainText("while adding uploaded files");
  await expect(statusLine(page, "Export failed. Try again.")).toBeVisible();
  await expect(download(page)).toHaveCount(0);
  expect((await latest(world.admin.workspaceId)).storage_key).toBeNull();
  await shot(page, "S91", "failed");

  // Try again starts a fresh export.
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(root(page).getByRole("heading", { name: "Export in progress" })).toBeVisible();
  const next = await latest(world.admin.workspaceId);
  expect(next.id).not.toBe(id);
  expect(next.status).toBe("PREPARING");
});

test("a request that cannot be sent says so, changes nothing and can be tried again", async ({ page }) => {
  const world = await seed();
  await openAs(page, world.admin, PAGE);
  const mend = await breakServerCalls(page);
  await requestButton(page).click();
  const error = alertWith(page, "We could not start the export.");
  await expect(error).toBeVisible();
  await expect(error).toContainText("Nothing was requested. Check your connection and try again.");
  await expect(statusLine(page, "Error: export not requested.")).toBeVisible();
  expect(await latest(world.admin.workspaceId)).toBeUndefined();
  await shot(page, "S91", "request-error");

  await mend();
  await root(page).getByRole("button", { name: "Try again", exact: true }).click();
  await expect(root(page).getByRole("heading", { name: "Export in progress" })).toBeVisible();
  expect((await latest(world.admin.workspaceId)).status).toBe("PREPARING");
});

test("another Admin's running export holds the button, and the page shows its download when it is ready", async ({
  page,
}) => {
  const world = await seed();
  const rahul = await addMember(world.admin, "Rahul Mehta", "ADMIN");
  const id = randomUUID();
  const [{ created_at: started }] = await query<{ created_at: Date }>(
    `INSERT INTO workspace_exports (id, workspace_id, requested_by_id, status, step, progress, updated_at)
     VALUES ($1, $2, $3, 'PREPARING', 'records', 30, now()) RETURNING created_at`,
    [id, world.admin.workspaceId, rahul.membershipId],
  );
  await openAs(page, world.admin, PAGE);
  await expect(noteWith(page, "An export is already running.")).toBeVisible();
  await expect(noteWith(page, "An export is already running.")).toContainText(
    `Rahul Mehta started it at ${localTime(new Date(started))}.`,
  );
  await expect(root(page).getByRole("progressbar", { name: "Export progress" })).toHaveAttribute("aria-valuenow", "30");
  await expect(root(page)).toContainText("Phone numbers in this export are those of the Admin who requested it.");
  await expect(requestButton(page)).toHaveAttribute("aria-disabled", "true");
  await expect(root(page)).toContainText("Unavailable while Rahul's export is running.");
  await expect(statusLine(page, "An export started by Rahul Mehta is running.")).toBeVisible();
  await shot(page, "S91", "already-running");
  await requestButton(page).click({ force: true });
  expect(
    Number((await query<{ n: string }>("SELECT count(*)::text n FROM workspace_exports WHERE workspace_id = $1", [world.admin.workspaceId]))[0].n),
  ).toBe(1);

  // It finishes: every Admin sees the download, and who asked.
  await query(
    `UPDATE workspace_exports SET status = 'READY', storage_key = $2, file_name = 'brightlane-export.zip', size = 4860000,
       table_count = 29, record_count = 64, file_count = 1, finished_at = now(), expires_at = now() + interval '23 hours'
     WHERE id = $1`,
    [id, randomBytes(16).toString("hex")],
  );
  await expect(download(page)).toBeVisible({ timeout: 20_000 });
  await expect(root(page)).toContainText("Rahul Mehta");
  await expect(root(page)).not.toContainText("You (");
  await expect(root(page)).toContainText("29 spreadsheets, 64 records, 1 file");
  // A new export is offered while this one is ready, and replaces it.
  await requestButton(page, "Request a new export").click();
  await expect(root(page).getByRole("heading", { name: "Export in progress" })).toBeVisible();
  expect((await query<{ status: string }>("SELECT status::text FROM workspace_exports WHERE id = $1", [id]))[0].status).toBe(
    "EXPIRED",
  );
});

test("the page links back to Settings and Request export works from the keyboard", async ({
  page,
}) => {
  const world = await seed();
  await openAs(page, world.admin, PAGE);
  await expect(page.locator("main p.xp-crumb a")).toHaveText("← Settings");
  await requestButton(page).focus();
  await expect(requestButton(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(root(page).getByRole("heading", { name: "Export in progress" })).toBeVisible();
});

test("a stale screen of a person who lost the Admin role cannot start an export", async ({ page }) => {
  const world = await seed();
  const colleague = await addMember(world.admin, "Rahul Mehta", "ADMIN");
  await openAs(page, colleague, PAGE);
  await expect(requestButton(page)).toBeVisible();
  await query("UPDATE memberships SET role = 'MANAGER' WHERE id = $1", [colleague.membershipId]);
  await requestButton(page).click();
  // The page no longer works for them: it reloads into the refusal, or says so.
  await expect(
    page
      .getByRole("heading", { name: "Only Admins can export workspace data" })
      .or(alertWith(page, /no longer export|could not start/)),
  ).toBeVisible({ timeout: 15_000 });
  expect(await latest(world.admin.workspaceId)).toBeUndefined();
});
