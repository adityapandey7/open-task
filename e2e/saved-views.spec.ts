// S52: personal saved views on Tasks, the Dashboard and My Work, and the
// filters and grouping My Work gains with them. Filters are put on the address
// (the address is the state), then the views are made and used through the
// page. Dates are seeded relative to now.
import { expect, test, type Page } from "@playwright/test";
import { addDays, localToday } from "../src/lib/work-day.ts";
import {
  addMember,
  addSavedView,
  addTasks,
  DANGER,
  openAs,
  savedViewNames,
  savedViewQuery,
  shot,
  studio,
  viewShot,
} from "./client-work-db";
import { isNarrow } from "./helpers";

const today = localToday(new Date());
const iso = (offset: number) =>
  addDays(today, offset).toISOString().slice(0, 10);

const toolbar = (page: Page) => page.getByTestId("saved-views");
const viewsButton = (page: Page) =>
  toolbar(page).locator("button[data-field='views']");
const menu = (page: Page) =>
  toolbar(page).getByRole("group", { name: "Your views" });
const saveButton = (page: Page) =>
  toolbar(page).getByRole("button", { name: "Save view", exact: true });
const strip = (page: Page) => page.getByTestId("viewing");
const dialog = (page: Page) => page.getByRole("dialog");
const nameField = (page: Page) => dialog(page).getByLabel("View name");
const chips = (page: Page) => page.locator("main .tf-chips");
const groupTrigger = (page: Page) => page.locator("main button.tg-btn:visible");
const gone = (page: Page) =>
  page.locator("main").getByText("That view is not available.");

/** Goes to a page and waits until it has finished streaming in and hydrating. */
async function visit(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator("main h1")).toBeVisible();
  await page.waitForLoadState("networkidle");
}

async function openMenu(page: Page) {
  await viewsButton(page).click();
  await expect(menu(page)).toBeVisible();
}

/** Saves what the page shows now under a name, through the dialog. */
async function saveAs(page: Page, name: string) {
  await saveButton(page).click();
  await expect(dialog(page)).toBeVisible();
  await nameField(page).fill(name);
  await dialog(page).getByRole("button", { name: "Save view" }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(strip(page)).toContainText(name);
}

async function agency() {
  const all = await studio();
  const { admin, arjun, rahul, acme, northstar, greenleaf } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const tara = await addMember(admin, "Tara Bose", "MEMBER");
  await addTasks(admin, [
    { title: "Hero banner", owner: neha, clientId: acme, priority: "HIGH", due: iso(1) },
    { title: "Price flyer", owner: neha, clientId: acme, priority: "LOW", due: iso(2) },
    { title: "Clinic poster", owner: neha, clientId: northstar, priority: "HIGH", due: iso(3) },
    { title: "Late proof", owner: neha, clientId: acme, priority: "HIGH", due: iso(-2) },
    { title: "Tara's flyer", owner: tara, clientId: greenleaf, priority: "HIGH", due: iso(1) },
    { title: "Menu posters", owner: tara, assignedBy: arjun, clientId: acme, priority: "URGENT", due: iso(-1) },
    { title: "Site copy", owner: rahul, clientId: northstar, priority: "MEDIUM", due: iso(5) },
  ]);
  return { ...all, neha, tara };
}

// Acceptance criterion 1: filters and grouping on the dashboard or My Work,
// saved with a name, come back when the view is opened.
test("a saved view restores the filters and grouping on the dashboard", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { admin } = await agency();
  await openAs(page, admin, "/dashboard?priority=high&group=client");
  await expect(groupTrigger(page)).toContainText("Group by: Client");
  await expect(viewsButton(page)).toContainText("Views");
  await openMenu(page);
  await expect(menu(page)).toContainText("Your views on Dashboard");
  await expect(menu(page)).toContainText("No saved views yet");
  await shot(page, "S52", "views-menu-empty");
  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();

  await saveButton(page).click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page)).toContainText("Only you can see this view.");
  await shot(page, "S52", "save-dialog");
  // What will be saved, line by line (S122).
  await expect(nameField(page)).toHaveAttribute(
    "placeholder",
    "For example: Overdue for Acme",
  );
  await expect(dialog(page).locator(".sv-sum dt")).toHaveText([
    "Page",
    "Filters",
    "Grouping",
    "Sort",
  ]);
  await expect(dialog(page).locator(".sv-sum dd")).toHaveText([
    "Dashboard",
    "Priority: High",
    "Client",
    "Due date, earliest first",
  ]);
  await expect(dialog(page)).toContainText(
    'The page number is not saved, and "This week" stays relative to today.',
  );
  await viewShot(page, "S122", "save-view-summary");
  // No name yet: the reason is red, with its icon, under the field.
  await dialog(page).getByRole("button", { name: "Save view" }).click();
  const nameError = dialog(page).getByRole("alert");
  await expect(nameError).toHaveText("Enter a name for this view.");
  await expect(nameError.locator("svg")).toBeVisible();
  await expect(nameError).toHaveCSS("color", DANGER);
  await viewShot(page, "S122", "save-view-no-name");
  await nameField(page).fill("High priority by client");
  await dialog(page).getByRole("button", { name: "Save view" }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(page).toHaveURL(/savedView=/);
  const saved = toolbar(page).locator(".sv-flash");
  await expect(saved).toHaveText("View saved");
  await expect(saved).toHaveRole("status");
  await expect(saved.locator("svg")).toBeVisible();
  await expect(strip(page)).toContainText("Viewing High priority by client");
  await expect(strip(page)).toContainText("Personal");
  await expect(viewsButton(page)).toContainText("High priority by client");
  // Unchanged: nothing to save again.
  await expect(saveButton(page)).toBeDisabled();
  await shot(page, "S52", "view-saved-and-open");
  await shot(page, "S122", "view-saved");
  expect(await savedViewNames(admin, "DASHBOARD")).toEqual([
    "High priority by client",
  ]);
  expect(await savedViewQuery(admin, "High priority by client")).toBe(
    "priority=high&group=client",
  );

  // Start again from the bare page, then open the view from the menu.
  await visit(page, "/dashboard");
  await expect(groupTrigger(page)).toContainText("Group by: None");
  await expect(chips(page)).toHaveCount(0);
  await openMenu(page);
  await expect(menu(page)).toContainText("High priority by client");
  await expect(menu(page)).toContainText("Priority: High. Grouped by Client");
  await shot(page, "S52", "views-menu-with-view");
  await menu(page).getByRole("link", { name: /High priority by client/ }).click();
  await expect(page).toHaveURL(/priority=high&group=client&savedView=/);
  await expect(groupTrigger(page)).toContainText("Group by: Client");
  await expect(chips(page)).toContainText("Priority");
  await expect(chips(page)).toContainText("High");
  await expect(page.locator("main tr.gh .gname")).toHaveText([
    "Acme Retail",
    "GreenLeaf Foods",
    "Northstar Clinics",
  ]);
  await expect(strip(page)).toContainText("Viewing High priority by client");
  await shot(page, "S52", "dashboard-view-restored");
  expect(errors).toEqual([]);
});

test("a saved view restores the filters and grouping on My Work", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { neha } = await agency();
  // My Work keeps its own list: due soon, and mine.
  await openAs(page, neha, "/home");
  await expect(
    page.locator("main .mw table.tasks tbody tr td.title"),
  ).toHaveText(["Late proof", "Hero banner", "Price flyer", "Clinic poster"]);
  // The Assignee filter does not exist here; Group by is Day, Client, Project, Status.
  if (isNarrow(page)) {
    await page.getByRole("button", { name: /^Filters/ }).click();
    const sheet = page.getByRole("dialog", { name: "Filters" });
    await expect(sheet.locator("summary", { hasText: /^Assignee/ })).toHaveCount(0);
    await expect(sheet.locator("summary", { hasText: /^Assigned by/ })).toHaveCount(1);
    await sheet.getByRole("button", { name: "Close filters" }).click();
  } else {
    const desk = page.locator("main .tf-desk");
    await expect(desk.getByRole("button", { name: /^Assignee/ })).toHaveCount(0);
    await expect(desk.getByRole("button", { name: /^Assigned by/ })).toHaveCount(1);
  }
  await expect(groupTrigger(page)).toContainText("Group by: Day");
  await shot(page, "S52", "my-work-toolbar");

  await visit(page, "/home?priority=high&group=client");
  await expect(groupTrigger(page)).toContainText("Group by: Client");
  await expect(chips(page)).toContainText("High");
  await expect(page.locator("main .mw .day h3")).toHaveText([
    /Acme Retail/,
    /Northstar Clinics/,
  ]);
  await expect(
    page.locator("main .mw table.tasks tbody tr td.title"),
  ).toHaveText(["Late proof", "Hero banner", "Clinic poster"]);
  await expect(page.locator("main p.tf-count")).toContainText("3 of 4 tasks match");
  await shot(page, "S52", "my-work-filtered-grouped");
  await saveAs(page, "High priority by client");
  await shot(page, "S52", "my-work-view-saved");
  expect(await savedViewNames(neha, "MY_WORK")).toEqual(["High priority by client"]);

  await visit(page, "/home");
  await expect(groupTrigger(page)).toContainText("Group by: Day");
  await openMenu(page);
  await expect(menu(page)).toContainText("Your views on My Work");
  await shot(page, "S52", "my-work-views-menu");
  await menu(page).getByRole("link", { name: /High priority by client/ }).click();
  await expect(groupTrigger(page)).toContainText("Group by: Client");
  await expect(
    page.locator("main .mw table.tasks tbody tr td.title"),
  ).toHaveText(["Late proof", "Hero banner", "Clinic poster"]);
  await expect(strip(page)).toContainText("Viewing High priority by client");
  expect(errors).toEqual([]);
});

test("My Work groups by status, and a view on Tasks restores there too", async ({
  page,
}) => {
  const { neha } = await agency();
  await openAs(page, neha, "/home?group=status");
  await expect(groupTrigger(page)).toContainText("Group by: Status");
  await expect(page.locator("main .mw .day h3").first()).toContainText("Not started");
  await visit(page, "/tasks?priority=high&group=client");
  await saveAs(page, "Mine high");
  expect(await savedViewNames(neha, "TASKS")).toEqual(["Mine high"]);
  // A view lives on the page it was saved on.
  await visit(page, "/home");
  await openMenu(page);
  await expect(menu(page)).toContainText("No saved views yet");
  await page.keyboard.press("Escape");
  await visit(page, "/tasks");
  await openMenu(page);
  await expect(menu(page)).toContainText("Mine high");
});

// Acceptance criterion 2: a personal view is not shown to another user.
test("another user does not see a personal view, and cannot open it by its address", async ({
  page,
}) => {
  const { admin, neha, tara } = await agency();
  const id = await addSavedView(neha, "TASKS", "Neha's private view", "priority=high&group=client");
  await addSavedView(neha, "MY_WORK", "Neha's work view", "priority=high");

  await openAs(page, neha, "/tasks");
  await openMenu(page);
  await expect(menu(page)).toContainText("Neha's private view");
  await expect(menu(page)).toContainText("Personal");
  await page.keyboard.press("Escape");

  for (const other of [tara, admin]) {
    await openAs(page, other, "/tasks");
    await openMenu(page);
    await expect(menu(page)).toContainText("No saved views yet");
    await expect(menu(page)).not.toContainText("Neha");
    await page.keyboard.press("Escape");
  }

  // A pasted address names the view but opens nothing, and says no more.
  await openAs(page, tara, `/tasks?priority=high&savedView=${id}`);
  await expect(gone(page)).toBeVisible();
  await expect(page.locator("main .sv-gone")).toContainText(
    "It may have been deleted or is no longer shared.",
  );
  await expect(strip(page)).toHaveCount(0);
  await expect(viewsButton(page)).toContainText("Views");
  await shot(page, "S52", "someone-elses-view-not-available");
  // The same for the other pages, and for a view that never existed.
  await visit(page, `/home?savedView=${id}`);
  await expect(gone(page)).toBeVisible();
  await visit(page, `/tasks?savedView=sv_never_was`);
  await expect(gone(page)).toBeVisible();
  // The owner's own view on the wrong page is not available either.
  await openAs(page, neha, `/home?savedView=${id}`);
  await expect(gone(page)).toBeVisible();
  // And nothing of Neha's changed.
  expect(await savedViewNames(neha, "TASKS")).toEqual(["Neha's private view"]);
});

// Acceptance criterion 3: rename and delete update the list.
test("renaming and deleting a view updates the list", async ({ page }) => {
  const { neha } = await agency();
  await addSavedView(neha, "TASKS", "Waiting on clients", "approval=pending");
  await addSavedView(neha, "TASKS", "Urgent this week", "priority=urgent&due=this-week");
  await openAs(page, neha, "/tasks");
  await openMenu(page);
  await expect(menu(page).locator("li.sv-item")).toHaveCount(2);

  // Rename.
  await menu(page).getByRole("button", { name: "Actions for Waiting on clients" }).click();
  await shot(page, "S52", "row-actions");
  await menu(page).getByRole("button", { name: "Rename" }).click();
  await expect(dialog(page)).toContainText("Rename view");
  await expect(nameField(page)).toHaveValue("Waiting on clients");
  await nameField(page).fill("Waiting for approval");
  await shot(page, "S52", "rename-dialog");
  await dialog(page).getByRole("button", { name: "Rename" }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(toolbar(page).getByRole("status")).toHaveText(
    "View renamed to Waiting for approval",
  );
  await shot(page, "S122", "view-renamed");
  await openMenu(page);
  await expect(menu(page).locator(".sv-vname")).toHaveText([
    "Urgent this week",
    "Waiting for approval",
  ]);
  expect(await savedViewNames(neha, "TASKS")).toEqual([
    "Urgent this week",
    "Waiting for approval",
  ]);
  await page.keyboard.press("Escape");

  // Delete asks first; Cancel keeps it.
  await openMenu(page);
  await menu(page).getByRole("button", { name: "Actions for Urgent this week" }).click();
  await menu(page).getByRole("button", { name: "Delete view" }).click();
  await expect(dialog(page)).toContainText("Delete this view?");
  await expect(dialog(page)).toContainText("Urgent this week");
  await shot(page, "S52", "delete-confirmation");
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(dialog(page)).toBeHidden();
  expect(await savedViewNames(neha, "TASKS")).toHaveLength(2);

  await openMenu(page);
  await menu(page).getByRole("button", { name: "Actions for Urgent this week" }).click();
  await menu(page).getByRole("button", { name: "Delete view" }).click();
  await dialog(page).getByRole("button", { name: "Delete view" }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(toolbar(page).getByRole("status")).toHaveText(
    "Urgent this week was deleted",
  );
  await shot(page, "S122", "view-deleted");
  await openMenu(page);
  await expect(menu(page).locator(".sv-vname")).toHaveText(["Waiting for approval"]);
  expect(await savedViewNames(neha, "TASKS")).toEqual(["Waiting for approval"]);
  await shot(page, "S52", "deleted-list-updated");
});

test("deleting or renaming the open view keeps the page, and its address stops working", async ({
  page,
}) => {
  const { neha } = await agency();
  const id = await addSavedView(neha, "TASKS", "High ones", "priority=high&group=client");
  await openAs(page, neha, `/tasks?savedView=${id}`);
  // A link with only the marker opens the view's own filters.
  await expect(page).toHaveURL(/priority=high&group=client&savedView=/);
  await expect(strip(page)).toContainText("Viewing High ones");
  await openMenu(page);
  await menu(page).getByRole("button", { name: "Actions for High ones" }).click();
  await menu(page).getByRole("button", { name: "Rename" }).click();
  await nameField(page).fill("High ones, renamed");
  await dialog(page).getByRole("button", { name: "Rename" }).click();
  await expect(viewsButton(page)).toContainText("High ones, renamed");
  await expect(strip(page)).toContainText("Viewing High ones, renamed");
  await openMenu(page);
  await menu(page).getByRole("button", { name: "Actions for High ones, renamed" }).click();
  await menu(page).getByRole("button", { name: "Delete view" }).click();
  await dialog(page).getByRole("button", { name: "Delete view" }).click();
  await expect(dialog(page)).toBeHidden();
  // The filters stay, the view is gone, and the page says both (S122).
  await expect(page).toHaveURL(/priority=high&group=client$/);
  await expect(strip(page)).toHaveCount(0);
  await expect(toolbar(page).getByRole("status")).toHaveText(
    'The view "High ones, renamed" was deleted. Its filters are still applied here, but they are no longer saved.',
  );
  await shot(page, "S122", "open-view-deleted");
  await visit(page, `/tasks?savedView=${id}`);
  await expect(gone(page)).toBeVisible();
});

test("a view that was changed after opening can be updated or kept as a copy", async ({
  page,
}) => {
  const { neha } = await agency();
  const id = await addSavedView(neha, "TASKS", "High ones", "priority=high");
  await openAs(page, neha, `/tasks?priority=high&savedView=${id}`);
  await expect(strip(page)).toContainText("Viewing High ones");
  await expect(strip(page)).not.toContainText("You changed");
  // Changing the grouping makes it a changed view.
  await visit(page, `/tasks?priority=high&group=status&savedView=${id}`);
  await expect(strip(page)).toBeVisible();
  await expect(strip(page)).toContainText("You changed the filters or grouping.");
  await expect(strip(page)).toContainText("The saved view is not changed.");
  await shot(page, "S52", "changed-view");

  await strip(page).getByRole("button", { name: "Update view" }).click();
  await expect(strip(page)).not.toContainText("You changed");
  expect(await savedViewQuery(neha, "High ones")).toBe("priority=high&group=status");

  await visit(page, `/tasks?priority=high&group=client&savedView=${id}`);
  await strip(page).getByRole("button", { name: "Save as new view" }).click();
  await nameField(page).fill("High, by client");
  await dialog(page).getByRole("button", { name: "Save view" }).click();
  await expect(strip(page)).toContainText("Viewing High, by client");
  expect(await savedViewNames(neha, "TASKS")).toEqual(["High, by client", "High ones"]);
  expect(await savedViewQuery(neha, "High ones")).toBe("priority=high&group=status");
  expect(await savedViewQuery(neha, "High, by client")).toBe("priority=high&group=client");

  // Back to the saved view drops the changes.
  await visit(page, `/tasks?priority=urgent&savedView=${id}`);
  await strip(page).getByRole("link", { name: "Back to saved view" }).click();
  await expect(page).toHaveURL(/priority=high&group=status&savedView=/);
});

test("the name must be given, short enough and not already used", async ({
  page,
}) => {
  const { neha } = await agency();
  await addSavedView(neha, "TASKS", "Waiting on clients", "approval=pending");
  await openAs(page, neha, "/tasks?priority=high");
  await saveButton(page).click();
  const error = dialog(page).getByRole("alert");

  await dialog(page).getByRole("button", { name: "Save view" }).click();
  await expect(error).toHaveText("Enter a name for this view.");
  await expect(dialog(page)).toContainText("0 of 60");
  await shot(page, "S52", "name-empty");

  await nameField(page).fill("x".repeat(70));
  await expect(dialog(page)).toContainText("70 of 60");
  await dialog(page).getByRole("button", { name: "Save view" }).click();
  await expect(error).toHaveText("Use 60 characters or fewer. Yours is 70.");
  await shot(page, "S52", "name-too-long");

  // The same name ignoring case and spaces is the same name.
  await nameField(page).fill("  waiting   ON clients ");
  await dialog(page).getByRole("button", { name: "Save view" }).click();
  await expect(error).toContainText(
    'You already have a view called "waiting ON clients" on Tasks.',
  );
  await shot(page, "S52", "name-taken");
  expect(await savedViewNames(neha, "TASKS")).toEqual(["Waiting on clients"]);

  // Cancel leaves everything as it was.
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(dialog(page)).toBeHidden();
  expect(await savedViewNames(neha, "TASKS")).toEqual(["Waiting on clients"]);
});

test("a person with 50 views on a page cannot save another there", async ({
  page,
}) => {
  const { neha } = await agency();
  for (let index = 0; index < 50; index++) {
    await addSavedView(neha, "TASKS", `View ${String(index).padStart(2, "0")}`, "priority=high");
  }
  await openAs(page, neha, "/tasks?priority=urgent");
  await saveButton(page).click();
  await nameField(page).fill("Number fifty one");
  await dialog(page).getByRole("button", { name: "Save view" }).click();
  await expect(dialog(page).getByRole("alert")).toContainText(
    "You have 50 views on Tasks.",
  );
  await shot(page, "S52", "limit-reached");
  expect(await savedViewNames(neha, "TASKS")).toHaveLength(50);
});

test("there is nothing to save until a filter or a grouping is set", async ({
  page,
}) => {
  const { neha } = await agency();
  await openAs(page, neha, "/tasks");
  await expect(saveButton(page)).toBeDisabled();
  await shot(page, "S52", "nothing-to-save");
  await visit(page, "/tasks?group=status");
  await expect(saveButton(page)).toBeEnabled();
});

test("a saved value the viewer can no longer use shows as a filter they cannot use", async ({
  page,
}) => {
  const { arjun, northstar } = await agency();
  // Arjun manages Acme and GreenLeaf, not Northstar.
  await addSavedView(arjun, "TASKS", "Northstar only", `client=${northstar}`);
  await openAs(page, arjun, "/tasks");
  await openMenu(page);
  await menu(page).getByRole("link", { name: /Northstar only/ }).click();
  await expect(page.locator("main .tf-chips")).toContainText("A filter you cannot use");
  await expect(page.locator("main .tf-chips")).not.toContainText("Northstar");
  await expect(page.locator("main p.tf-count")).toHaveText("0 tasks");
  await shot(page, "S52", "value-no-longer-usable");
});

test("a Manager keeps views on the dashboard; a Member has no dashboard views", async ({
  page,
}) => {
  const { arjun, neha } = await agency();
  await openAs(page, arjun, "/dashboard?priority=urgent");
  await saveAs(page, "Urgent for my clients");
  expect(await savedViewNames(arjun, "DASHBOARD")).toEqual(["Urgent for my clients"]);
  await shot(page, "S52", "dashboard-manager-view");
  // A Member cannot open the dashboard at all.
  await openAs(page, neha, "/dashboard");
  await expect(page.locator("main")).toContainText("You do not have access to this page");
  await expect(viewsButton(page)).toHaveCount(0);
});

test("a person's views are theirs even where an Admin looks", async ({ page }) => {
  const { admin, neha } = await agency();
  const id = await addSavedView(neha, "TASKS", "Neha's", "priority=high");
  await openAs(page, admin, `/tasks?savedView=${id}`);
  await expect(gone(page)).toBeVisible();
  expect(await savedViewNames(neha, "TASKS")).toEqual(["Neha's"]);
});
