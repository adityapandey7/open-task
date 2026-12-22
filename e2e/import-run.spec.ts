// E09 S76: run an import, with the error report. One test per acceptance
// criterion plus every state of the mockup, each captured to
// e2e/__screenshots__/S76-<project>-<state>.png (the dialog at viewport size).
// Files are uploaded through the real route and mapped through the page; the
// run itself is the `import.run` job, driven through POST /api/jobs/run with a
// test clock and limited to this batch's jobs (x-test-job-prefix), so parallel
// tests and --repeat-each never run each other's. What was made is read back
// from the database.
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createSession, query } from "./auth-db";
import {
  addClient,
  addClientUser,
  addMember,
  addProject,
  holdNavigation,
  newAdmin,
  openAs,
  prefetched,
  shot,
  signIn,
  type Member,
} from "./client-work-db";
import { breakServerCalls, holdServerCalls, isNarrow } from "./helpers";
import { saveScreenshot } from "./screenshot";
import { localFullDay } from "../src/lib/dates";

const hex = () => randomBytes(8).toString("hex");
const MAP = "/settings/import/map";
const RUN = "/settings/import/run";
const JOBS = "/api/jobs/run";
const MINUTE = 60_000;

// The page being left stays in the document, hidden, while the next one shows.
const root = (page: Page) => page.locator("main .imp:visible");
const title = (page: Page) => page.getByRole("heading", { level: 1, name: "Run import" });
const tile = (page: Page, label: string) => root(page).locator(".imp-sum").filter({ hasText: label });
const alert = (page: Page, text: string) => root(page).getByRole("alert").filter({ hasText: text });
const note = (page: Page, text: string) => root(page).getByRole("status").filter({ hasText: text });
const toast = (page: Page) => root(page).locator(".imp-toast");
const cont = (page: Page) => root(page).locator(".imp-bottom .btn-primary");
const startButton = (page: Page) => root(page).getByRole("button", { name: /^Import [\d,]+ tasks?$/ });
const progress = (page: Page) => root(page).getByRole("progressbar", { name: "Import progress" });

const HEAD = "Task,Client,Project,Assignee,Status,Due date,Priority,Tags,Notes";
const csv = (...lines: string[]) => Buffer.from(lines.join("\r\n") + "\r\n");

async function seed() {
  const admin = await newAdmin();
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const karan = await addMember(admin, "Karan Mehta", "MANAGER");
  const north = await addClient(admin, "Northwind Foods", [karan]);
  const blue = await addClient(admin, "Bluebird Dental", [karan]);
  const lumen = await addClient(admin, "Lumen Cycles");
  const harbor = await addClient(admin, "Harbor & Pine");
  const email = await addProject(admin, north, "Email");
  return { admin, neha, karan, north, blue, lumen, harbor, email };
}

const good = (n: number, client = "Northwind Foods", tag = "") =>
  Array.from(
    { length: n },
    (_, i) =>
      `Task ${i + 1} ${hex()},${client},,Neha Iyer,In progress,2027-01-${String((i % 28) + 1).padStart(2, "0")},High,${tag},`,
  );

/** Uploads through the route the page uses, as `who`; the batch id. */
async function upload(request: APIRequestContext, who: Member, body: Buffer, name = `q1-${hex()}.csv`) {
  const baseURL = test.info().project.use.baseURL!;
  const session = await createSession(who.userId, baseURL);
  const response = await request.post("/api/import/upload", {
    headers: {
      cookie: `${session.name}=${session.value}`,
      origin: baseURL,
      "x-screen": who.membershipId,
      "x-file-name": encodeURIComponent(name),
      "content-type": "application/octet-stream",
    },
    data: body,
  });
  const answer = await response.json();
  expect(answer.status).toBe("ok");
  return answer.summary.batchId as string;
}

/** Maps the batch through the page and lands on step 3. */
async function confirmPage(page: Page, who: Member, batch: string) {
  await openAs(page, who, `${MAP}?batch=${batch}`);
  await expect(page.getByRole("heading", { level: 1, name: "Map columns and preview" })).toBeVisible();
  const go = root(page).locator(".imp-bottom .btn-primary");
  await expect(go).not.toHaveAttribute("aria-disabled", "true");
  await go.click();
  await expect(page).toHaveURL(new RegExp(`${RUN}\\?batch=${batch}$`));
  await expect(title(page)).toBeVisible();
  await expect(root(page).locator(".imp-steps li.cur")).toContainText("Run import");
}

/** Runs this batch's due jobs as the every-minute scheduler would (`only`: a narrower key prefix). */
const runJobs = (page: Page, batch: string, only = "") =>
  page.request.post(JOBS, {
    headers: {
      authorization: `Bearer ${process.env.E2E_CRON_SECRET}`,
      "x-test-now": new Date(Date.now() + MINUTE).toISOString(),
      "x-test-job-prefix": `import.run:${batch}:${only}`,
    },
  });

/** Presses Import, confirms in the dialog; the page is then starting or running. */
async function start(page: Page, count: number, settle = true) {
  await startButton(page).click();
  const dialog = page.getByRole("dialog", { name: `Create ${count} ${count === 1 ? "task" : "tasks"}?` });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: `Create ${count} ${count === 1 ? "task" : "tasks"}` }).click();
  // The job is queued once the page shows the run (or the problem).
  if (settle) await expect(root(page).getByRole("heading", { name: "Importing..." }).or(alert(page, "We could not start"))).toBeVisible();
}

interface Stored {
  status: string;
  run_no: number;
  stopped_reason: string | null;
  started_by_id: string | null;
}
const stored = async (batch: string) =>
  (await query<Stored>("SELECT status, run_no, stopped_reason, started_by_id FROM import_batches WHERE id = $1", [batch]))[0];
const storedRows = (batch: string) =>
  query<{ row_number: number; status: string; reason: string | null; task_id: string | null }>(
    "SELECT row_number, status, reason, task_id FROM import_rows WHERE batch_id = $1 ORDER BY row_number",
    [batch],
  );
const taskCount = async (workspaceId: string) =>
  Number((await query<{ n: string }>("SELECT count(*)::text n FROM tasks WHERE workspace_id = $1", [workspaceId]))[0].n);
const jobCount = async (batch: string) =>
  Number(
    (await query<{ n: string }>("SELECT count(*)::text n FROM scheduled_jobs WHERE dedupe_key LIKE $1", [`import.run:${batch}:%`]))[0].n,
  );

/** The dialog is a viewport-sized capture (the backdrop covers the viewport only). */
const dialogShot = (page: Page, state: string) =>
  page.screenshot({ path: `e2e/__screenshots__/S76-${test.info().project.name}-${state}.png` });

// ---- Criterion 1: a valid preview, once confirmed, makes tasks with source import ----

test("a valid file is confirmed and run: tasks are made with the source import and nobody is told", async ({
  page,
  request,
}) => {
  const w = await seed();
  const batch = await upload(request, w.admin, csv(HEAD, ...good(3)));
  await confirmPage(page, w.admin, batch);

  await expect(root(page).locator(".imp-file")).toContainText("3 rows \u00b7 3 ready \u00b7 0 flagged \u00b7 mapped by Priya Sharma");
  await expect(tile(page, "rows in the file")).toContainText("3");
  await expect(tile(page, "will be created")).toContainText("3");
  await expect(tile(page, "will be skipped")).toContainText("0");
  await expect(tile(page, "already imported")).toContainText("0");
  const what = root(page).getByRole("region", { name: "What will happen" });
  await expect(what).toContainText('3 tasks are created, marked with the source "import".');
  await expect(what).toContainText("No notification is sent for imported tasks.");
  await expect(what).toContainText("You can run the import once.");
  await expect(root(page)).toContainText("There is no one-click undo.");
  await expect(root(page).getByRole("link", { name: "Back to mapping" })).toHaveAttribute("href", `${MAP}?batch=${batch}`);
  await expect(startButton(page)).toHaveText("Import 3 tasks");
  await shot(page, "S76", "confirm");
  // Looking made nothing.
  expect(await taskCount(w.admin.workspaceId)).toBe(0);
  expect((await stored(batch)).status).toBe("MAPPED");

  // The dialog names the count; focus starts on Cancel; Cancel starts nothing.
  await startButton(page).click();
  const dialog = page.getByRole("dialog", { name: "Create 3 tasks?" });
  await expect(dialog).toContainText("This creates 3 tasks in Brightlane Studio from");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await dialogShot(page, "confirm-dialog");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  expect((await stored(batch)).status).toBe("MAPPED");

  // Starting: acknowledged at once, the button busy.
  const release = await holdServerCalls(page);
  await start(page, 3, false);
  await expect(root(page).getByRole("status").filter({ hasText: "Starting the import..." })).toBeVisible();
  await expect(cont(page)).toContainText("Starting...");
  await expect(cont(page)).toHaveAttribute("aria-disabled", "true");
  await shot(page, "S76", "starting");
  release();
  await expect(root(page).getByRole("heading", { name: "Importing..." })).toBeVisible();
  await expect(note(page, "0 of 3 rows processed.")).toBeVisible();
  await expect(progress(page)).toHaveAttribute("aria-valuenow", "0");
  expect((await stored(batch)).status).toBe("RUNNING");

  // The scheduler runs the job; the page, still open, sees it finish.
  expect((await runJobs(page, batch)).ok()).toBe(true);
  await expect(note(page, "Import finished. All 3 rows were created as tasks.")).toBeVisible({ timeout: 15_000 });
  await expect(toast(page)).toContainText("Import finished. 3 tasks created.");
  await expect(tile(page, "created")).toContainText("3");
  await expect(tile(page, "skipped, see report")).toContainText("0");
  await expect(root(page).getByRole("link", { name: "Download error report (CSV)" })).toHaveCount(0);
  await expect(root(page)).toContainText('These tasks have the source "import" in their history.');
  await expect(root(page).getByRole("link", { name: "View imported tasks" })).toHaveAttribute("href", "/dashboard");
  await expect(root(page).locator(".imp-lead")).toContainText(/^Finished \d+ \w+ 20\d\d, \d\d:\d\d\.$/);
  await shot(page, "S76", "success");

  // What was made.
  const made = await query<{ title: string; owner_id: string; assigned_by_id: string; visibility: string; number: number }>(
    `SELECT title, owner_id, assigned_by_id, visibility, number FROM tasks WHERE workspace_id = $1 ORDER BY number`,
    [w.admin.workspaceId],
  );
  expect(made).toHaveLength(3);
  expect(made.map((t) => t.number)).toEqual([1, 2, 3]);
  expect(made.every((t) => t.owner_id === w.neha.membershipId && t.assigned_by_id === w.admin.membershipId)).toBe(true);
  expect(made.every((t) => t.visibility === "INTERNAL")).toBe(true);
  const sources = await query<{ source: string; n: string }>(
    `SELECT source::text, count(*)::text n FROM activity_entries WHERE workspace_id = $1 GROUP BY source`,
    [w.admin.workspaceId],
  );
  expect(sources).toEqual([{ source: "IMPORT", n: expect.any(String) }]);
  // Neha was given three tasks and was told nothing: no notification, no queued message.
  const told = await query<{ n: string }>(
    `SELECT (SELECT count(*) FROM notifications WHERE workspace_id = $1)
          + (SELECT count(*) FROM outbound_emails WHERE workspace_id = $1)
          + (SELECT count(*) FROM scheduled_jobs WHERE workspace_id = $1 AND kind = 'notify.deliver') AS n`,
    [w.admin.workspaceId],
  );
  expect(Number(told[0].n)).toBe(0);
  expect((await stored(batch)).status).toBe("DONE");
});

test("a run is worked in chunks: the page shows progress, survives a reload, and the run goes on when the page is left", async ({
  page,
  request,
}) => {
  const w = await seed();
  const batch = await upload(request, w.admin, csv(HEAD, ...good(450, "Northwind Foods", "q1")));
  await confirmPage(page, w.admin, batch);
  await expect(tile(page, "will be created")).toContainText("450");
  await start(page, 450);
  await expect(note(page, "0 of 450 rows processed.")).toBeVisible();

  // One chunk of 200 rows.
  await runJobs(page, batch, "1:0");
  await expect(note(page, "200 of 450 rows processed. 200 tasks created, 0 skipped.")).toBeVisible({ timeout: 15_000 });
  await expect(progress(page)).toHaveAttribute("aria-valuenow", "44");
  await expect(root(page)).toContainText("You can leave this page. The import keeps running and the result will be here when you come back.");
  await shot(page, "S76", "running");
  expect(await taskCount(w.admin.workspaceId)).toBe(200);

  // Partial progress after a reload.
  await page.reload();
  await expect(note(page, "200 of 450 rows processed. 200 tasks created, 0 skipped.")).toBeVisible();
  await expect(progress(page)).toHaveAttribute("aria-valuenow", "44");
  await shot(page, "S76", "partial-reload");

  // Leave the page: the rest runs without it, and the result is there on return.
  await page.goto("/home");
  await runJobs(page, batch);
  await page.goto(`${RUN}?batch=${batch}`);
  await expect(note(page, "Import finished. All 450 rows were created as tasks.")).toBeVisible();
  await expect(toast(page)).toHaveCount(0);
  expect(await taskCount(w.admin.workspaceId)).toBe(450);
  const numbers = await query<{ min: number; max: number; n: string }>(
    "SELECT min(number) min, max(number) max, count(DISTINCT number)::text n FROM tasks WHERE workspace_id = $1",
    [w.admin.workspaceId],
  );
  expect(numbers[0]).toMatchObject({ min: 1, max: 450, n: "450" });
  // Each of 450 rows made one task, once.
  const rows = await storedRows(batch);
  expect(new Set(rows.map((r) => r.task_id)).size).toBe(450);
  // The tag was made once and put on each task.
  const tagged = await query<{ n: string }>(
    "SELECT count(*)::text n FROM task_tags WHERE workspace_id = $1",
    [w.admin.workspaceId],
  );
  expect(Number(tagged[0].n)).toBe(450);
});

// ---- Criterion 2: invalid rows are skipped and listed with reasons ----

test("invalid rows are skipped, listed with their reasons, and the same list downloads as a CSV with formulas written as text", async ({
  page,
  request,
}) => {
  const w = await seed();
  const lines = [
    HEAD,
    ...good(2),
    `Refresh pricing page,Bluebrd Dental,,Neha Iyer,Not started,2027-01-22,Medium,,`,
    `Audit ad spend,Lumen Cycles,,Sam Okafor,In progress,2027-02-05,High,,`,
    `Client call notes,Harbor & Pine,,Neha Iyer,Pending review,2027-01-31,Low,,`,
    `Book studio,Lumen Cycles,,Neha Iyer,Not started,31/02/2027,Medium,,`,
    `,Northwind Foods,,Neha Iyer,Not started,,Medium,,`,
    `"=HYPERLINK(""http://evil.test"",""x"")",Nowhere Ltd,,,,,,,"+SUM(1,2)"`,
  ];
  const batch = await upload(request, w.admin, csv(...lines), "client-tasks-q1.csv");
  await confirmPage(page, w.admin, batch);
  await expect(tile(page, "will be created")).toContainText("2");
  await expect(tile(page, "will be skipped")).toContainText("6");
  await expect(root(page)).toContainText("6 rows are skipped and listed in a downloadable error report.");
  await start(page, 2);
  await runJobs(page, batch);

  await expect(note(page, "Import finished with 6 rows skipped.")).toContainText("2 tasks were created.", { timeout: 15_000 });
  await expect(tile(page, "created")).toContainText("2");
  await expect(tile(page, "skipped, see report")).toContainText("6");
  const table = root(page).getByRole("region", { name: "Skipped rows" });
  const skippedRow = (n: number) =>
    isNarrow(page)
      ? root(page).locator(".imp-rcard").filter({ hasText: new RegExp(`^Row ${n}:`) })
      : table.locator("tbody tr").filter({ has: page.locator("td.rn", { hasText: new RegExp(`^${n}$`) }) });
  await expect(skippedRow(3)).toContainText("Refresh pricing page");
  await expect(skippedRow(3)).toContainText('Unknown client "Bluebrd Dental". Closest: Bluebird Dental.');
  await expect(skippedRow(4)).toContainText('Unknown person "Sam Okafor"');
  await expect(skippedRow(5)).toContainText('Unknown status "Pending review"');
  await expect(skippedRow(6)).toContainText('Invalid date "31/02/2027"');
  await expect(skippedRow(7)).toContainText("Missing title");
  await expect(skippedRow(8)).toContainText('Unknown client "Nowhere Ltd"');
  await expect(root(page)).toContainText("Fix those rows in your file and import it again: rows that were already created are skipped.");
  await shot(page, "S76", "partial");

  // The report downloads, and every formula is text.
  const link = root(page).getByRole("link", { name: "Download error report (CSV)" });
  await expect(link).toHaveAttribute("href", `/api/import/report?batch=${batch}`);
  const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
  expect(download.suggestedFilename()).toBe("import-report-client-tasks-q1.csv");
  const text = await readFile((await download.path())!, "utf8");
  expect(text.startsWith("\uFEFFRow,Task,Client,Project,Assignee,Status,Due date,Priority,Tags,Notes,Reason\r\n")).toBe(true);
  const records = text.slice(1).trimEnd().split("\r\n");
  expect(records).toHaveLength(7);
  expect(records[1]).toMatch(/^3,Refresh pricing page,Bluebrd Dental,/);
  expect(records[6]).toContain("'=HYPERLINK(");
  expect(records[6]).toContain("'+SUM(1");
  expect(text).not.toMatch(/\r\n\d+,=/);
  expect(text).not.toMatch(/,\+SUM/);
  // The same file, read as the browser's own request would.
  const direct = await page.request.get(`/api/import/report?batch=${batch}`);
  expect(direct.status()).toBe(200);
  expect(direct.headers()["content-type"]).toBe("text/csv; charset=utf-8");
  expect(direct.headers()["content-disposition"]).toBe('attachment; filename="import-report-client-tasks-q1.csv"');
  expect(direct.headers()["x-content-type-options"]).toBe("nosniff");
  expect(direct.headers()["cache-control"]).toBe("no-store");
  expect(await direct.text()).toBe(text);

  // The file's contents as a person would see them (mockup 14).
  const view = await page.context().newPage();
  await view.setViewportSize(page.viewportSize()!);
  const escaped = text.slice(1).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  await view.setContent(
    `<body style="font-family:system-ui;margin:24px"><h2>import-report-client-tasks-q1.csv</h2><pre style="white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px;background:#f6f7f5;border:1px solid #dde2de;border-radius:6px;padding:12px">${escaped}</pre></body>`,
  );
  await saveScreenshot(view, "S76", "report-csv");
  await view.close();

  const rows = await storedRows(batch);
  expect(rows.map((r) => r.status)).toEqual(["CREATED", "CREATED", "SKIPPED", "SKIPPED", "SKIPPED", "SKIPPED", "SKIPPED", "SKIPPED"]);
  expect(await taskCount(w.admin.workspaceId)).toBe(2);
});

// ---- Criterion 3: a Manager's rows for clients that are not theirs are rejected ----

test("a Manager's rows for unassigned clients are rejected, checked again when the import runs", async ({
  page,
  request,
}) => {
  const w = await seed();
  const lines = [
    HEAD,
    ...good(2, "Northwind Foods"),
    ...good(1, "Bluebird Dental"),
    ...good(1, "Lumen Cycles"),
    ...good(1, "Harbor & Pine"),
  ];
  const batch = await upload(request, w.karan, csv(...lines), "client-tasks-q1.csv");
  await confirmPage(page, w.karan, batch);
  await expect(tile(page, "will be created")).toContainText("3");
  await expect(tile(page, "will be skipped")).toContainText("2");
  await expect(root(page)).toContainText("You are a Manager: rows for clients that are not assigned to you are skipped when the import runs.");
  // Between the preview and the run an Admin takes Bluebird Dental away from Karan.
  await query("DELETE FROM client_managers WHERE client_id = $1 AND membership_id = $2", [w.blue, w.karan.membershipId]);
  await start(page, 3);
  await runJobs(page, batch);

  await expect(note(page, "Import finished with 3 rows skipped.")).toContainText("2 tasks were created for your clients.", { timeout: 15_000 });
  await expect(tile(page, "created")).toContainText("2");
  await expect(tile(page, "skipped, see report")).toContainText("3");
  const table = root(page).getByRole("region", { name: "Skipped rows" });
  if (!isNarrow(page)) {
    await expect(table.locator("tbody tr")).toHaveCount(3);
    await expect(table.locator("tbody tr").filter({ hasText: "Bluebird Dental" })).toContainText("Not assigned to you.");
    await expect(table.locator("tbody tr").filter({ hasText: "Lumen Cycles" })).toContainText("Not assigned to you.");
    await expect(table.locator("tbody tr").filter({ hasText: "Harbor & Pine" })).toContainText("Not assigned to you.");
  } else {
    await expect(root(page).locator(".imp-rcard").filter({ hasText: "Bluebird Dental" })).toContainText("Not assigned to you.");
  }
  await expect(root(page)).toContainText("Ask an Admin to import the rows for the other clients.");
  await shot(page, "S76", "manager-rejected");

  const made = await query<{ client_id: string; assigned_by_id: string }>(
    "SELECT client_id, assigned_by_id FROM tasks WHERE workspace_id = $1",
    [w.admin.workspaceId],
  );
  expect(made).toHaveLength(2);
  expect(made.every((t) => t.client_id === w.north && t.assigned_by_id === w.karan.membershipId)).toBe(true);
  const reasons = (await storedRows(batch)).filter((r) => r.status === "SKIPPED").map((r) => r.reason);
  expect(reasons).toHaveLength(3);
  expect(reasons.every((r) => r!.startsWith("Not assigned to you."))).toBe(true);
});

test("when the workspace changed after the preview and every row is skipped, it says no task was created", async ({
  page,
  request,
}) => {
  const w = await seed();
  const batch = await upload(request, w.karan, csv(HEAD, ...good(4, "Northwind Foods")));
  await confirmPage(page, w.karan, batch);
  await expect(tile(page, "will be created")).toContainText("4");
  await query("DELETE FROM client_managers WHERE client_id = $1", [w.north]);
  await start(page, 4);
  await runJobs(page, batch);
  const none = alert(page, "No tasks were created.");
  await expect(none).toContainText("All 4 rows were skipped. Not assigned to you.", { timeout: 15_000 });
  await expect(tile(page, "created")).toContainText("0");
  await expect(tile(page, "skipped, see report")).toContainText("4");
  await expect(root(page).getByRole("link", { name: "Download error report (CSV)" })).toBeVisible();
  await expect(root(page).getByRole("link", { name: "Import another file" })).toHaveAttribute("href", "/settings/import");
  await expect(root(page).getByRole("link", { name: "View imported tasks" })).toHaveCount(0);
  await shot(page, "S76", "all-skipped");
  expect(await taskCount(w.admin.workspaceId)).toBe(0);
});

// ---- A repeated file warns and never blocks; a re-run makes nothing twice ----

test("the same file again warns, never blocks, and makes only the rows that were not made before", async ({
  page,
  request,
}) => {
  const w = await seed();
  const body = csv(HEAD, ...good(2, "Northwind Foods"), ...good(3, "Lumen Cycles"));
  const name = `client-tasks-${hex()}.csv`;

  // Karan imports it first: only his client's two rows can be made.
  const first = await upload(request, w.karan, body, name);
  await confirmPage(page, w.karan, first);
  await start(page, 2);
  await runJobs(page, first);
  await expect(note(page, "Import finished with 3 rows skipped.")).toBeVisible({ timeout: 15_000 });
  expect(await taskCount(w.admin.workspaceId)).toBe(2);

  // The Admin imports the same file: warned, not blocked; the two made rows are counted apart.
  const second = await upload(request, w.admin, body, name);
  await confirmPage(page, w.admin, second);
  const warning = note(page, "You imported this file before.");
  await expect(warning).toContainText(
    `The same file was imported on ${localFullDay(new Date())} by Karan Mehta and created 2 tasks.`,
  );
  await expect(warning).toContainText("skips the 2 that already exist");
  await expect(tile(page, "rows in the file")).toContainText("5");
  await expect(tile(page, "will be created")).toContainText("3");
  await expect(tile(page, "already imported")).toContainText("2");
  await expect(startButton(page)).toHaveText("Import 3 tasks");
  await shot(page, "S76", "repeat-partial");
  await start(page, 3);
  await runJobs(page, second);
  await expect(note(page, "Import finished. 3 new tasks were created and 2 rows were skipped because they were already imported.")).toBeVisible({
    timeout: 15_000,
  });
  await expect(tile(page, "created")).toContainText("3");
  await expect(tile(page, "skipped, see report")).toContainText("0");
  await expect(tile(page, "already imported")).toContainText("2");
  await shot(page, "S76", "rerun");
  expect(await taskCount(w.admin.workspaceId)).toBe(5);
  const rows = await storedRows(second);
  expect(rows.map((r) => r.status)).toEqual(["ALREADY", "ALREADY", "CREATED", "CREATED", "CREATED"]);
  const earlier = await storedRows(first);
  expect(rows[0].task_id).toBe(earlier[0].task_id);
  expect(rows[1].task_id).toBe(earlier[1].task_id);

  // And a third time there is nothing new: warned, with the button disabled.
  const third = await upload(request, w.admin, body, name);
  await confirmPage(page, w.admin, third);
  await expect(note(page, "You imported this file before.")).toContainText("created 3 tasks");
  await expect(tile(page, "will be created")).toContainText("0");
  await expect(tile(page, "already imported")).toContainText("5");
  await expect(root(page)).toContainText("Nothing new to create.");
  await expect(cont(page)).toHaveText("Nothing to import");
  await expect(cont(page)).toHaveAttribute("aria-disabled", "true");
  await shot(page, "S76", "repeat-file");
  await cont(page).click({ force: true });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await taskCount(w.admin.workspaceId)).toBe(5);
});

// ---- A run that stops: interrupted, or the starter's rights change ----

test("a run that stopped part way says so, and Resume carries on without making anything twice", async ({ page, request }) => {
  const w = await seed();
  const batch = await upload(request, w.admin, csv(HEAD, ...good(450)));
  await confirmPage(page, w.admin, batch);
  await start(page, 450);
  await expect(note(page, "0 of 450 rows processed.")).toBeVisible();
  await runJobs(page, batch, "1:0");
  await expect(note(page, "200 of 450 rows processed.")).toBeVisible({ timeout: 15_000 });
  // The server went away: the next job gave up.
  await query(
    "UPDATE scheduled_jobs SET status = 'FAILED', attempts = 5, last_error = 'The server went away.' WHERE dedupe_key LIKE $1 AND status = 'PENDING'",
    [`import.run:${batch}:%`],
  );
  await page.reload();
  const stopped = alert(page, "The import stopped before it finished.");
  await expect(stopped).toBeVisible();
  await expect(stopped).toContainText("200 tasks were created and 0 rows were skipped before it stopped.");
  await expect(stopped).toContainText("The remaining 250 rows were not processed.");
  await expect(stopped).toContainText("does not create anything twice");
  await expect(stopped.getByRole("link", { name: "Download report so far" })).toHaveAttribute("href", `/api/import/report?batch=${batch}`);
  await shot(page, "S76", "run-error");

  await stopped.getByRole("button", { name: "Resume import" }).click();
  await expect(root(page).getByRole("heading", { name: "Importing..." })).toBeVisible();
  expect((await stored(batch)).run_no).toBe(2);
  await runJobs(page, batch, "2:");
  await expect(note(page, "Import finished. All 450 rows were created as tasks.")).toBeVisible({ timeout: 15_000 });
  expect(await taskCount(w.admin.workspaceId)).toBe(450);
  expect(new Set((await storedRows(batch)).map((r) => r.task_id)).size).toBe(450);
});

test("a run stops by itself when the person who started it is lowered, keeps what it made, and an Admin can resume it", async ({
  page,
  request,
}) => {
  const w = await seed();
  const batch = await upload(request, w.karan, csv(HEAD, ...good(450, "Northwind Foods")));
  await confirmPage(page, w.karan, batch);
  await start(page, 450);
  await runJobs(page, batch, "1:0");
  await expect(note(page, "200 of 450 rows processed.")).toBeVisible({ timeout: 15_000 });
  // Karan is made a Member in the middle of the run.
  await query("UPDATE memberships SET role = 'MEMBER' WHERE id = $1", [w.karan.membershipId]);
  await runJobs(page, batch);
  expect((await stored(batch)).stopped_reason).toBe("role");
  expect(await taskCount(w.admin.workspaceId)).toBe(200);

  // Karan, now a Member, is refused the page.
  await page.reload();
  await expect(page.getByRole("region").filter({ hasText: "You cannot import tasks" })).toBeVisible();

  // An Admin sees why it stopped, and can take it over.
  await openAs(page, w.admin, `${RUN}?batch=${batch}`);
  const stopped = alert(page, "The import stopped because the role of the person who started it changed.");
  await expect(stopped).toBeVisible();
  await expect(stopped).toContainText("Karan Mehta can no longer import tasks, so the run stopped safely.");
  await expect(stopped).toContainText("200 tasks were created");
  await expect(stopped).toContainText("The remaining 250 rows were not processed.");
  await shot(page, "S76", "stopped-role");
  await stopped.getByRole("button", { name: "Resume import" }).click();
  await expect(root(page).getByRole("heading", { name: "Importing..." })).toBeVisible();
  await runJobs(page, batch);
  await expect(note(page, "Import finished. All 450 rows were created as tasks.")).toBeVisible({ timeout: 15_000 });
  expect(await taskCount(w.admin.workspaceId)).toBe(450);
  expect((await stored(batch)).started_by_id).toBe(w.admin.membershipId);
});

test("a person deactivated mid-run stops it, with the reason", async ({ page, request }) => {
  const w = await seed();
  const batch = await upload(request, w.karan, csv(HEAD, ...good(5, "Northwind Foods")));
  await confirmPage(page, w.karan, batch);
  await start(page, 5);
  await expect(note(page, "0 of 5 rows processed.")).toBeVisible();
  await query("UPDATE memberships SET deactivated_at = now() WHERE id = $1", [w.karan.membershipId]);
  await runJobs(page, batch);
  expect(await taskCount(w.admin.workspaceId)).toBe(0);
  await openAs(page, w.admin, `${RUN}?batch=${batch}`);
  const stopped = alert(page, "The import stopped because the person who started it was deactivated.");
  await expect(stopped).toContainText("Karan Mehta can no longer sign in");
  await expect(stopped.getByRole("button", { name: "Resume import" })).toBeVisible();
});

// ---- Starting: twice, in two tabs, once ----

test("two tabs that both press Start make one run", async ({ page, request }) => {
  const w = await seed();
  const batch = await upload(request, w.admin, csv(HEAD, ...good(6)));
  await confirmPage(page, w.admin, batch);
  const other = await page.context().newPage();
  await other.setViewportSize(page.viewportSize()!);
  await other.goto(`${RUN}?batch=${batch}`);
  await expect(startButton(other)).toBeVisible();
  await expect(startButton(page)).toBeVisible();

  await start(page, 6);
  await expect(note(page, "0 of 6 rows processed.")).toBeVisible();
  // The second tab still shows the confirmation; its Start finds the run already going.
  await start(other, 6);
  await expect(note(other, "0 of 6 rows processed.")).toBeVisible();
  expect(await jobCount(batch)).toBe(1);
  expect((await stored(batch)).run_no).toBe(1);
  await runJobs(page, batch);
  await expect(note(page, "Import finished. All 6 rows were created as tasks.")).toBeVisible({ timeout: 15_000 });
  await expect(note(other, "Import finished. All 6 rows were created as tasks.")).toBeVisible({ timeout: 15_000 });
  expect(await taskCount(w.admin.workspaceId)).toBe(6);
  await other.close();
});

test("a second import cannot start while another is running in the workspace, and says why", async ({ page, request }) => {
  const w = await seed();
  const one = await upload(request, w.admin, csv(HEAD, ...good(3)));
  const two = await upload(request, w.admin, csv(HEAD, ...good(4)));
  await confirmPage(page, w.admin, two);
  // The first starts (its job waits) while the second is being confirmed.
  await query("UPDATE import_batches SET status = 'MAPPED', mapping = $2, date_order = 'dmy' WHERE id = $1", [
    one,
    ["title", "client", "project", "owner", "status", "dueDate", "priority", "tags", ""],
  ]);
  await openAs(page, w.admin, `${RUN}?batch=${one}`);
  await start(page, 3);
  await expect(note(page, "0 of 3 rows processed.")).toBeVisible();
  await page.goto(`${RUN}?batch=${two}`);
  await start(page, 4);
  const busy = alert(page, "We could not start the import.");
  await expect(busy).toContainText("Another import for this workspace is still running. Wait for it to finish, then try again.");
  await shot(page, "S76", "start-busy");
  expect((await stored(two)).status).toBe("MAPPED");
  // Once the first has finished, Try again starts the second.
  await runJobs(page, one);
  await busy.getByRole("button", { name: "Try again" }).click();
  await expect(note(page, "0 of 4 rows processed.")).toBeVisible();
  await runJobs(page, two);
  await expect(note(page, "Import finished. All 4 rows were created as tasks.")).toBeVisible({ timeout: 15_000 });
  expect(await taskCount(w.admin.workspaceId)).toBe(7);
});

// ---- Start errors (mockup 16) ----

test("a start that fails keeps everything and offers Try again; a lowered role is told apart", async ({ page, request }) => {
  const w = await seed();
  const batch = await upload(request, w.admin, csv(HEAD, ...good(3)));
  await confirmPage(page, w.admin, batch);
  const mend = await breakServerCalls(page);
  await start(page, 3);
  const failed = alert(page, "We could not start the import.");
  await expect(failed).toContainText("Check your connection and try again. Nothing was created.");
  await expect(root(page).locator(".imp-file")).toContainText("3 rows");
  await shot(page, "S76", "start-error");
  expect((await stored(batch)).status).toBe("MAPPED");
  await mend();
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(note(page, "0 of 3 rows processed.")).toBeVisible();
  expect((await stored(batch)).status).toBe("RUNNING");
  await runJobs(page, batch);

  // A role lowered between the page and the click.
  const other = await upload(request, w.karan, csv(HEAD, ...good(3, "Northwind Foods")));
  await confirmPage(page, w.karan, other);
  // The heading is there while the page still loads; lowered then, it says "You cannot import tasks".
  await expect(startButton(page)).toBeVisible();
  await query("UPDATE memberships SET role = 'MEMBER' WHERE id = $1", [w.karan.membershipId]);
  await start(page, 3, false);
  const rights = alert(page, "Your role changed, so the import was not started.");
  await expect(rights).toContainText("Only Admins and Managers can import. Nothing was created.");
  await shot(page, "S76", "start-rights");
  expect((await stored(other)).status).toBe("MAPPED");
});

// ---- Access, loading and errors ----

test("a Member is refused the page, the report and the run; a Client sees none of it", async ({ page, request }) => {
  const w = await seed();
  const neha = w.neha;
  const batch = await upload(request, w.admin, csv(HEAD, ...good(2), `Bad row,Nowhere Ltd,,,,,,,`));
  await confirmPage(page, w.admin, batch);
  await start(page, 2);
  await runJobs(page, batch);
  await expect(note(page, "Import finished with 1 row skipped.")).toBeVisible({ timeout: 15_000 });

  await openAs(page, neha, `${RUN}?batch=${batch}`);
  const gate = page.getByRole("region").filter({ hasText: "You cannot import tasks" });
  await expect(gate).toContainText("Importing is limited to Admins and Managers.");
  await expect(page.getByRole("link", { name: "Back to My Work" })).toBeVisible();
  await shot(page, "S76", "denied");

  const get = async (who: Member | null, path: string) => {
    const baseURL = test.info().project.use.baseURL!;
    const headers: Record<string, string> = {};
    if (who) {
      const session = await createSession(who.userId, baseURL);
      headers.cookie = `${session.name}=${session.value}`;
    }
    return request.get(path, { headers, maxRedirects: 0 });
  };
  expect((await get(null, `/api/import/report?batch=${batch}`)).status()).toBe(401);
  expect((await get(neha, `/api/import/report?batch=${batch}`)).status()).toBe(403);
  const guest = await addMember(w.admin, "Gita Rao", "GUEST");
  expect((await get(guest, `/api/import/report?batch=${batch}`)).status()).toBe(403);
  const client = await addClientUser(w.admin, "Meera Kapoor", w.north);
  expect((await get(client, `/api/import/report?batch=${batch}`)).status()).toBe(404);
  expect((await get(w.admin, `/api/import/report?batch=${batch}`)).status()).toBe(200);
  expect((await get(w.admin, `/api/import/report?batch=${randomBytes(4).toString("hex")}`)).status()).toBe(404);
  expect((await get(w.admin, "/api/import/report")).status()).toBe(404);

  // Another workspace's Admin finds nothing of it.
  const stranger = await newAdmin();
  expect((await get(stranger, `/api/import/report?batch=${batch}`)).status()).toBe(404);
  await openAs(page, stranger, `${RUN}?batch=${batch}`);
  const none = page.getByRole("region").filter({ hasText: "There is no import to run" });
  await expect(none).toContainText("This import was not found.");
  await expect(none.getByRole("link", { name: "Upload a file" })).toHaveAttribute("href", "/settings/import");
  await shot(page, "S76", "stale");

  // A Client who opens the address is sent to the portal.
  await signIn(page, client);
  await page.goto(`${RUN}?batch=${batch}`);
  await expect(page).not.toHaveURL(/settings\/import/);
  await expect(page.getByRole("main")).not.toContainText("Skipped rows");
});

test("a file that was never mapped has nothing to confirm", async ({ page, request }) => {
  const w = await seed();
  const batch = await upload(request, w.admin, csv(HEAD, ...good(2)), "not-mapped.csv");
  await openAs(page, w.admin, `${RUN}?batch=${batch}`);
  const gate = page.getByRole("region").filter({ hasText: "This file has not been mapped yet" });
  await expect(gate).toContainText("not-mapped.csv needs its columns matched");
  await expect(gate.getByRole("link", { name: "Map columns" })).toHaveAttribute("href", `${MAP}?batch=${batch}`);
  expect((await (await page.request.get(`/api/import/report?batch=${batch}`)).status())).toBe(404);
});

test("the loading screen shows while step 3 loads, and a failed load says nothing was created and offers Try again", async ({
  page,
  request,
}) => {
  const w = await seed();
  const batch = await upload(request, w.admin, csv(HEAD, ...good(2)));
  // The mapping page prefetches step 3 as soon as it opens.
  const prefetch = prefetched(page, RUN);
  await openAs(page, w.admin, `${MAP}?batch=${batch}`);
  await expect(root(page).locator(".imp-bottom .btn-primary")).not.toHaveAttribute("aria-disabled", "true");
  await prefetch;
  const release = await holdNavigation(page, RUN);
  await root(page).locator(".imp-bottom .btn-primary").click();
  const busy = page.locator('main .imp[aria-busy="true"]');
  await expect(busy).toBeVisible();
  await expect(busy.locator(".imp-steps li.cur")).toContainText("Run import");
  await expect(busy.getByRole("status").filter({ hasText: "Loading the import..." })).toBeAttached();
  await expect(busy.getByRole("button")).toHaveCount(0);
  await shot(page, "S76", "loading");
  release();
  await expect(startButton(page)).toBeVisible();

  // A read that fails.
  await page.goto(`${RUN}?batch=${batch}&probe=e2e-force-read-failure`);
  const failed = alert(page, "We could not load this import.");
  await expect(failed).toContainText("Nothing was created.");
  await expect(failed.getByRole("link", { name: "Back to mapping" })).toHaveAttribute("href", `${MAP}?batch=${batch}`);
  await expect(failed.getByRole("button", { name: "Try again" })).toBeVisible();
  await shot(page, "S76", "load-error");
  expect(await taskCount(w.admin.workspaceId)).toBe(0);
  // Try again reads again and works once the fault is gone.
  await page.goto(`${RUN}?batch=${batch}`);
  await expect(startButton(page)).toBeVisible();
});
