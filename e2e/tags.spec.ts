// S107: tag suggestions follow who may see what, and an Admin removes unused
// tags in Settings.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addMember,
  addTasks,
  alert,
  dialog,
  holdNavigation,
  newAdmin,
  openAs,
  prefetched,
  shot,
  signIn,
  status,
  studio,
  type Member,
} from "./client-work-db";
import {
  breakServerCalls,
  button,
  captureCall,
  heading,
  holdServerCalls,
} from "./helpers";

const PATH = "/settings/tags";
const DENIED = "You do not have access to this page";

/** A tag no task has; its id. */
async function addUnused(admin: Member, name: string) {
  const id = randomUUID();
  await query("INSERT INTO tags (id, workspace_id, name) VALUES ($1, $2, $3)", [
    id,
    admin.workspaceId,
    name,
  ]);
  return id;
}

/** The tags of the mockup. T-1 is a GreenLeaf task with Banner only. */
async function seeded() {
  const all = await studio();
  const { admin, greenleaf, northstar } = all;
  await addTasks(admin, [
    ...Array.from({ length: 12 }, (_, n) => ({
      title: n === 0 ? "Design Diwali hamper banner set" : `Banner ${n}`,
      owner: admin,
      clientId: greenleaf,
      // Completed ones count too.
      status: n > 9 ? "Completed" : "In progress",
      tags: [
        "Banner",
        ...(n > 0 && n <= 9 ? ["Festive"] : []),
        ...(n > 0 && n <= 4 ? ["Festive offer"] : []),
      ],
    })),
    {
      title: "Lights for the clinic lobby",
      owner: admin,
      clientId: northstar,
      tags: ["Festival of Lights"],
    },
  ]);
  await addUnused(admin, "Website launch phase 2");
  await addUnused(admin, "Diwali 2025");
  const oldLogo = await addUnused(admin, "Old logo");
  return { ...all, oldLogo };
}

const tagsNamed = (admin: Member, name: string) =>
  query<{ id: string }>(
    "SELECT id FROM tags WHERE workspace_id = $1 AND name = $2",
    [admin.workspaceId, name],
  );

const list = (page: Page, title: "Not used" | "In use") =>
  page.locator("main section.plist").filter({
    has: page.locator("h2", { hasText: title }),
  });
const names = (page: Page, title: "Not used" | "In use") =>
  list(page, title).locator("li .chip");
const remove = (page: Page, name: string) =>
  list(page, "Not used").getByRole("button", { name: `Remove ${name}` });
const confirm = (page: Page) =>
  dialog(page).getByRole("button", { name: "Remove", exact: true });

const box = (page: Page) => page.getByLabel("Add a tag");
const options = (page: Page) =>
  page.getByRole("listbox", { name: "Tags to add" }).getByRole("option");

/** The viewport only: what a dialog's scrim covers. */
async function viewportShot(page: Page, state: string) {
  await page.screenshot({
    path: `e2e/__screenshots__/S107-${test.info().project.name}-${state}.png`,
  });
}

async function openRemove(page: Page, name: string) {
  await remove(page, name).click();
  await expect(
    dialog(page).getByRole("heading", { name: `Remove "${name}"?` }),
  ).toBeVisible();
}

// Criteria 1 to 3, mockup state 1.
test("a Manager is suggested only tags of tasks they may see, an Admin every tag", async ({
  page,
}) => {
  const { admin, arjun } = await seeded();
  await openAs(page, admin, "/tasks/T-1");
  await box(page).fill("Fes");
  await expect(options(page)).toHaveText([
    "Festival of Lights",
    "Festive",
    "Festive offer",
    'Create "Fes"',
  ]);
  await shot(page, "S107", "picker-admin");
  // Unused ones too.
  await box(page).fill("old");
  await expect(options(page)).toHaveText(["Old logo", 'Create "old"']);

  await openAs(page, arjun, "/tasks/T-1");
  const received = await (await page.request.get("/tasks/T-1")).text();
  expect(received).toContain("Festive offer");
  for (const hidden of ["Festival of Lights", "Old logo", "Diwali 2025"]) {
    expect(received).not.toContain(hidden);
  }
  await box(page).fill("Fes");
  await expect(options(page)).toHaveText([
    "Festive",
    "Festive offer",
    'Create "Fes"',
  ]);
  await shot(page, "S107", "picker-manager");

  // The full name of one they are not shown is that tag, not a second one.
  await box(page).fill("festival of lights");
  await box(page).press("Enter");
  const panel = page.locator('main section[aria-label="Tags"]');
  await expect(panel.getByText("Tag Festival of Lights added.")).toBeVisible();
  await expect(panel.locator(".chip > span")).toHaveText([
    "Banner",
    "Festival of Lights",
  ]);
  expect(await tagsNamed(admin, "Festival of Lights")).toHaveLength(1);
});

// Criterion 4, mockup states 2 and 3.
test("Settings leads an Admin to the tags, unused ones first", async ({
  page,
}) => {
  const { admin } = await seeded();
  await openAs(page, admin, "/settings");
  const rows = page.locator("main ul.rows > li.row");
  await expect(rows.nth(0)).toContainText("Task statuses");
  await expect(rows.nth(1).getByRole("link")).toHaveText("Tags");
  await expect(rows.nth(1).locator(".meta")).toHaveText(
    "How many tasks use each tag. Remove unused ones.",
  );
  await shot(page, "S107", "settings");
  await rows.nth(1).getByRole("link").click();

  await expect(heading(page, "Tags")).toBeVisible();
  await expect(page).toHaveURL(PATH);
  await expect(page.locator("main section.plist h2")).toHaveText([
    "Not used 3",
    "In use 4",
  ]);
  await expect(names(page, "Not used")).toHaveText([
    "Diwali 2025",
    "Old logo",
    "Website launch phase 2",
  ]);
  await expect(list(page, "Not used").getByRole("button")).toHaveCount(3);
  await expect(names(page, "In use")).toHaveText([
    "Banner",
    "Festival of Lights",
    "Festive",
    "Festive offer",
  ]);
  await expect(list(page, "In use").locator("li .meta")).toHaveText([
    "12 tasks",
    "1 task",
    "9 tasks",
    "4 tasks",
  ]);
  await expect(list(page, "In use").getByRole("button")).toHaveCount(0);
  await shot(page, "S107", "default");
  await page
    .locator("main .crumb")
    .getByRole("link", { name: "Settings" })
    .click();
  await expect(heading(page, "Settings")).toBeVisible();
});

// Mockup states 4 to 6.
test("the page with no tags, on its way, and not loaded", async ({ page }) => {
  const admin = await newAdmin();
  await openAs(page, admin, PATH);
  await expect(page.locator("main .empty")).toHaveText(
    "No tags yetOpen a task and use Add a tag. The tags you make there are listed here.",
  );
  await expect(page.locator("main section.plist")).toHaveCount(0);
  await shot(page, "S107", "empty");

  const ready = prefetched(page, PATH);
  await openAs(page, admin, "/settings");
  await ready;
  const release = await holdNavigation(page, PATH);
  await page
    .locator("main ul.rows")
    .getByRole("link", { name: "Tags", exact: true })
    .click();
  await expect(heading(page, "Tags")).toBeVisible();
  await expect(status(page)).toHaveText("Loading...");
  await expect(page.locator("main .section > ul.rows > li")).toHaveCount(3);
  await shot(page, "S107", "loading");
  release();
  await expect(page.locator("main .empty")).toBeVisible();
  await page.unrouteAll({ behavior: "wait" });

  await openAs(page, admin, `${PATH}?probe=e2e-force-read-failure`);
  await expect(heading(page, "Tags")).toBeVisible();
  await expect(alert(page)).toHaveText(
    "We could not load the tags. Something went wrong on our side.",
  );
  await shot(page, "S107", "load-failed");
  // The failure is in the address, so it fails again, but it was asked for.
  const again = page.waitForResponse((response) =>
    response.url().includes(PATH),
  );
  await button(page, "Try again").click();
  await again;
  await expect(alert(page)).toBeVisible();
});

// Criterion 5, mockup states 7, 8 and 11.
test("an Admin removes an unused tag, and it is no longer suggested", async ({
  page,
}) => {
  const { admin } = await seeded();
  await openAs(page, admin, PATH);
  await openRemove(page, "Old logo");
  await expect(dialog(page).locator("p")).toHaveText(
    "No task uses it. It will no longer be suggested. You can make it again by adding it to a task.",
  );
  const cancel = dialog(page).getByRole("button", { name: "Cancel" });
  await expect(cancel).toBeFocused();
  await viewportShot(page, "confirm");
  await cancel.click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(remove(page, "Old logo")).toBeFocused();

  await openRemove(page, "Old logo");
  const release = await holdServerCalls(page);
  await confirm(page).click();
  await expect(
    dialog(page).getByRole("button", { name: "Removing..." }),
  ).toBeDisabled();
  await expect(cancel).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeVisible();
  await viewportShot(page, "removing");
  release();

  await expect(status(page)).toHaveText("Old logo removed.");
  await expect(dialog(page)).toHaveCount(0);
  await expect(names(page, "Not used")).toHaveText([
    "Diwali 2025",
    "Website launch phase 2",
  ]);
  await expect(page.locator("#content")).toBeFocused();
  await shot(page, "S107", "removed");
  expect(await tagsNamed(admin, "Old logo")).toEqual([]);

  await openAs(page, admin, "/tasks/T-1");
  await box(page).fill("old");
  await expect(options(page)).toHaveText(['Create "old"']);
});

// Criterion 6, mockup state 10, and a tag that is gone already.
test("a tag a task started using meanwhile is kept", async ({ page }) => {
  const { admin, oldLogo } = await seeded();
  await openAs(page, admin, PATH);
  await openRemove(page, "Old logo");
  await query(
    `INSERT INTO task_tags (id, workspace_id, task_id, tag_id)
     SELECT $1, $2, id, $3 FROM tasks WHERE workspace_id = $2 AND number = 1`,
    [randomUUID(), admin.workspaceId, oldLogo],
  );
  await confirm(page).click();

  await expect(dialog(page).getByRole("alert")).toHaveText(
    "Nothing changed. 1 task now uses Old logo, so it was not removed.",
  );
  await expect(dialog(page).getByRole("button")).toHaveText(["Close"]);
  await expect(button(page, "Close")).toBeFocused();
  // Behind the dialog it has moved.
  await expect(names(page, "In use")).toHaveText([
    "Banner",
    "Festival of Lights",
    "Festive",
    "Festive offer",
    "Old logo",
  ]);
  await viewportShot(page, "used");
  await button(page, "Close").click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator("#content")).toBeFocused();
  await expect(
    list(page, "In use").locator("li").filter({ hasText: "Old logo" }),
  ).toContainText("1 task");
  expect(await tagsNamed(admin, "Old logo")).toHaveLength(1);

  // Another Admin was first: that is what was asked for.
  await openRemove(page, "Diwali 2025");
  await query("DELETE FROM tags WHERE workspace_id = $1 AND name = $2", [
    admin.workspaceId,
    "Diwali 2025",
  ]);
  await confirm(page).click();
  await expect(status(page)).toHaveText("Diwali 2025 removed.");
  await expect(names(page, "Not used")).toHaveText(["Website launch phase 2"]);
});

// Criterion 7, mockup state 9.
test("a removal that fails can be tried again", async ({ page }) => {
  const { admin } = await seeded();
  await openAs(page, admin, PATH);
  await openRemove(page, "Old logo");
  const restore = await breakServerCalls(page);
  // By keyboard: after a click, browsers draw no ring round the focus.
  await confirm(page).press("Enter");
  await expect(dialog(page).getByRole("alert")).toHaveText(
    "We could not remove it. Please try again.",
  );
  await expect(confirm(page)).toBeFocused();
  await viewportShot(page, "failed");
  expect(await tagsNamed(admin, "Old logo")).toHaveLength(1);
  await expect(names(page, "Not used")).toHaveCount(3);

  await restore();
  await page.keyboard.press("Enter");
  await expect(status(page)).toHaveText("Old logo removed.");
  expect(await tagsNamed(admin, "Old logo")).toEqual([]);
});

// Criterion 8, mockup state 12.
test("anyone but an Admin is refused the page and the removal", async ({
  page,
}) => {
  const { admin, arjun, oldLogo } = await seeded();
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const farah = await addMember(admin, "Farah Khan", "GUEST");
  const asha = await addMember(admin, "Asha Rao", "CLIENT");
  const stranger = await newAdmin();

  for (const user of [neha, farah, arjun]) {
    await openAs(page, user, PATH);
    await expect(heading(page, DENIED)).toBeVisible();
    await expect(page.locator("main")).not.toContainText("Old logo");
  }
  await expect(
    page
      .locator("main")
      .getByText(
        "Your role does not include it. If you think it should, ask your workspace Admin.",
        { exact: true },
      ),
  ).toBeVisible();
  await expect(
    page.locator("main").getByRole("link", { name: "Go to Home" }),
  ).toBeVisible();
  await shot(page, "S107", "denied");

  // The call an Admin's page makes, sent by the others.
  await openAs(page, admin, PATH);
  await openRemove(page, "Old logo");
  const send = await captureCall(page, confirm(page));
  for (const user of [arjun, neha, farah, asha]) {
    await signIn(page, user);
    const reply = await send(page.request, [user.membershipId, oldLogo]);
    expect(await reply.text(), user.name).toContain('"status":"denied"');
  }
  // To another workspace's Admin it is a tag that is not there.
  await signIn(page, stranger);
  await send(page.request, [stranger.membershipId, oldLogo]);
  expect(await tagsNamed(admin, "Old logo")).toEqual([{ id: oldLogo }]);
});

// Mockup state 13.
test("an Admin who is one no longer is told so, then shown the refusal", async ({
  page,
}) => {
  const { admin } = await seeded();
  await addMember(admin, "Meera Nair", "ADMIN");
  await openAs(page, admin, PATH);
  await openRemove(page, "Old logo");
  await query("UPDATE memberships SET role = 'MANAGER' WHERE id = $1", [
    admin.membershipId,
  ]);
  await confirm(page).click();
  await expect(dialog(page).getByRole("alert")).toHaveText(
    "You cannot remove tags. Only a workspace Admin can. Nothing was changed.",
  );
  await expect(button(page, "Close")).toBeFocused();
  await viewportShot(page, "lost");
  await button(page, "Close").click();
  await expect(heading(page, DENIED)).toBeVisible();
  await expect(page).toHaveURL(PATH);
  expect(await tagsNamed(admin, "Old logo")).toHaveLength(1);
});
