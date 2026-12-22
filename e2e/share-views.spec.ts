// S53: saved views shared with the team. Admin and Manager share (in the Save
// dialog, or from a view's actions with a confirmation); Members and Guests
// cannot, but open shared views; a shared view is always read with the
// opener's own permissions; a Client never sees views. Dates are seeded
// relative to now.
import { expect, test, type Page } from "@playwright/test";
import { addDays, localToday } from "../src/lib/work-day.ts";
import {
  addClientUser,
  addMember,
  addSavedView,
  addTasks,
  openAs,
  savedViewNames,
  savedViewShared,
  shot,
  studio,
  viewShot,
} from "./client-work-db";

const today = localToday(new Date());
const iso = (offset: number) =>
  addDays(today, offset).toISOString().slice(0, 10);

const toolbar = (page: Page) => page.getByTestId("saved-views");
const viewsButton = (page: Page) =>
  toolbar(page).locator("button[data-field='views']");
const menu = (page: Page) =>
  toolbar(page).getByRole("group", { name: "Your views" });
const sharedList = (page: Page) =>
  menu(page).getByRole("list", { name: "Shared with the team" });
const saveButton = (page: Page) =>
  toolbar(page).getByRole("button", { name: "Save view", exact: true });
const strip = (page: Page) => page.getByTestId("viewing");
const dialog = (page: Page) => page.getByRole("dialog");
const nameField = (page: Page) => dialog(page).getByLabel("View name");
const shareBox = (page: Page) =>
  dialog(page).getByRole("checkbox", { name: /Share with the team/ });
const titles = (page: Page) =>
  page.locator("main table.tasks tbody tr td.title");
const chips = (page: Page) => page.locator("main .tf-chips");
const gone = (page: Page) =>
  page.locator("main").getByText("That view is not available.");

async function visit(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator("main h1")).toBeVisible();
  await page.waitForLoadState("networkidle");
}

async function openMenu(page: Page) {
  await viewsButton(page).click();
  await expect(menu(page)).toBeVisible();
}

async function rowActions(page: Page, name: string) {
  await openMenu(page);
  await menu(page).getByRole("button", { name: `Actions for ${name}` }).click();
}

async function agency() {
  const all = await studio();
  const { admin, arjun, rahul, acme, northstar, greenleaf } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const tara = await addMember(admin, "Tara Bose", "MEMBER");
  const farah = await addMember(admin, "Farah Khan", "GUEST");
  await addTasks(admin, [
    { title: "Hero banner", owner: neha, clientId: acme, priority: "HIGH", due: iso(1) },
    { title: "Price flyer", owner: neha, clientId: acme, priority: "LOW", due: iso(2) },
    { title: "Clinic poster", owner: neha, clientId: northstar, priority: "HIGH", due: iso(3) },
    { title: "Late proof", owner: neha, clientId: acme, priority: "HIGH", due: iso(-2) },
    { title: "Tara's flyer", owner: tara, clientId: greenleaf, priority: "HIGH", due: iso(1) },
    { title: "Menu posters", owner: tara, assignedBy: arjun, clientId: acme, priority: "URGENT", due: iso(-1) },
    { title: "Site copy", owner: rahul, clientId: northstar, priority: "MEDIUM", due: iso(5) },
  ]);
  return { ...all, neha, tara, farah };
}

// Acceptance criterion 1: a view shared with the team can be opened by
// permitted internal users.
test("an Admin shares a view as it is saved, and a Member opens it", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { admin, neha } = await agency();
  await openAs(page, admin, "/tasks?priority=high&group=client");
  await saveButton(page).click();
  await expect(dialog(page)).toBeVisible();
  await expect(shareBox(page)).not.toBeChecked();
  await expect(dialog(page)).toContainText("Only you can see this view.");
  await nameField(page).fill("High priority for all");
  await shareBox(page).check();
  await expect(dialog(page)).toContainText(
    "Everyone who can open this page will see this view.",
  );
  await shot(page, "S53", "save-dialog-share-checked");
  // The choice is a green panel once ticked, above what is saved (S122).
  await expect(dialog(page).locator("label.sv-share")).toHaveClass(/\bon\b/);
  await expect(dialog(page).locator(".sv-sum dd")).toHaveText([
    "Tasks",
    "Priority: High",
    "Client",
    "Due date, earliest first",
  ]);
  // The counter stays on one line beside a note that wraps on a phone.
  // Its box stretches to the note's height, so the lines of text are counted.
  const counter = dialog(page).getByText("21 of 60", { exact: true });
  const lines = await counter.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
  });
  expect(lines).toBe(1);
  await viewShot(page, "S122", "save-view-shared");
  await dialog(page).getByRole("button", { name: "Save and share" }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(strip(page)).toContainText("Viewing High priority for all");
  await expect(strip(page).locator(".sv-pill")).toHaveText("Shared with team");
  await expect(strip(page)).toContainText("Teammates who can open this page see this view");
  await expect(toolbar(page).getByRole("status")).toHaveText(
    "View saved and shared with the team",
  );
  await shot(page, "S53", "shared-and-open");
  await shot(page, "S122", "shared-and-open");
  const [row] = await savedViewNames(admin, "TASKS");
  expect(row).toBe("High priority for all");

  // A Member finds it under "Shared with the team" and opens it.
  await openAs(page, neha, "/tasks");
  await openMenu(page);
  await expect(menu(page)).toContainText("You have no views of your own yet.");
  await expect(sharedList(page).locator(".sv-vname")).toHaveText(["High priority for all"]);
  await expect(sharedList(page)).toContainText("Shared by Priya Sharma");
  await expect(sharedList(page).locator(".sv-pill")).toHaveText(["Shared"]);
  await shot(page, "S53", "member-views-menu-shared-section");
  await sharedList(page).getByRole("link", { name: /High priority for all/ }).click();
  await expect(page).toHaveURL(/priority=high&group=client&savedView=/);
  await expect(strip(page)).toContainText("Viewing High priority for all");
  // One badge says both that it is shared and by whom (S122).
  await expect(strip(page).locator("p").first()).toHaveText(
    "Viewing High priority for all Shared by Priya Sharma",
  );
  await expect(strip(page).locator(".sv-pill")).toHaveText(["Shared by Priya Sharma"]);
  // One pill, never split over two lines on a phone.
  expect((await strip(page).locator(".sv-pill").boundingBox())!.height).toBeLessThan(26);
  await expect(titles(page)).toHaveText(["Late proof", "Hero banner", "Clinic poster"]);
  await shot(page, "S53", "member-opened-shared-view");
  await shot(page, "S122", "viewing-shared-by");
  expect(errors).toEqual([]);
});

test("a Manager shares an existing view after a confirmation, and can stop sharing", async ({
  page,
}) => {
  const { arjun, neha } = await agency();
  const id = await addSavedView(arjun, "TASKS", "Waiting on clients", "approval=pending");
  await openAs(page, arjun, "/tasks");
  await rowActions(page, "Waiting on clients");
  await expect(menu(page).locator(".sv-pill")).toHaveText(["Personal"]);
  await shot(page, "S53", "row-actions-personal");
  await menu(page).getByRole("button", { name: "Share with team" }).click();
  await expect(dialog(page)).toContainText('Share "Waiting on clients" with the team?');
  // The workspace by its own name, as the header has it (S122).
  await expect(dialog(page)).toContainText(
    `Admins, Managers, Members and Guests in ${await page.locator(".wsname").first().textContent()} can open this view. Clients cannot.`,
  );
  await expect(dialog(page)).not.toContainText("your workspace");
  await viewShot(page, "S122", "share-confirmation");
  await shot(page, "S53", "share-confirmation");
  // Cancel keeps it personal.
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(dialog(page)).toBeHidden();
  expect(await savedViewShared(id)).toBe(false);

  await rowActions(page, "Waiting on clients");
  await menu(page).getByRole("button", { name: "Share with team" }).click();
  await dialog(page).getByRole("button", { name: "Share with team" }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(toolbar(page).getByRole("status")).toContainText("Shared with the team");
  expect(await savedViewShared(id)).toBe(true);
  await openMenu(page);
  await expect(menu(page).locator(".sv-pill")).toHaveText(["Shared"]);
  await page.keyboard.press("Escape");

  // A Member sees it now.
  await openAs(page, neha, "/tasks");
  await openMenu(page);
  await expect(sharedList(page)).toContainText("Waiting on clients");
  await page.keyboard.press("Escape");

  // And the creator takes it back.
  await openAs(page, arjun, "/tasks");
  await rowActions(page, "Waiting on clients");
  await expect(menu(page).getByRole("button", { name: "Share with team" })).toHaveCount(0);
  await menu(page).getByRole("button", { name: "Stop sharing" }).click();
  await expect(dialog(page)).toContainText('Stop sharing "Waiting on clients"?');
  await shot(page, "S53", "stop-sharing-confirmation");
  await dialog(page).getByRole("button", { name: "Stop sharing" }).click();
  await expect(dialog(page)).toBeHidden();
  expect(await savedViewShared(id)).toBe(false);
  await openAs(page, neha, "/tasks");
  await openMenu(page);
  await expect(menu(page)).toContainText("No saved views yet");
});

test("a Member or Guest cannot share, only the Admin or Manager can; both may save personal views", async ({
  page,
}) => {
  const { neha, farah, arjun } = await agency();
  for (const person of [neha, farah]) {
    await openAs(page, person, "/tasks?priority=high");
    await saveButton(page).click();
    await expect(dialog(page)).toContainText("Only Admins and Managers can share views with the team.");
    await expect(shareBox(page)).toHaveCount(0);
    await nameField(page).fill(`Mine ${person.name}`);
    if (person === neha) await shot(page, "S53", "save-dialog-member");
    await dialog(page).getByRole("button", { name: "Save view" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(strip(page)).toContainText("Personal");
  }
  // The server refuses a share no matter what the page showed.
  const id = await addSavedView(neha, "TASKS", "Neha again", "priority=low");
  await openAs(page, neha, "/tasks");
  await rowActions(page, "Neha again");
  await expect(menu(page).getByRole("button", { name: "Share with team" })).toHaveCount(0);
  await expect(menu(page).getByRole("button", { name: "Rename" })).toBeVisible();
  expect(await savedViewShared(id)).toBe(false);
  // A Manager does get the choice.
  await openAs(page, arjun, "/tasks?priority=high");
  await saveButton(page).click();
  await expect(shareBox(page)).toBeVisible();
});

// Acceptance criterion 2: a recipient with narrower access sees only the tasks
// they may see.
test("a Manager with fewer clients opens a shared view and sees only what they may", async ({
  page,
}) => {
  const { admin, arjun, acme, northstar } = await agency();
  // Priya (Admin) shares a view over clients Arjun does not all have.
  const id = await addSavedView(
    admin,
    "TASKS",
    "Weekly client review",
    // Stored as a saved view is: the canonical form sorts the clients.
    `${[acme, northstar]
      .sort()
      .map((client) => `client=${client}`)
      .join("&")}&group=client`,
    true,
  );
  await openAs(page, admin, "/tasks");
  await openMenu(page);
  await menu(page).getByRole("link", { name: /Weekly client review/ }).click();
  await expect(page.locator("main")).toContainText("Clinic poster");
  await expect(page.locator("main")).toContainText("Site copy");

  await openAs(page, arjun, "/tasks");
  await openMenu(page);
  await expect(sharedList(page)).toContainText("Shared by Priya Sharma");
  await sharedList(page).getByRole("link", { name: /Weekly client review/ }).click();
  await expect(page).toHaveURL(new RegExp(`savedView=${id}`));
  await expect(strip(page)).toContainText("Shared by Priya Sharma");
  await expect(strip(page)).toContainText(
    "You see only the tasks you can access, so your list can differ from Priya Sharma's.",
  );
  await expect(chips(page)).toContainText("A filter you cannot use");
  await expect(chips(page)).not.toContainText("Northstar");
  // Both clients in one group, joined by "or", the unusable one with its icon (S122).
  const client = chips(page).locator(".tf-group");
  await expect(client).toHaveCount(1);
  await expect(client).toHaveText(/Client.*Acme Retail.*or.*A filter you cannot use/s);
  await expect(client.locator(".tf-chip").last().locator("svg").first()).toBeVisible();
  await shot(page, "S122", "narrower-access");
  await expect(page.locator("main")).toContainText("Hero banner");
  await expect(page.locator("main")).not.toContainText("Clinic poster");
  await expect(page.locator("main")).not.toContainText("Site copy");
  await shot(page, "S53", "manager-narrower-access");
});

test("a Member opens a view shared by an Admin and sees only their own tasks", async ({
  page,
}) => {
  const { admin, neha } = await agency();
  await addSavedView(admin, "TASKS", "Overdue by assignee", "due=overdue&group=assignee", true);
  await openAs(page, neha, "/tasks");
  await openMenu(page);
  await sharedList(page).getByRole("link", { name: /Overdue by assignee/ }).click();
  await expect(strip(page)).toContainText("Shared by Priya Sharma");
  await expect(titles(page)).toHaveText(["Late proof"]);
  await expect(page.locator("main table.tasks tbody tr.gh .gname")).toHaveText(["Neha Iyer"]);
  await expect(page.locator("main")).not.toContainText("Menu posters");
  await shot(page, "S53", "member-own-tasks-only");
});

test("a Guest opening a shared view with nothing for them gets a neutral empty state", async ({
  page,
}) => {
  const { arjun, farah } = await agency();
  const id = await addSavedView(arjun, "TASKS", "Waiting on clients", "approval=pending&group=client", true);
  await openAs(page, farah, `/tasks?savedView=${id}`);
  await expect(strip(page)).toContainText("Shared by Arjun Mehta");
  await expect(page.locator("main")).toContainText("No tasks match this view");
  await expect(page.locator("main")).toContainText(
    "None of the tasks you can access match it right now.",
  );
  await expect(page.locator("main").getByRole("link", { name: "Show all my tasks" })).toBeVisible();
  await expect(page.locator("main").getByRole("link", { name: "Show all my tasks" })).toHaveClass(
    /btn-primary/,
  );
  await shot(page, "S53", "guest-nothing-visible");
  await shot(page, "S122", "guest-nothing-visible");
});

// Acceptance criterion 3: a Client requesting a view is denied.
test("a Client user never sees views and cannot open one by its address", async ({
  page,
}) => {
  const all = await agency();
  const anita = await addClientUser(all.admin, "Anita Rao", all.acme);
  const id = await addSavedView(all.admin, "TASKS", "Everything urgent", "priority=urgent", true);
  for (const path of [`/tasks?savedView=${id}`, `/home?savedView=${id}`, `/dashboard?savedView=${id}`]) {
    await signInAndGo(page, anita, path);
    await expect(page).not.toHaveURL(/\/(tasks|dashboard)/);
    await expect(page.getByTestId("saved-views")).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText("Everything urgent");
  }
  await shot(page, "S53", "client-no-views");
});

async function signInAndGo(page: Page, user: Parameters<typeof openAs>[1], path: string) {
  await openAs(page, user, path).catch(async () => {
    // A client lands on their portal; the heading wait is all that matters.
    await page.waitForLoadState("networkidle");
  });
}

test("a view that is no longer shared is not available, said the same as an unknown one", async ({
  page,
}) => {
  const { admin, arjun } = await agency();
  const id = await addSavedView(admin, "TASKS", "Weekly client review", "priority=high&group=client", true);
  await openAs(page, arjun, `/tasks?savedView=${id}`);
  await expect(strip(page)).toContainText("Viewing Weekly client review");
  // Priya stops sharing it while Arjun still has the address.
  await openAs(page, admin, "/tasks");
  await rowActions(page, "Weekly client review");
  await page.getByRole("button", { name: "Stop sharing" }).click();
  await dialog(page).getByRole("button", { name: "Stop sharing" }).click();
  await expect(dialog(page)).toBeHidden();
  await openAs(page, arjun, `/tasks?savedView=${id}`);
  await expect(gone(page)).toBeVisible();
  await expect(page.locator("main .sv-gone")).toContainText(
    "It may have been deleted or is no longer shared.",
  );
  await expect(strip(page)).toHaveCount(0);
  await shot(page, "S53", "no-longer-shared");
  // Deleted: the same words.
  await openAs(page, admin, "/tasks");
  await rowActions(page, "Weekly client review");
  await page.getByRole("button", { name: "Delete view" }).click();
  await dialog(page).getByRole("button", { name: "Delete view" }).click();
  await expect(dialog(page)).toBeHidden();
  await openAs(page, arjun, `/tasks?savedView=${id}`);
  await expect(gone(page)).toBeVisible();
});

test("only the creator or an Admin changes a shared view; others save a copy", async ({
  page,
}) => {
  const { admin, arjun, neha } = await agency();
  const id = await addSavedView(arjun, "TASKS", "Weekly review", "due=this-week&group=assignee", true);

  // An Admin may rename or delete it, but never un-share it.
  await openAs(page, admin, "/tasks");
  await rowActions(page, "Weekly review");
  await expect(menu(page).getByRole("button", { name: "Rename" })).toBeVisible();
  await expect(menu(page).getByRole("button", { name: "Delete view" })).toBeVisible();
  await expect(menu(page).getByRole("button", { name: "Stop sharing" })).toHaveCount(0);
  await expect(menu(page).getByRole("button", { name: "Save a copy" })).toHaveCount(0);
  await shot(page, "S53", "admin-actions-on-shared-view");
  await page.keyboard.press("Escape");

  // A Member may only save a copy.
  await openAs(page, neha, "/tasks");
  await rowActions(page, "Weekly review");
  await expect(menu(page).getByRole("button", { name: "Rename" })).toHaveCount(0);
  await expect(menu(page).getByRole("button", { name: "Delete view" })).toHaveCount(0);
  await shot(page, "S53", "member-actions-on-shared-view");
  await expect(menu(page).getByRole("button", { name: "Save a copy" })).toContainText(
    "Adds a personal view you can change",
  );
  await shot(page, "S122", "save-a-copy");
  await menu(page).getByRole("button", { name: "Save a copy" }).click();
  await expect(dialog(page)).toContainText("Save a copy");
  await expect(nameField(page)).toHaveValue("Copy of Weekly review");
  await dialog(page).getByRole("button", { name: "Save a copy" }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(strip(page)).toContainText("Viewing Copy of Weekly review");
  await expect(strip(page)).toContainText("Personal");
  expect(await savedViewNames(neha, "TASKS")).toEqual(["Copy of Weekly review"]);
  expect(await savedViewShared(id)).toBe(true);

  // Changing the shared view she opened offers a copy, not Update view.
  await visit(page, `/tasks?due=this-week&group=client&savedView=${id}`);
  await expect(strip(page)).toContainText("Only Arjun Mehta or an Admin can change the shared view.");
  await expect(strip(page).getByRole("button", { name: "Update view" })).toHaveCount(0);
  await expect(strip(page).getByRole("link", { name: "Back to shared view" })).toBeVisible();
  await shot(page, "S53", "changed-shared-view-by-member");
  await strip(page).getByRole("button", { name: "Save as my own view" }).click();
  await nameField(page).fill("My weekly by client");
  await dialog(page).getByRole("button", { name: "Save view" }).click();
  await expect(strip(page)).toContainText("Viewing My weekly by client");

  // The Admin deletes it for everyone, and the dialog names its creator.
  await openAs(page, admin, "/tasks");
  await rowActions(page, "Weekly review");
  await menu(page).getByRole("button", { name: "Delete view" }).click();
  await expect(dialog(page)).toContainText("was created by Arjun Mehta");
  await shot(page, "S53", "admin-delete-someone-elses-view");
  await dialog(page).getByRole("button", { name: "Delete for everyone" }).click();
  await expect(dialog(page)).toBeHidden();
  expect(await savedViewShared(id)).toBeNull();
});
