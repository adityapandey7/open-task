// E09 S79: export a view to PDF. One test per acceptance criterion, plus the
// menu item. Downloads are read back as bytes: a PDF header, and its page count
// from the page objects (the text itself is compressed, so rows are counted by
// the server's own X-Export-Rows header and by the unit test of the layout).
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import {
  addClient,
  addTasks,
  newAdmin,
  openAs,
  shot,
} from "./client-work-db";

const hex = () => randomBytes(8).toString("hex");
const exportButton = (page: Page) =>
  page.locator("main .exp-wrap").getByRole("button", { name: "Export", exact: true });

const pagesOf = (bytes: Buffer) =>
  bytes.toString("latin1").match(/\/Type \/Page\b(?!s)/g)?.length ?? 0;

async function choosePdf(page: Page) {
  await exportButton(page).click();
  const item = page.getByRole("menuitem", { name: /^PDF/ });
  await expect(item).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), item.click()]);
  return download;
}

test.describe("export a view to PDF", () => {
  test("AC1: a filtered view exports as a PDF of the same tasks", async ({ page }) => {
    const admin = await newAdmin();
    const client = await addClient(admin, `Northwind ${hex()}`);
    const id = hex();
    await addTasks(admin, [
      { title: `High one ${id}`, owner: admin, clientId: client, priority: "HIGH", due: "2026-12-21" },
      { title: `=SUM(1+1) high two ${id}`, owner: admin, clientId: client, priority: "HIGH", due: "2026-12-23" },
      { title: `Low one ${id}`, owner: admin, clientId: client, priority: "LOW", due: "2026-12-22" },
    ]);
    await openAs(page, admin, "/tasks?priority=high");
    const download = await choosePdf(page);
    expect(download.suggestedFilename()).toMatch(/^tasks-\d{4}-\d{2}-\d{2}\.pdf$/);
    const bytes = await readFile((await download.path())!);
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pagesOf(bytes)).toBe(1);
    // The same view as CSV holds the same number of tasks.
    const query = "?priority=high";
    const pdf = await page.request.get(`/api/export${query}&format=pdf`);
    const csv = await page.request.get(`/api/export${query}&format=csv`);
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()["content-type"]).toBe("application/pdf");
    expect(pdf.headers()["x-export-rows"]).toBe(csv.headers()["x-export-rows"]);
    expect(pdf.headers()["x-export-rows"]).toBe("2");
    await shot(page, "S79", "ready");
  });

  test("AC2: a long list breaks into pages and keeps every row", async ({ page }) => {
    const admin = await newAdmin();
    const client = await addClient(admin, `Long ${hex()}`);
    const id = hex();
    await addTasks(
      admin,
      Array.from({ length: 160 }, (_, i) => ({
        title: `Row ${i + 1} ${id}`,
        owner: admin,
        clientId: client,
        priority: "MEDIUM" as const,
        due: "2026-12-21",
      })),
    );
    await openAs(page, admin, `/tasks?client=${client}`);
    const download = await choosePdf(page);
    const bytes = await readFile((await download.path())!);
    expect(pagesOf(bytes)).toBeGreaterThan(2);
    const response = await page.request.get(`/api/export?client=${client}&format=pdf`);
    expect(response.headers()["x-export-rows"]).toBe("160");
  });
});
