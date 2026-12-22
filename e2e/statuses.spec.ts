// S23: customise workspace statuses.
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addTasks,
  dialog,
  newAdmin,
  openAs,
  addMember,
  shot,
  status,
  alert,
} from "./client-work-db";
import { button, heading } from "./helpers";

const names = (page: Page) =>
  page.locator("main li.status .pill").allInnerTexts();
const label = (page: Page, text: string) =>
  dialog(page).getByLabel(text, { exact: true });
const taskFormStatuses = (page: Page) =>
  page.locator("main").getByLabel("Status").locator("option").allInnerTexts();

const DEFAULTS = [
  "Not started",
  "In progress",
  "Under review",
  "Waiting for client",
  "Changes requested",
  "Parked",
  "Completed",
];

// Acceptance criterion 1.
test("an Admin adds, renames and reorders statuses, and dropdowns follow", async ({
  page,
}) => {
  const admin = await newAdmin();
  await openAs(page, admin, "/settings/statuses");
  await expect(heading(page, "Task statuses")).toBeVisible();
  expect(await names(page)).toEqual(DEFAULTS);
  await shot(page, "S23");

  // Added after the last status of its category.
  await button(page, "New status").click();
  await label(page, "Name").fill("Client sign-off");
  await label(page, "Category").selectOption({ label: "Active" });
  await shot(page, "S23", "new");
  await button(page, "Add status").click();
  await expect(status(page)).toContainText("Client sign-off added.");
  await expect(dialog(page)).toHaveCount(0);
  await expect(
    page.locator("main li.status .pill", { hasText: "Client sign-off" }),
  ).toBeVisible();
  const added = await names(page);
  expect(added).toContain("Client sign-off");
  expect(added.indexOf("Client sign-off")).toBeGreaterThan(
    added.indexOf("In progress"),
  );

  await page.getByRole("button", { name: "Rename Completed" }).click();
  await label(page, "Name").fill("Delivered");
  await shot(page, "S23", "rename");
  await button(page, "Save name").click();
  await expect(status(page)).toContainText("Renamed to Delivered.");

  await expect(
    page.locator("main li.status .pill", { hasText: "Delivered" }),
  ).toBeVisible();
  const before = (await names(page)).indexOf("Delivered");
  await page.getByRole("button", { name: "Move Delivered up" }).click();
  await expect
    .poll(async () => (await names(page)).indexOf("Delivered"))
    .toBe(before - 1);
  const reordered = await names(page);
  expect(reordered.indexOf("Delivered")).toBe(reordered.indexOf("Parked") - 1);

  // Dropdowns and the task form show the new names in the new order.
  await page.goto("/tasks/new");
  await expect(heading(page, "New task")).toBeVisible();
  expect(await taskFormStatuses(page)).toEqual(reordered);
});

// Acceptance criterion 2.
test("removing a status in use asks for a replacement and moves its tasks", async ({
  page,
}) => {
  const admin = await newAdmin();
  const keys = await addTasks(admin, [
    { title: "First chase", owner: admin, status: "In progress" },
    { title: "Second chase", owner: admin, status: "In progress" },
  ]);
  await openAs(page, admin, "/settings/statuses");

  // Once the post-approval setting has loaded (S118), a free one can go...
  await expect(
    page.getByRole("button", { name: "Remove In progress" }),
  ).not.toHaveAttribute("aria-disabled", "true");
  // ...but the only status of its category cannot.
  await expect(
    page.getByRole("button", { name: "Remove Parked" }),
  ).toHaveAttribute("aria-disabled", "true");
  // So are the statuses tasks are sent to for review, move to when changes
  // are requested and move to while the client decides, whatever they are
  // called (S35).
  await expect(
    page.getByRole("button", { name: "Remove Under review" }),
  ).toHaveAttribute("aria-disabled", "true");
  await expect(
    page.getByRole("button", { name: "Remove Changes requested" }),
  ).toHaveAttribute("aria-disabled", "true");
  await expect(
    page.getByRole("button", { name: "Remove Waiting for client" }),
  ).toHaveAttribute("aria-disabled", "true");

  await page.getByRole("button", { name: "Remove In progress" }).click();
  await expect(dialog(page)).toContainText("2 tasks");
  await shot(page, "S23", "remove");
  await button(page, "Move 2 tasks and remove").click();
  await expect(dialog(page).getByRole("alert")).toHaveText(
    "Choose a status for those tasks.",
  );
  expect(
    await query(
      "SELECT 1 FROM task_statuses WHERE workspace_id = $1 AND name = 'In progress'",
      [admin.workspaceId],
    ),
  ).toHaveLength(1);

  // Another category: counts change, so it is said.
  await label(page, "Move those tasks to").selectOption({ label: "Completed" });
  await expect(dialog(page)).toContainText(
    "These 2 tasks will count as completed.",
  );
  await label(page, "Move those tasks to").selectOption({
    label: "Parked",
  });
  await button(page, "Move 2 tasks and remove").click();
  await expect(status(page)).toContainText(
    "In progress removed. 2 tasks moved to Parked.",
  );
  await expect(
    page.locator("main li.status .pill", { hasText: "In progress" }),
  ).toHaveCount(0);

  const moved = await query<{ status: string }>(
    `SELECT s.name::text AS status FROM tasks t
     JOIN task_statuses s ON s.id = t.status_id
     WHERE t.workspace_id = $1 AND t.number = ANY($2)`,
    [admin.workspaceId, keys.map((key) => Number(key.slice(2)))],
  );
  expect(moved.map((row) => row.status)).toEqual(["Parked", "Parked"]);

  // Not in use: nothing to choose.
  await button(page, "New status").click();
  await label(page, "Name").fill("Spare");
  await button(page, "Add status").click();
  await expect(status(page)).toContainText("Spare added.");
  await page.getByRole("button", { name: "Remove Spare" }).click();
  await expect(dialog(page)).toContainText("No tasks use it.");
  await button(page, "Remove").click();
  await expect(status(page)).toContainText("Spare removed.");
});

// Acceptance criterion 3.
test("a renamed Completed status still behaves as completed", async ({
  page,
}) => {
  const admin = await newAdmin();
  await addTasks(admin, [
    { title: "Shipped banner", owner: admin, status: "Completed" },
  ]);
  await openAs(page, admin, "/settings/statuses");
  await page.getByRole("button", { name: "Rename Completed" }).click();
  await label(page, "Name").fill("Delivered");
  await button(page, "Save name").click();
  await expect(status(page)).toContainText("Renamed to Delivered.");

  const [renamed] = await query<{ category: string }>(
    "SELECT category::text FROM task_statuses WHERE workspace_id = $1 AND name = 'Delivered'",
    [admin.workspaceId],
  );
  expect(renamed.category).toBe("DONE");

  await page.goto("/tasks");
  await expect(heading(page, "Tasks")).toBeVisible();
  await expect(
    page.locator("main .pill.done", { hasText: "Delivered" }),
  ).toBeVisible();
  await shot(page, "S23", "renamed-in-list");
});

// Acceptance criterion 4.
test("a non-Admin cannot edit statuses", async ({ page }) => {
  const admin = await newAdmin();
  const arjun = await addMember(admin, "Arjun Mehta", "MANAGER");
  await openAs(page, arjun, "/settings/statuses");
  await expect(
    heading(page, "You do not have access to this page"),
  ).toBeVisible();
  await expect(page.locator("main li.status")).toHaveCount(0);
  await expect(alert(page)).toHaveCount(0);
  await shot(page, "S23", "denied");
  // Nothing was written for them.
  expect(
    await query(
      "SELECT 1 FROM task_statuses WHERE workspace_id = $1 AND name = $2",
      [admin.workspaceId, "Delivered"],
    ),
  ).toHaveLength(0);
});
