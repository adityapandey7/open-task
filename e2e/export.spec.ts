// E09 S78: export a view to CSV or Excel. One test per acceptance criterion plus
// every state of the mockup, each captured to
// e2e/__screenshots__/S78-<project>-<state>.png (the states with a menu or a
// toast at viewport size). Downloads are caught through the download event and
// read back: the CSV is parsed, the workbook is read as a sheet and unzipped to
// show it holds no formula.
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Download, type Page } from "@playwright/test";
import { readSheet } from "read-excel-file/node";
import { parseCsv } from "../src/lib/tabular";
import { unzipText } from "../tests/support/unzip";
import { query } from "./auth-db";
import {
  addClient,
  addMember,
  addProject,
  addSavedView,
  addTasks,
  newAdmin,
  openAs,
  shot,
  signIn,
  statusIds,
  type Member,
} from "./client-work-db";
import { expectNoSidewaysScroll } from "./helpers";

const hex = () => randomBytes(8).toString("hex");
const HEADER = ["Key", "Title", "Client", "Project", "Status", "Owner", "Priority", "Start", "Due", "Approval", "Tags", "Visibility"];

const control = (page: Page) => page.locator("main .exp-wrap");
const exportButton = (page: Page) => control(page).getByRole("button", { name: "Export", exact: true });
const preparing = (page: Page) => control(page).getByRole("button", { name: "Preparing export..." });
const notices = (page: Page) => page.locator("main #export-notices");
const toast = (page: Page) => page.locator(".imp-toast");

/** A viewport-sized capture, for what floats over the page (the menu, the toast). */
async function viewportShot(page: Page, state: string) {
  await expectNoSidewaysScroll(page);
  await page.screenshot({
    path: `e2e/__screenshots__/S78-${test.info().project.name}-${state}.png`,
  });
}

async function seed() {
  const admin = await newAdmin();
  const karan = await addMember(admin, "Karan Mehta", "MANAGER");
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const north = await addClient(admin, `Northwind ${hex()}`, [karan]);
  const lumen = await addClient(admin, `Lumen ${hex()}`);
  const web = await addProject(admin, north, "Website build");
  const id = hex();
  const [t1, t2, t3, t4, t5] = await addTasks(admin, [
    { title: `Spring landing page ${id}`, owner: neha, clientId: north, projectId: web, priority: "HIGH", start: "2026-12-14", due: "2026-12-21", tags: ["web"], approval: "APPROVED", visibility: "SHARED" },
    { title: `=SUM(1+1) pricing copy ${id}`, owner: admin, clientId: north, priority: "HIGH", due: "2026-12-23", tags: ["copy"] },
    { title: `Low one ${id}`, owner: admin, clientId: north, priority: "LOW", due: "2026-12-22" },
    { title: `Lumen high ${id}`, owner: admin, clientId: lumen, priority: "HIGH", due: "2026-12-20" },
    { title: `Undated high ${id}`, owner: admin, clientId: north, priority: "HIGH" },
  ]);
  return { admin, karan, neha, north, lumen, id, keys: { t1, t2, t3, t4, t5 } };
}

async function csvFrom(download: Download) {
  const text = await readFile((await download.path())!, "utf8");
  return { text, rows: parseCsv(text.replace(/^\uFEFF/, "")) };
}

async function choose(page: Page, label: "CSV" | "Excel"): Promise<Download> {
  await exportButton(page).click();
  const item = page.getByRole("menuitem", { name: new RegExp(`^${label}`) });
  await expect(item).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), item.click()]);
  return download;
}

test.describe("export a view", () => {
  test("AC1: a filtered view exports exactly the permitted tasks, to CSV and to Excel", async ({ page }) => {
    const s = await seed();
    await openAs(page, s.admin, "/tasks?priority=high");
    const csvDownload = await choose(page, "CSV");
    expect(csvDownload.suggestedFilename()).toMatch(/^tasks-\d{4}-\d{2}-\d{2}\.csv$/);
    const { text, rows } = await csvFrom(csvDownload);
    expect(text.startsWith("\uFEFFKey,Title,")).toBe(true);
    expect(rows[0]).toEqual(HEADER);
    // Soonest first, undated last: the list's order.
    expect(rows.slice(1).map((r) => r[0])).toEqual([s.keys.t4, s.keys.t1, s.keys.t2, s.keys.t5]);
    const first = rows.find((r) => r[0] === s.keys.t1)!;
    expect(first.slice(1)).toEqual([
      `Spring landing page ${s.id}`,
      expect.stringContaining("Northwind"),
      "Website build",
      "Not started",
      "Neha Iyer",
      "High",
      "2026-12-14",
      "2026-12-21",
      "Approved",
      "web",
      "Shared",
    ]);
    expect(rows.some((r) => r[1].includes(`Low one ${s.id}`))).toBe(false);

    // Excel: the same tasks, one sheet.
    await expect(toast(page)).toBeVisible();
    const xlsx = await choose(page, "Excel");
    expect(xlsx.suggestedFilename()).toMatch(/\.xlsx$/);
    const sheet = await readSheet(await readFile((await xlsx.path())!), 1, { worker: false });
    expect(sheet[0]).toEqual(HEADER);
    expect(sheet.slice(1).map((r) => r[0])).toEqual([s.keys.t4, s.keys.t1, s.keys.t2, s.keys.t5]);
    expect(unzipText(await readFile((await xlsx.path())!))["xl/workbook.xml"]).toContain('name="Tasks"');
  });

  test("AC1: a Manager's file holds only assigned clients, and a saved view exports its own filters", async ({ page }) => {
    const s = await seed();
    await openAs(page, s.karan, "/tasks?priority=high");
    const { rows } = await csvFrom(await choose(page, "CSV"));
    expect(rows.slice(1).map((r) => r[0])).toEqual([s.keys.t1, s.keys.t2, s.keys.t5]);
    expect(rows.map((r) => r[1]).join("|")).not.toContain("Lumen high");

    const view = await addSavedView(s.admin, "TASKS", `High ${hex()}`, `priority=high&client=${s.lumen}`);
    await openAs(page, s.admin, `/tasks?savedView=${view}`);
    const saved = await csvFrom(await choose(page, "CSV"));
    expect(saved.rows.slice(1).map((r) => r[0])).toEqual([s.keys.t4]);
  });

  test("AC2: text starting with a formula character is stored as text, in both files", async ({ page }) => {
    const s = await seed();
    await openAs(page, s.admin, "/tasks?priority=high");
    const { rows } = await csvFrom(await choose(page, "CSV"));
    const formula = rows.find((r) => r[0] === s.keys.t2)!;
    expect(formula[1]).toBe(`'=SUM(1+1) pricing copy ${s.id}`);
    for (const row of rows) for (const cell of row) expect(cell).not.toMatch(/^[=+\-@\t\r]/);

    const xlsx = await choose(page, "Excel");
    const bytes = await readFile((await xlsx.path())!);
    const parts = unzipText(bytes);
    for (const [name, xml] of Object.entries(parts)) expect(xml, name).not.toMatch(/<f[ >/]/);
    const sheet = await readSheet(bytes, 1, { worker: false });
    expect(sheet.find((r) => r[0] === s.keys.t2)![1]).toBe(`'=SUM(1+1) pricing copy ${s.id}`);
  });

  test("menu open: CSV and Excel with how many tasks it exports; Escape closes it", async ({ page }) => {
    const s = await seed();
    await openAs(page, s.admin, "/tasks?priority=high");
    await exportButton(page).click();
    const menu = page.getByRole("menu", { name: "Export this view" });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem")).toHaveText([/^CSV\.csv, opens in any spreadsheet or tool$/, /^Excel\.xlsx workbook, one sheet$/, /^PDF\.pdf, a readable copy to share$/]);
    await expect(menu).toContainText("Exports the 4 tasks in this view with the filters shown. Custom fields are not included.");
    await expect(exportButton(page)).toHaveAttribute("aria-expanded", "true");
    await viewportShot(page, "menu-open");
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(exportButton(page)).toBeFocused();
  });

  test("preparing: the button is busy and disabled, one request, then the file and the toast", async ({ page }) => {
    const s = await seed();
    await openAs(page, s.admin, "/tasks?priority=high");
    let requests = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/export?*", async (route) => {
      requests++;
      await gate;
      await route.continue();
    });
    await exportButton(page).click();
    const item = page.getByRole("menuitem", { name: /^CSV/ });
    const downloaded = page.waitForEvent("download");
    await item.click();
    await expect(preparing(page)).toHaveAttribute("aria-disabled", "true");
    await expect(preparing(page)).toHaveAttribute("aria-busy", "true");
    const note = notices(page).getByRole("status").filter({ hasText: "Preparing your CSV file..." });
    await expect(note).toContainText("Collecting 4 tasks from this view. This usually takes a few seconds.");
    await preparing(page).click({ force: true });
    await shot(page, "S78", "preparing");
    release();
    const download = await downloaded;
    expect(requests).toBe(1);
    // Ready: the toast names the file and the count, and offers it again.
    await expect(toast(page)).toHaveText(`${download.suggestedFilename()} downloaded (4 tasks). Download again`);
    await expect(preparing(page)).toBeHidden();
    await viewportShot(page, "ready");
    const [again] = await Promise.all([page.waitForEvent("download"), toast(page).getByRole("link", { name: "Download again" }).click()]);
    expect(again.suggestedFilename()).toBe(download.suggestedFilename());
  });

  test("too many rows: asks first, cancels, and a capped file ends with the notice", async ({ page }) => {
    const s = await seed();
    const statuses = await statusIds(s.admin);
    const clientId = await addClient(s.admin, `Bulk ${hex()}`);
    await query(
      `INSERT INTO tasks (id, workspace_id, number, title, owner_id, assigned_by_id, status_id, client_id, due_date, updated_at)
       SELECT gen_random_uuid(), $1, n, 'Bulk ' || n, $2, $2, $3, $4, DATE '2027-01-01' + (n % 60), now()
         FROM generate_series(1000, 6000) AS n`,
      [s.admin.workspaceId, s.admin.membershipId, statuses.get("Not started"), clientId],
    );
    await query("UPDATE workspaces SET last_task_number = 6000 WHERE id = $1", [s.admin.workspaceId]);
    await openAs(page, s.admin, `/tasks?client=${clientId}`);
    await exportButton(page).click();
    await expect(page.getByRole("menu")).toContainText("Exports the first 5,000 of 5,001 tasks");
    let requests = 0;
    await page.route("**/api/export?*", async (route) => {
      requests++;
      await route.continue();
    });
    await page.getByRole("menuitem", { name: /^CSV/ }).click();
    const warning = notices(page).getByRole("alert").filter({ hasText: "This view has 5,001 tasks. Exports include the first 5,000." });
    await expect(warning).toBeVisible();
    await expect(warning).toContainText("They are in the same order as the list.");
    expect(requests).toBe(0);
    await shot(page, "S78", "too-many-rows");
    await warning.getByRole("button", { name: "Cancel" }).click();
    await expect(warning).toBeHidden();
    expect(requests).toBe(0);

    await exportButton(page).click();
    await page.getByRole("menuitem", { name: /^CSV/ }).click();
    const [download] = await Promise.all([page.waitForEvent("download"), warning.getByRole("button", { name: "Export first 5,000" }).click()]);
    const { rows } = await csvFrom(download);
    expect(rows).toHaveLength(1 + 5000 + 1);
    expect(rows[rows.length - 1]).toEqual(["Only the first 5,000 of 5,001 tasks are in this file. Add filters to export the rest in parts."]);
    await expect(toast(page)).toContainText("(5,000 tasks)");
  });

  test("empty view: Export is disabled but focusable, with the reason", async ({ page }) => {
    const s = await seed();
    await openAs(page, s.admin, "/tasks?priority=urgent");
    const button = exportButton(page);
    await expect(button).toHaveAttribute("aria-disabled", "true");
    await expect(button).toHaveAccessibleDescription("Export is unavailable: no tasks match these filters.");
    let requests = 0;
    await page.route("**/api/export?*", async (route) => {
      requests++;
      await route.continue();
    });
    await button.focus();
    await expect(button).toBeFocused();
    // Playwright treats aria-disabled as not actionable, so force the press.
    await button.click({ force: true });
    await expect(page.getByRole("menu")).toHaveCount(0);
    expect(requests).toBe(0);
    await expect(page.getByRole("heading", { name: "No tasks match these filters" })).toBeVisible();
    await shot(page, "S78", "empty-view");
  });

  test("error: nothing downloads, the filters stay, Try again repeats the request, Dismiss clears", async ({ page }) => {
    const s = await seed();
    await openAs(page, s.admin, "/tasks?priority=high");
    let failing = true;
    await page.route("**/api/export?*", async (route) => {
      if (failing) await route.fulfill({ status: 500, body: "boom" });
      else await route.continue();
    });
    let downloads = 0;
    page.on("download", () => downloads++);
    await exportButton(page).click();
    await page.getByRole("menuitem", { name: /^Excel/ }).click();
    const alert = notices(page).getByRole("alert").filter({ hasText: "The export did not finish." });
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("Nothing was downloaded. Your filters are unchanged. Check your connection and try again.");
    expect(downloads).toBe(0);
    expect(new URL(page.url()).search).toBe("?priority=high");
    await shot(page, "S78", "error");
    failing = false;
    const [download] = await Promise.all([page.waitForEvent("download"), alert.getByRole("button", { name: "Try again" }).click()]);
    expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
    await expect(alert).toBeHidden();

    failing = true;
    await exportButton(page).click();
    await page.getByRole("menuitem", { name: /^CSV/ }).click();
    await expect(alert).toBeVisible();
    await alert.getByRole("button", { name: "Dismiss" }).click();
    await expect(alert).toBeHidden();
    await expect(exportButton(page)).toBeFocused();
  });

  test("denied: a Member has no Export control and the address says 403; a client user gets 404; signed out 401", async ({ page, request }) => {
    const s = await seed();
    await openAs(page, s.neha, "/tasks");
    await expect(page.getByRole("heading", { level: 1, name: "Tasks" })).toBeVisible();
    await expect(control(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Export/ })).toHaveCount(0);
    await shot(page, "S78", "denied");

    const response = await page.goto("/api/export?format=csv");
    expect(response!.status()).toBe(403);
    await expect(page.getByRole("heading", { name: "You do not have access to exports" })).toBeVisible();
    await expect(page.getByText("Only Admins and Managers can export a view.")).toBeVisible();
    await shot(page, "S78", "denied-address");
    await page.getByRole("link", { name: "Back to Tasks" }).click();
    await expect(page).toHaveURL(/\/tasks$/);

    // Without a page, the same refusal in plain text.
    const plain = await page.request.get("/api/export?format=csv", { headers: { accept: "*/*" } });
    expect(plain.status()).toBe(403);
    expect(await plain.text()).toBe("Only Admins and Managers can export a view.");

    const company = await addMember(s.admin, "Asha Rao", "CLIENT", s.north);
    await signIn(page, company);
    expect((await page.request.get("/api/export?format=csv")).status()).toBe(404);
    expect((await request.get("/api/export?format=csv")).status()).toBe(401);
  });

  test("the route refuses an unknown format and a cross-site request", async ({ page }) => {
    const s = await seed();
    await openAs(page, s.admin, "/tasks");
    expect((await page.request.get("/api/export?format=docx")).status()).toBe(400);
    expect((await page.request.get("/api/export")).status()).toBe(400);
    expect((await page.request.get("/api/export?format=csv", { headers: { "sec-fetch-site": "cross-site" } })).status()).toBe(403);
    // Another workspace's admin gets their own (empty) view, never this one's.
    const other = await newAdmin();
    await signIn(page, other as Member);
    const mine = await page.request.get("/api/export?format=csv");
    expect(mine.status()).toBe(200);
    const rows = parseCsv((await mine.text()).replace(/^\uFEFF/, ""));
    expect(rows).toEqual([HEADER]);
  });
});
