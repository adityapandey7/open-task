// S24: create one task for all clients at once.
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import { dialog, openAs, shot, studio } from "./client-work-db";
import { button, heading } from "./helpers";

const banner = (page: Page) => page.locator("main .alert-info");
const field = (page: Page, label: string) =>
  page.locator("main").getByLabel(label);

/** Chooses "All clients" and the first owner whose name contains `who`. */
async function chooseAll(page: Page, name: string, who: string) {
  await field(page, "Title").fill(name);
  await field(page, "Client").selectOption({
    label: "All clients (one task each)",
  });
  const labels = await field(page, "Owner").locator("option").allInnerTexts();
  const owner = labels.find((text) => text.includes(who));
  expect(owner, `an owner called ${who}`).toBeDefined();
  await field(page, "Owner").selectOption({ label: owner! });
}

const copiesOf = (workspaceId: string, title: string) =>
  query<{ number: number; client: string; title: string }>(
    `SELECT t.number, c.name::text AS client, t.title
     FROM tasks t JOIN client_companies c ON c.id = t.client_id
     WHERE t.workspace_id = $1 AND t.title = $2 ORDER BY c.name`,
    [workspaceId, title],
  );

// Acceptance criterion 1.
test("an Admin creates one task per client after a count confirmation", async ({
  page,
}) => {
  const { admin } = await studio();
  await openAs(page, admin, "/tasks/new");
  await chooseAll(page, "Renew GST filing pack", "Priya");
  await expect(page.locator("main").getByLabel("Project")).toBeDisabled();
  await shot(page, "S24");

  await button(page, "Create 4 tasks...").click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page)).toContainText("Create 4 tasks?");
  await expect(dialog(page).locator("ul.names li")).toHaveText([
    "Acme Retail",
    "GreenLeaf Foods",
    "Northstar Clinics",
    "Tidal Fitness",
  ]);
  await shot(page, "S24", "confirm");
  // Nothing exists until it is confirmed.
  expect(
    await copiesOf(admin.workspaceId, "Renew GST filing pack"),
  ).toHaveLength(0);

  await button(page, "Create 4 tasks").click();
  await expect(banner(page)).toContainText("4 tasks created.");
  await shot(page, "S24", "created");

  const copies = await copiesOf(admin.workspaceId, "Renew GST filing pack");
  expect(copies.map((copy) => copy.client)).toEqual([
    "Acme Retail",
    "GreenLeaf Foods",
    "Northstar Clinics",
    "Tidal Fitness",
  ]);
  expect(new Set(copies.map((copy) => copy.number)).size).toBe(4);
});

// Acceptance criterion 2.
test("a Manager gets tasks only for assigned clients", async ({ page }) => {
  const { admin, arjun } = await studio();
  await openAs(page, arjun, "/tasks/new");
  await chooseAll(page, "Monthly report", "Arjun");

  await button(page, "Create 2 tasks...").click();
  await expect(dialog(page)).toContainText("Create 2 tasks?");
  await expect(dialog(page).locator("ul.names li")).toHaveText([
    "Acme Retail",
    "GreenLeaf Foods",
  ]);
  await button(page, "Create 2 tasks").click();
  await expect(banner(page)).toContainText("2 tasks created.");

  const copies = await copiesOf(admin.workspaceId, "Monthly report");
  expect(copies.map((copy) => copy.client)).toEqual([
    "Acme Retail",
    "GreenLeaf Foods",
  ]);
});

// Acceptance criterion 3.
test("editing one copy leaves the others unchanged", async ({ page }) => {
  const { admin } = await studio();
  await openAs(page, admin, "/tasks/new");
  await chooseAll(page, "Quarterly review", "Priya");
  await button(page, "Create 4 tasks...").click();
  await button(page, "Create 4 tasks").click();
  await expect(banner(page)).toContainText("4 tasks created.");

  const [first] = await copiesOf(admin.workspaceId, "Quarterly review");
  await page.goto(`/tasks/T-${first.number}/edit`);
  await expect(heading(page, "Edit task")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await field(page, "Title").fill("Quarterly review (Acme only)");
  await button(page, "Save changes").click();
  await expect(banner(page)).toContainText("Changes saved.");

  const edited = await copiesOf(
    admin.workspaceId,
    "Quarterly review (Acme only)",
  );
  expect(edited.map((copy) => copy.number)).toEqual([first.number]);
  const others = await copiesOf(admin.workspaceId, "Quarterly review");
  expect(others).toHaveLength(3);
  expect(others.map((copy) => copy.client)).not.toContain(first.client);
});
