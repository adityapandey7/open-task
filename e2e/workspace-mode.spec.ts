// E08 S67: Simple and Advanced mode. One test per acceptance criterion plus the
// mockup's states (each captured to e2e/__screenshots__/S67-*). Workspaces are
// seeded through the database; the mode is read back from the database too, so
// "saved" and "not saved" are what the row says, not what the screen shows.
import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addClient,
  addClientUser,
  addMember,
  addTasks,
  holdNavigation,
  newAdmin,
  openAs,
  prefetched,
  shot,
  studio,
} from "./client-work-db";
import { breakServerCalls, holdServerCalls, isNarrow } from "./helpers";

const hex = () => randomBytes(8).toString("hex");

const modeSwitch = (page: Page) =>
  page.getByRole("switch", { name: "Advanced mode" });
const confirmOn = (page: Page) =>
  page.getByRole("dialog", { name: "Turn on Advanced mode?" });
const confirmOff = (page: Page) =>
  page.getByRole("dialog", { name: "Switch back to Simple mode?" });
const toast = (page: Page) => page.locator("main .wm-live .wm-toast");
const comparison = (page: Page) => page.locator("main .wm-cmp");

async function advancedIn(workspaceId: string) {
  const [row] = await query<{ advanced_mode: boolean }>(
    "SELECT advanced_mode FROM workspaces WHERE id = $1",
    [workspaceId],
  );
  return row.advanced_mode;
}

async function setAdvanced(workspaceId: string, value: boolean) {
  await query("UPDATE workspaces SET advanced_mode = $2 WHERE id = $1", [
    workspaceId,
    value,
  ]);
}

/** Opens the main menu on a phone, where the navigation lives. */
async function navigation(page: Page) {
  if (isNarrow(page)) {
    await page.getByRole("button", { name: "Open menu" }).click();
    return page.getByRole("dialog", { name: "Menu" });
  }
  return page.getByRole("navigation", { name: "Main" });
}

// ---- Criterion 1: a new workspace is Simple ----

test("a new workspace is in Simple mode: the Settings row says so and no custom field control shows", async ({
  page,
}) => {
  const admin = await newAdmin();
  const [key] = await addTasks(admin, [{ title: `Plan ${hex()}`, owner: admin }]);
  expect(await advancedIn(admin.workspaceId)).toBe(false);

  await openAs(page, admin, `/tasks/${key}`);
  await expect(page.locator("main")).not.toContainText("Custom fields");
  await shot(page, "S67", "s1-simple-default");

  await openAs(page, admin, "/settings");
  const row = page.locator("main li.row").filter({ hasText: "Workspace mode" });
  await expect(row.getByRole("link", { name: "Workspace mode" })).toBeVisible();
  await expect(row.getByText("Simple", { exact: true })).toBeVisible();
  await expect(page.locator("main")).not.toContainText("Custom fields");
  await shot(page, "S67", "s1-simple-default-settings");

  await row.getByRole("link", { name: "Workspace mode" }).click();
  await expect(page.getByRole("heading", { name: "Workspace mode", level: 1 })).toBeVisible();
  await expect(page.locator("main p.crumb")).toContainText("Settings / Workspace mode");
  await expect(modeSwitch(page)).toHaveAttribute("aria-checked", "false");
  // The state is in words, and in the highlighted comparison, not colour alone.
  await expect(page.locator("main .wm-state")).toHaveText("Off");
  await expect(comparison(page).locator(".cur")).toContainText("Simple (now)");
  await shot(page, "S67", "s2-switch-off");
});

// ---- Criterion 2: an Admin switches to Advanced ----

test("turning the switch on only asks; Cancel and Escape change nothing; confirming saves, says so and shows Advanced", async ({
  page,
}) => {
  const admin = await newAdmin();
  await openAs(page, admin, "/settings/mode");

  // The switch never saves by itself.
  await modeSwitch(page).click();
  const dialog = confirmOn(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("This changes Brightlane Studio for everyone, now.");
  await expect(dialog.getByText("Custom fields item")).toBeVisible();
  await expect(dialog.getByText("they never see custom fields")).toBeVisible();
  // Focus starts on the safe choice.
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await expect(modeSwitch(page)).toHaveAttribute("aria-checked", "false");
  expect(await advancedIn(admin.workspaceId)).toBe(false);
  await shot(page, "S67", "s3-confirm-on");

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(await advancedIn(admin.workspaceId)).toBe(false);
  await modeSwitch(page).click();
  await confirmOn(page).getByRole("button", { name: "Cancel" }).click();
  await expect(confirmOn(page)).toHaveCount(0);
  expect(await advancedIn(admin.workspaceId)).toBe(false);
  await expect(page.locator("main .wm-state")).toHaveText("Off");

  // Confirming: the button is busy and Cancel inert while it saves.
  await modeSwitch(page).click();
  const release = await holdServerCalls(page);
  await confirmOn(page).getByRole("button", { name: "Turn on Advanced" }).click();
  const saving = confirmOn(page).getByRole("button", { name: "Turning on..." });
  await expect(saving).toHaveAttribute("aria-busy", "true");
  await expect(saving).toHaveAttribute("aria-disabled", "true");
  const cancel = confirmOn(page).getByRole("button", { name: "Cancel" });
  await expect(cancel).toHaveAttribute("aria-disabled", "true");
  await cancel.click({ force: true });
  await page.keyboard.press("Escape");
  await expect(confirmOn(page)).toBeVisible();
  await expect(
    confirmOn(page).getByRole("status").filter({ hasText: "Turning on Advanced mode..." }),
  ).toBeVisible();
  await shot(page, "S67", "s4-saving");
  release();

  await expect(confirmOn(page)).toHaveCount(0);
  await expect(toast(page)).toHaveText("Advanced mode is on. Custom fields are now available.");
  await expect(modeSwitch(page)).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("main .wm-state")).toHaveText("On");
  await expect(comparison(page).locator(".cur")).toContainText("Advanced (now)");
  await expect(page.getByRole("link", { name: "Define your first custom field" })).toHaveAttribute(
    "href",
    "/settings/custom-fields",
  );
  expect(await advancedIn(admin.workspaceId)).toBe(true);
  await shot(page, "S67", "s6-success-advanced");

  // It is the workspace's setting, not the page's: it survives a reload.
  await page.reload();
  await expect(modeSwitch(page)).toHaveAttribute("aria-checked", "true");

  // Settings says Advanced.
  await page.goto("/settings");
  const row = page.locator("main li.row").filter({ hasText: "Workspace mode" });
  await expect(row.getByText("Advanced", { exact: true })).toBeVisible();
  await expect(row).toContainText("Switch between Simple and Advanced.");
  await shot(page, "S67", "s7-advanced-controls");
});

test("a failed save keeps the dialog open, says nothing changed, and Try again saves once", async ({ page }) => {
  const admin = await newAdmin();
  await openAs(page, admin, "/settings/mode");
  await modeSwitch(page).click();
  const restore = await breakServerCalls(page);
  await confirmOn(page).getByRole("button", { name: "Turn on Advanced" }).click();
  const failure = confirmOn(page).getByRole("alert");
  await expect(failure).toContainText("Advanced mode was not turned on.");
  await expect(failure).toContainText("Brightlane Studio is still in Simple mode");
  await expect(confirmOn(page)).toBeVisible();
  await expect(modeSwitch(page)).toHaveAttribute("aria-checked", "false");
  expect(await advancedIn(admin.workspaceId)).toBe(false);
  await shot(page, "S67", "s5-failed-retry");

  await restore();
  await confirmOn(page).getByRole("button", { name: "Try again" }).click();
  await expect(confirmOn(page)).toHaveCount(0);
  await expect(modeSwitch(page)).toHaveAttribute("aria-checked", "true");
  expect(await advancedIn(admin.workspaceId)).toBe(true);
});

// ---- Criterion 3: switching back keeps the data ----

test("switching back to Simple asks first, says the data is kept, and deletes nothing", async ({ page }) => {
  const admin = await newAdmin();
  const keys = await addTasks(admin, [
    { title: `One ${hex()}`, owner: admin },
    { title: `Two ${hex()}`, owner: admin },
  ]);
  await setAdvanced(admin.workspaceId, true);
  const count = async () =>
    (
      await query<{ n: string }>(
        "SELECT count(*) AS n FROM tasks WHERE workspace_id = $1",
        [admin.workspaceId],
      )
    )[0].n;
  const before = await count();

  await openAs(page, admin, "/settings/mode");
  await expect(modeSwitch(page)).toHaveAttribute("aria-checked", "true");
  await modeSwitch(page).click();
  const dialog = confirmOff(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Your data is kept.")).toBeVisible();
  // No field is defined yet, so no counts are claimed.
  await expect(dialog).toContainText("Nothing is deleted.");
  await expect(dialog).not.toContainText("saved view");
  await expect(dialog.getByRole("button", { name: "Keep Advanced" })).toBeFocused();
  expect(await advancedIn(admin.workspaceId)).toBe(true);
  await shot(page, "S67", "s8-confirm-back");

  await dialog.getByRole("button", { name: "Switch to Simple" }).click();
  await expect(confirmOff(page)).toHaveCount(0);
  await expect(toast(page)).toHaveText("Simple mode is on.");
  await expect(modeSwitch(page)).toHaveAttribute("aria-checked", "false");
  await expect(comparison(page).locator(".cur")).toContainText("Simple (now)");
  expect(await advancedIn(admin.workspaceId)).toBe(false);
  expect(await count()).toBe(before);
  await shot(page, "S67", "s9-back-simple-notice");

  // The same tasks open as before.
  await page.goto(`/tasks/${keys[0]}`);
  await expect(page.locator("main h1")).toBeVisible();
});

test("keeping Advanced leaves the mode as it was", async ({ page }) => {
  const admin = await newAdmin();
  await setAdvanced(admin.workspaceId, true);
  await openAs(page, admin, "/settings/mode");
  await modeSwitch(page).click();
  await confirmOff(page).getByRole("button", { name: "Keep Advanced" }).click();
  await expect(confirmOff(page)).toHaveCount(0);
  await expect(modeSwitch(page)).toHaveAttribute("aria-checked", "true");
  expect(await advancedIn(admin.workspaceId)).toBe(true);
});

// ---- Criterion 4: a non-Admin is denied ----

test("a Manager, a Member and a Guest have no Settings item and are denied the page, with the mode untouched", async ({
  page,
}) => {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  const farah = await addMember(all.admin, "Farah Khan", "GUEST");
  await setAdvanced(all.admin.workspaceId, true);

  for (const [who, name] of [
    [all.arjun, "Manager"],
    [neha, "Member"],
    [farah, "Guest"],
  ] as const) {
    await openAs(page, who, "/settings/mode");
    await expect(
      page.getByRole("heading", { name: "You do not have access to this page", level: 1 }),
    ).toBeVisible();
    await expect(page.locator("main")).toContainText("Your role does not include it.");
    await expect(page.getByRole("switch")).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText("Workspace mode");
    // The page first, then the menu: the capture shows the refusal.
    if (name === "Manager") await shot(page, "S67", "s10-non-admin-denied");
    if (name === "Guest") await shot(page, "S67", "s16-who-does-what-guest");
    const nav = await navigation(page);
    await expect(nav.getByRole("link", { name: "Settings", exact: true })).toHaveCount(0);
    if (name === "Manager") await shot(page, "S67", "s10-non-admin-denied-menu");
  }
  expect(await advancedIn(all.admin.workspaceId)).toBe(true);

  // The Settings list is denied too, so the row (and badge) is Admin-only.
  await openAs(page, neha, "/settings");
  await expect(
    page.getByRole("heading", { name: "You do not have access to this page", level: 1 }),
  ).toBeVisible();
});

test("in Advanced a Manager and a Member see the product as before: no mode label, no switch", async ({ page }) => {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  await addTasks(all.admin, [
    { title: `Plan ${hex()}`, owner: neha, clientId: all.acme },
  ]);
  await setAdvanced(all.admin.workspaceId, true);
  for (const who of [all.arjun, neha]) {
    await openAs(page, who, "/tasks");
    await expect(page.getByRole("switch")).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText("Workspace mode");
    await expect(page.locator("main")).not.toContainText("Simple");
  }
  await shot(page, "S67", "s11-manager-member");
});

test("a client user never reaches the mode: the portal opens instead", async ({ page }) => {
  const admin = await newAdmin();
  const clientId = await addClient(admin, `Client ${hex()}`);
  const user = await addClientUser(admin, "Client Person", clientId);
  await setAdvanced(admin.workspaceId, true);
  await openAs(page, user, "/portal");
  await page.goto("/settings/mode");
  await expect(page).toHaveURL(/\/portal/);
  await expect(page.getByRole("switch")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("Workspace mode");
});

test("a save after the Admin role was removed is refused, says nothing changed, and the mode stays", async ({
  page,
}) => {
  const all = await studio();
  const second = await addMember(all.admin, "Second Admin", "ADMIN");
  await openAs(page, second, "/settings/mode");
  await modeSwitch(page).click();
  // The role goes while the dialog is open.
  await query("UPDATE memberships SET role = 'MEMBER' WHERE id = $1", [
    second.membershipId,
  ]);
  await confirmOn(page).getByRole("button", { name: "Turn on Advanced" }).click();
  const alert = page.locator("main").getByRole("alert").filter({ hasText: "Nothing changed." });
  await expect(alert).toContainText("You no longer have permission to change the workspace mode.");
  await expect(
    page.getByRole("heading", { name: "You do not have access to this page", level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole("switch")).toHaveCount(0);
  expect(await advancedIn(all.admin.workspaceId)).toBe(false);
  await shot(page, "S67", "s12-denied-on-save");
});

// ---- Loading and errors ----

test("the page shows a placeholder, not a tappable switch, while the mode is read", async ({ page }) => {
  const admin = await newAdmin();
  const prefetch = prefetched(page, "/settings/mode");
  await openAs(page, admin, "/settings");
  await prefetch;
  const release = await holdNavigation(page, "/settings/mode");
  await page.locator("main").getByRole("link", { name: "Workspace mode" }).click();
  const loading = page.locator("main").getByRole("status").filter({ hasText: "Loading workspace mode..." });
  await expect(loading).toBeVisible();
  await expect(page.getByRole("heading", { name: "Workspace mode", level: 1 })).toBeVisible();
  await expect(page.getByRole("switch")).toHaveCount(0);
  await expect(page.locator("main .wm[aria-busy='true']")).toBeVisible();
  await shot(page, "S67", "s14-loading");
  release();
  await expect(modeSwitch(page)).toBeVisible();
});

test("when the mode cannot be read there is no switch, only Try again and Back to Settings", async ({ page }) => {
  const admin = await newAdmin();
  await openAs(page, admin, "/settings/mode?probe=e2e-force-read-failure");
  const failure = page
    .locator("main")
    .getByRole("alert")
    .filter({ hasText: "We could not load the workspace mode." });
  await expect(failure).toBeVisible();
  await expect(failure).toContainText("Nothing was changed.");
  await expect(page.getByRole("switch")).toHaveCount(0);
  await expect(failure.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(failure.getByRole("link", { name: "Back to Settings" })).toHaveAttribute(
    "href",
    "/settings",
  );
  await shot(page, "S67", "s15-load-error");
  // Try again reads again (the forced failure is in the address, so it fails
  // again, but a request was made).
  const retried = page.waitForResponse((response) =>
    response.url().includes("/settings/mode"),
  );
  await failure.getByRole("button", { name: "Try again" }).click();
  await retried;
  await failure.getByRole("link", { name: "Back to Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
});

// ---- The mode is for staff of one workspace ----

test("another workspace's mode is unaffected", async ({ page }) => {
  const one = await newAdmin();
  const two = await newAdmin();
  await openAs(page, one, "/settings/mode");
  await modeSwitch(page).click();
  await confirmOn(page).getByRole("button", { name: "Turn on Advanced" }).click();
  await expect(toast(page)).toBeVisible();
  expect(await advancedIn(one.workspaceId)).toBe(true);
  expect(await advancedIn(two.workspaceId)).toBe(false);
  await openAs(page, two, "/settings/mode");
  await expect(modeSwitch(page)).toHaveAttribute("aria-checked", "false");
});
