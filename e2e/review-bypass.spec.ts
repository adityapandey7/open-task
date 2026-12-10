// S112: a task under review is completed only by someone who could decide it.
import { expect, test, type Page } from "@playwright/test";
import { addDays, localToday } from "../src/lib/work-day.ts";
import { query } from "./auth-db";
import { addMember, addTasks, openAs, shot, studio } from "./client-work-db";
import { captureCall } from "./helpers";

const iso = (offset: number) =>
  addDays(localToday(new Date()), offset).toISOString().slice(0, 10);

const statusButton = (page: Page, key: string) =>
  page
    .locator("main")
    .getByRole("button", { name: new RegExp(`^${key}\\. Status: `) });
const menuItem = (page: Page, name: RegExp) =>
  page.getByRole("menuitemradio", { name });
const panel = (page: Page) =>
  page
    .locator("main section.panel")
    .filter({ has: page.getByRole("heading", { name: "Status", exact: true }) });
const numberOf = (key: string) => Number(key.slice(2));

async function agency() {
  const all = await studio();
  const { admin, greenleaf, arjun } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const [theirs, other, managers, plain] = await addTasks(admin, [
    {
      title: "Hamper packaging proof",
      owner: neha,
      clientId: greenleaf,
      status: "Under review",
      due: iso(1),
    },
    {
      title: "Hamper flyer proof",
      owner: neha,
      clientId: greenleaf,
      status: "Under review",
      due: iso(2),
    },
    {
      title: "Arjun's own proof",
      owner: arjun,
      clientId: greenleaf,
      status: "Under review",
      due: iso(1),
    },
    {
      title: "Week 50 social posts",
      owner: neha,
      clientId: greenleaf,
      status: "In progress",
      due: iso(2),
    },
  ]);
  return { ...all, neha, theirs, other, managers, plain };
}

const stored = (workspaceId: string, key: string) =>
  query<{ status: string }>(
    `SELECT s.name::text AS status FROM tasks t
     JOIN task_statuses s ON s.id = t.status_id
     WHERE t.workspace_id = $1 AND t.number = $2`,
    [workspaceId, numberOf(key)],
  ).then(([row]) => row.status);

// Acceptance criterion 1.
test("an owner cannot complete their task under review from the menu", async ({
  page,
}) => {
  const { admin, neha, theirs } = await agency();
  await openAs(page, neha, `/tasks/${theirs}`);
  await statusButton(page, theirs).click();
  const completed = menuItem(page, /^Completed/);
  await expect(completed).toHaveAttribute("aria-disabled", "true");
  await expect(completed).toContainText("Waiting for a reviewer.");
  await expect(menuItem(page, /^In progress/)).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await shot(page, "S112", "waiting");
  await completed.click({ force: true });
  await expect(completed).toBeVisible();
  expect(await stored(admin.workspaceId, theirs)).toBe("Under review");

  // My Work offers the same.
  await openAs(page, neha, "/home");
  await statusButton(page, theirs).click();
  await expect(menuItem(page, /^Completed/)).toContainText(
    "Waiting for a reviewer.",
  );
});

test("a Manager who owns the task under review cannot complete it either", async ({
  page,
}) => {
  const { admin, arjun, managers } = await agency();
  await openAs(page, arjun, `/tasks/${managers}`);
  await statusButton(page, managers).click();
  await expect(menuItem(page, /^Completed/)).toContainText(
    "Waiting for a reviewer.",
  );
  expect(await stored(admin.workspaceId, managers)).toBe("Under review");
});

// Acceptance criterion 2.
test("the owner can still move it back to In progress", async ({ page }) => {
  const { admin, neha, other } = await agency();
  await openAs(page, neha, `/tasks/${other}`);
  await statusButton(page, other).click();
  await menuItem(page, /^In progress/).click();
  await expect(statusButton(page, other)).toHaveAccessibleName(
    `${other}. Status: In progress. Change status`,
  );
  await expect(panel(page)).toContainText(`${other} is now In progress.`);
  expect(await stored(admin.workspaceId, other)).toBe("In progress");
});

// Acceptance criterion 3.
test("an Admin, or the client's Manager who does not own it, can complete it", async ({
  page,
}) => {
  const { admin, arjun, theirs, other } = await agency();
  await openAs(page, admin, `/tasks/${theirs}`);
  await statusButton(page, theirs).click();
  const completed = menuItem(page, /^Completed/);
  await expect(completed).not.toHaveAttribute("aria-disabled", "true");
  await completed.click();
  await expect(statusButton(page, theirs)).toHaveAccessibleName(
    `${theirs}. Status: Completed. Change status`,
  );
  expect(await stored(admin.workspaceId, theirs)).toBe("Completed");

  await openAs(page, arjun, `/tasks/${other}`);
  await statusButton(page, other).click();
  await expect(menuItem(page, /^Completed/)).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await menuItem(page, /^Completed/).click();
  await expect(statusButton(page, other)).toHaveAccessibleName(
    `${other}. Status: Completed. Change status`,
  );
  expect(await stored(admin.workspaceId, other)).toBe("Completed");
});

// Acceptance criterion 4.
test("a forged request to complete a task under review is refused", async ({
  page,
}) => {
  const { admin, neha, plain, theirs } = await agency();
  await openAs(page, neha, `/tasks/${plain}`);
  await statusButton(page, plain).click();
  const send = await captureCall(page, menuItem(page, /^Parked/));
  const [{ id: completedId }] = await query<{ id: string }>(
    `SELECT id FROM task_statuses WHERE workspace_id = $1 AND name = 'Completed'`,
    [admin.workspaceId],
  );
  const response = await send(page.request, [
    neha.membershipId,
    theirs,
    completedId,
    0,
  ]);
  expect(await response.text()).toContain("review-pending");
  expect(await stored(admin.workspaceId, theirs)).toBe("Under review");
});
