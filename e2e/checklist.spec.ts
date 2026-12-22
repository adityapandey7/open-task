// E08 S63: checklists on tasks.
import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addClientUser,
  addMember,
  addProject,
  addTasks,
  openAs,
  shot,
  studio,
  type Member,
} from "./client-work-db";
import { breakServerCalls, holdServerCalls } from "./helpers";

const TITLE = "Homepage banner copy";
/** An item text that makes the read fail under the e2e flag. */
const FORCED_FAILURE = "e2e-force-read-failure";

/** T-1 at GreenLeaf Foods, owned by Neha (a Member); Arjun manages the client. */
async function seeded(options: { shared?: boolean } = {}) {
  const all = await studio();
  const { admin, greenleaf } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const dev = await addMember(admin, "Dev Patel", "MEMBER");
  const farah = await addMember(admin, "Farah Khan", "GUEST");
  const project = await addProject(admin, greenleaf, "Winter campaign");
  await addTasks(admin, [
    {
      title: TITLE,
      description: "Short, friendly copy for the winter sale banner.",
      owner: neha,
      clientId: greenleaf,
      projectId: project,
      status: "In progress",
      priority: "HIGH",
      due: "2026-12-24",
      visibility: options.shared ? "SHARED" : "INTERNAL",
    },
  ]);
  return { ...all, neha, dev, farah };
}

async function taskId(admin: Member, number = 1) {
  const [row] = await query<{ id: string }>(
    "SELECT id FROM tasks WHERE workspace_id = $1 AND number = $2",
    [admin.workspaceId, number],
  );
  return row.id;
}

/** Items straight into the database, in this order. */
async function seedItems(
  admin: Member,
  items: (string | { text: string; done: boolean })[],
  number = 1,
) {
  const task = await taskId(admin, number);
  for (const [index, item] of items.entries()) {
    const { text, done } =
      typeof item === "string" ? { text: item, done: false } : item;
    await query(
      `INSERT INTO checklist_items (id, workspace_id, task_id, text, done, position, done_at)
       VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $5 THEN now() ELSE NULL END)`,
      [randomUUID(), admin.workspaceId, task, text, done, index + 1],
    );
  }
}

const panel = (page: Page) => page.locator("main section.cl");
const item = (page: Page, text: string) =>
  panel(page).locator("li.cli").filter({ hasText: text });
const box = (page: Page, text: string) =>
  panel(page).getByRole("checkbox", { name: text, exact: true });
const summary = (page: Page) => panel(page).locator(".clsum");
const bar = (page: Page) => panel(page).getByRole("progressbar");
const field = (page: Page) => panel(page).getByLabel("Add a checklist item");
const add = (page: Page) =>
  panel(page)
    .locator("form.cladd")
    .getByRole("button", { name: /^(Add item|Adding\.\.\.|Try again)$/ });
const said = (page: Page, text: string | RegExp) =>
  panel(page).getByRole("status").filter({ hasText: text });
const edit = (page: Page, text: string) =>
  panel(page).getByRole("button", { name: `Edit: ${text}`, exact: true });
const remove = (page: Page, text: string) =>
  panel(page).getByRole("button", { name: `Remove: ${text}`, exact: true });

async function addItem(page: Page, text: string) {
  await field(page).fill(text);
  await field(page).press("Enter");
  await expect(item(page, text)).toBeVisible();
}

const longText = (n: number) => "x".repeat(n);

// Criterion 1: adding, ticking and removing update the progress.
test("an owner adds, ticks, edits and removes steps and the progress follows", async ({
  page,
}) => {
  const { admin, neha } = await seeded();
  const before = async () => ({
    notifications: (
      await query<{ n: string }>(
        "SELECT count(*)::text AS n FROM notifications WHERE workspace_id = $1",
        [admin.workspaceId],
      )
    )[0].n,
    emails: (
      await query<{ n: string }>(
        "SELECT count(*)::text AS n FROM outbound_emails WHERE workspace_id = $1",
        [admin.workspaceId],
      )
    )[0].n,
  });
  const quiet = await before();

  await openAs(page, neha, "/tasks/T-1");
  await expect(panel(page).getByRole("heading", { name: "Checklist" })).toBeVisible();
  await expect(panel(page)).toContainText("No checklist yet.");
  await expect(summary(page)).toHaveCount(0);
  await expect(bar(page)).toHaveCount(0);
  await shot(page, "S63", "s1-empty");

  // Enter adds, and focus stays in the field for the next step.
  await addItem(page, "Confirm the headline");
  await expect(summary(page)).toHaveText("0 of 1 done");
  await expect(said(page, "Added: Confirm the headline. 0 of 1 done.")).toBeVisible();
  await expect(field(page)).toBeFocused();
  await addItem(page, "Draft three banner variants");
  await field(page).fill("Send the draft to Acme");
  await add(page).click();
  await expect(item(page, "Send the draft to Acme")).toBeVisible();
  await expect(summary(page)).toHaveText("0 of 3 done");
  await expect(bar(page)).toHaveAttribute("aria-valuemax", "3");
  await expect(bar(page)).toHaveAttribute("aria-valuenow", "0");
  await expect(
    panel(page).locator("li.cli .cltext"),
  ).toHaveText([
    "Confirm the headline",
    "Draft three banner variants",
    "Send the draft to Acme",
  ]);

  await box(page, "Confirm the headline").check();
  await expect(summary(page)).toHaveText("1 of 3 done");
  await expect(said(page, "Ticked: Confirm the headline. 1 of 3 done.")).toBeVisible();
  await expect(item(page, "Confirm the headline")).toHaveClass(/done/);
  await expect(bar(page)).toHaveAttribute("aria-valuenow", "1");
  await box(page, "Draft three banner variants").check();
  await expect(summary(page)).toHaveText("2 of 3 done");
  await expect(panel(page).getByText("Saving...")).toHaveCount(0);
  await shot(page, "S63", "s2-default");

  // It was saved: a new load shows the same.
  await page.reload();
  await expect(summary(page)).toHaveText("2 of 3 done");
  await expect(box(page, "Confirm the headline")).toBeChecked();
  await expect(box(page, "Send the draft to Acme")).not.toBeChecked();

  // Unticking works in reverse.
  await box(page, "Draft three banner variants").uncheck();
  await expect(summary(page)).toHaveText("1 of 3 done");
  await expect(said(page, "Unticked: Draft three banner variants. 1 of 3 done.")).toBeVisible();

  // The last tick: "All 3 done", and the task and everyone else are left alone.
  await box(page, "Draft three banner variants").check();
  await box(page, "Send the draft to Acme").check();
  await expect(summary(page)).toHaveText("All 3 done");
  await expect(bar(page)).toHaveAttribute("aria-valuenow", "3");
  await expect(page.locator("main .phead")).toContainText("In progress");
  await expect(panel(page).getByText("Saving...")).toHaveCount(0);
  await shot(page, "S63", "s3-all-done");

  // Edit in place: Enter saves, Esc cancels, focus goes back to Edit.
  await edit(page, "Send the draft to Acme").click();
  const editor = panel(page).getByLabel("Item text");
  await expect(editor).toBeFocused();
  await expect(panel(page)).toContainText("Enter saves. Esc cancels.");
  await expect(panel(page).getByRole("button", { name: "Save" })).toBeVisible();
  await expect(panel(page).getByRole("button", { name: "Cancel" })).toBeVisible();
  await shot(page, "S63", "s7-edit-text");
  await editor.fill("Something else");
  await editor.press("Escape");
  await expect(item(page, "Send the draft to Acme")).toBeVisible();
  await expect(edit(page, "Send the draft to Acme")).toBeFocused();
  await edit(page, "Send the draft to Acme").click();
  await panel(page).getByLabel("Item text").fill("Send the final draft to Acme");
  await panel(page).getByLabel("Item text").press("Enter");
  await expect(item(page, "Send the final draft to Acme")).toBeVisible();
  await expect(box(page, "Send the final draft to Acme")).toBeChecked();
  await expect(edit(page, "Send the final draft to Acme")).toBeFocused();
  await edit(page, "Send the final draft to Acme").click();
  await panel(page).getByLabel("Item text").fill("Send the draft to Acme");
  await panel(page).getByRole("button", { name: "Save" }).click();
  await expect(item(page, "Send the draft to Acme")).toBeVisible();

  // Remove at once, with Undo; no dialog.
  await remove(page, "Draft three banner variants").click();
  await expect(item(page, "Draft three banner variants")).toHaveCount(0);
  await expect(summary(page)).toHaveText("All 2 done");
  const undo = said(page, "Removed: Draft three banner variants");
  await expect(undo).toBeVisible();
  await expect(box(page, "Send the draft to Acme")).toBeFocused();
  await shot(page, "S63", "s8-remove");
  await undo.getByRole("button", { name: "Undo" }).click();
  await expect(summary(page)).toHaveText("All 3 done");
  await expect(
    panel(page).locator("li.cli .cltext"),
  ).toHaveText([
    "Confirm the headline",
    "Draft three banner variants",
    "Send the draft to Acme",
  ]);
  await expect(box(page, "Draft three banner variants")).toBeFocused();
  await expect(box(page, "Draft three banner variants")).toBeChecked();

  // The task, its status and the people around it were not touched.
  expect(await before()).toEqual(quiet);
  const [task] = await query<{ version: number; status: string }>(
    `SELECT t.version, s.name::text AS status FROM tasks t
     JOIN task_statuses s ON s.workspace_id = t.workspace_id AND s.id = t.status_id
     WHERE t.workspace_id = $1 AND t.number = 1`,
    [admin.workspaceId],
  );
  expect(task).toEqual({ version: 0, status: "In progress" });
});

test("a removed step is offered back for ten seconds, then the line goes", async ({
  page,
}) => {
  const { admin, neha } = await seeded();
  await seedItems(admin, ["One", "Two"]);
  await page.clock.install();
  await openAs(page, neha, "/tasks/T-1");
  await remove(page, "One").click();
  await expect(said(page, "Removed: One")).toBeVisible();
  await page.clock.runFor(9_000);
  await expect(said(page, "Removed: One")).toBeVisible();
  await page.clock.runFor(2_000);
  await expect(said(page, "Removed: One")).toHaveCount(0);
  await expect(item(page, "One")).toHaveCount(0);

  // The last item goes: focus moves to the add field.
  await remove(page, "Two").click();
  await expect(field(page)).toBeFocused();
  await expect(panel(page)).toContainText("No checklist yet.");
});

test("the changes are written to the task's history", async ({ page }) => {
  const { neha } = await seeded();
  await openAs(page, neha, "/tasks/T-1");
  await addItem(page, "Send the draft");
  await box(page, "Send the draft").check();
  await expect(summary(page)).toHaveText("All 1 done");
  await page.reload();
  await page.getByRole("tab", { name: "History" }).click();
  const history = page.locator("main section[aria-label='History']");
  await expect(history).toContainText("added checklist item Send the draft");
  await expect(history).toContainText("ticked Send the draft on the checklist");
  // Open already, it shows the next change without a reload (S127).
  await addItem(page, "Call the printer");
  await expect(history).toContainText("added checklist item Call the printer");
});

test("an Admin and the client's Manager can change the checklist too", async ({
  page,
}) => {
  const { admin, arjun } = await seeded();
  await seedItems(admin, ["One", "Two"]);
  for (const who of [admin, arjun]) {
    await openAs(page, who, "/tasks/T-1");
    await expect(field(page)).toBeVisible();
    await expect(edit(page, "One")).toBeVisible();
    await expect(box(page, "One")).toBeEnabled();
  }
});

// Criterion 2: a Client never sees it.
test("a Client sees no checklist on a shared task, not even its heading", async ({
  page,
}) => {
  const { admin, greenleaf } = await seeded({ shared: true });
  const clientUser = await addClientUser(admin, "Dana Fernandes", greenleaf);
  const secret = `Secret step ${randomUUID().slice(0, 12)}`;
  await seedItems(admin, [secret, { text: "Another", done: true }]);
  await openAs(page, clientUser, "/portal/tasks/T-1");
  await expect(page.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Description" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Checklist" })).toHaveCount(0);
  await expect(page.locator("main section.cl")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText(secret);
  await expect(page.locator("main")).not.toContainText("Checklist");
  await expect(page.locator("main")).not.toContainText("0 of");
  await shot(page, "S63", "s15-client-view");
});

test("the staff list shows a 2/5 chip, green when all are ticked, and none without a checklist", async ({
  page,
}) => {
  const { admin, neha, greenleaf } = await seeded();
  await addTasks(admin, [
    { title: "Winter newsletter draft", owner: neha, clientId: greenleaf },
    { title: "Product photo shortlist", owner: neha, clientId: greenleaf },
  ]);
  await seedItems(admin, [
    { text: "a", done: true },
    { text: "b", done: true },
    "c",
    "d",
    "e",
  ]);
  await seedItems(
    admin,
    [
      { text: "a", done: true },
      { text: "b", done: true },
    ],
    2,
  );
  await openAs(page, admin, "/tasks");
  const rowOf = (title: string) =>
    page
      .locator("main table.tasks tbody tr")
      .filter({ visible: true })
      .filter({ hasText: title });
  const partial = rowOf(TITLE).getByRole("img", { name: "Checklist: 2 of 5 done" });
  await expect(partial).toHaveText("2/5");
  await expect(partial).not.toHaveClass(/all/);
  const all = rowOf("Winter newsletter draft").getByRole("img", {
    name: "Checklist: all 2 done",
  });
  await expect(all).toHaveText("2/2");
  await expect(all).toHaveClass(/all/);
  await expect(rowOf("Product photo shortlist")).toBeVisible();
  await expect(
    rowOf("Product photo shortlist").getByRole("img", { name: /Checklist/ }),
  ).toHaveCount(0);
  await expect(rowOf("Product photo shortlist")).not.toContainText("0/0");
  // The row still opens the task.
  await rowOf(TITLE).getByRole("link", { name: TITLE }).click();
  await expect(page.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();
});

test("a task list screenshot with the chip", async ({ page }) => {
  const { admin, greenleaf, neha } = await seeded();
  await addTasks(admin, [
    { title: "Winter newsletter draft", owner: neha, clientId: greenleaf },
  ]);
  await seedItems(admin, [{ text: "a", done: true }, "b"]);
  await seedItems(admin, [{ text: "a", done: true }], 2);
  await openAs(page, admin, "/tasks");
  await expect(
    page.getByRole("img", { name: "Checklist: 1 of 2 done" }).filter({ visible: true }),
  ).toBeVisible();
  await shot(page, "S63", "s16-list-row");
});

// A person who can see the task but not change it.
test("a Guest who only watches sees the list read-only, with 'Done:' and 'Not done:'", async ({
  page,
}) => {
  const { admin, farah, dev } = await seeded();
  await seedItems(admin, [
    { text: "Confirm the headline", done: true },
    "Check the copy",
  ]);
  const task = await taskId(admin);
  for (const watcher of [farah, dev]) {
    await query(
      `INSERT INTO task_watchers (id, workspace_id, task_id, membership_id)
       VALUES ($1, $2, $3, $4)`,
      [randomUUID(), admin.workspaceId, task, watcher.membershipId],
    );
  }
  for (const watcher of [farah, dev]) {
    await openAs(page, watcher, "/tasks/T-1");
    await expect(summary(page)).toHaveText("1 of 2 done");
    await expect(bar(page)).toHaveAttribute("aria-valuenow", "1");
    await expect(panel(page).getByRole("checkbox")).toHaveCount(0);
    await expect(panel(page).getByRole("button")).toHaveCount(0);
    await expect(panel(page).getByLabel("Add a checklist item")).toHaveCount(0);
    await expect(panel(page).locator("li.cli").first()).toContainText(
      "Done: Confirm the headline",
    );
    await expect(panel(page).locator("li.cli").nth(1)).toContainText(
      "Not done: Check the copy",
    );
    await expect(panel(page)).toContainText(
      "You can see this checklist but not change it. Ask the task owner or a Manager.",
    );
  }
  await shot(page, "S63", "s14-read-only");
});

test("a read-only viewer of a task with no checklist sees only 'No checklist yet.'", async ({
  page,
}) => {
  const { admin, farah } = await seeded();
  await query(
    `INSERT INTO task_watchers (id, workspace_id, task_id, membership_id)
     VALUES ($1, $2, $3, $4)`,
    [randomUUID(), admin.workspaceId, await taskId(admin), farah.membershipId],
  );
  await openAs(page, farah, "/tasks/T-1");
  await expect(panel(page)).toContainText("No checklist yet.");
  await expect(panel(page)).not.toContainText("Add the steps");
  await expect(panel(page).getByRole("textbox")).toHaveCount(0);
});

test("an empty or too long step is refused with a message, and nothing is added", async ({
  page,
}) => {
  const { admin, neha } = await seeded();
  await seedItems(admin, [{ text: "Draft three banner variants", done: true }, "Update the live banner"]);
  await openAs(page, neha, "/tasks/T-1");

  await add(page).click();
  const empty = panel(page).getByRole("alert").filter({
    hasText: "Type the step to add, then press Add item.",
  });
  await expect(empty).toBeVisible();
  await expect(field(page)).toHaveAttribute("aria-invalid", "true");
  await field(page).fill("   ");
  await add(page).click();
  await expect(empty).toBeVisible();
  await shot(page, "S63", "s5a-empty");

  // The counter starts at 160 characters.
  await field(page).fill(longText(159));
  await expect(panel(page).locator(".cnt")).toHaveCount(0);
  await field(page).fill(longText(160));
  await expect(panel(page).locator(".cnt")).toHaveText("160 of 200");
  await expect(panel(page).locator(".cnt")).not.toHaveClass(/over/);

  await field(page).fill(longText(231));
  const error = panel(page).getByRole("alert").filter({
    hasText: "Too long. Remove 31 characters.",
  });
  await expect(error).toBeVisible();
  const count = panel(page).locator(".cnt");
  await expect(count).toHaveText("231 of 200");
  await expect(count).toHaveClass(/over/);
  await expect(add(page)).toHaveAttribute("aria-disabled", "true");
  // Not tight against the counter: beside it with a gap, or apart on its own line.
  const a = (await error.boundingBox())!;
  const b = (await count.boundingBox())!;
  const beside = b.x - (a.x + a.width) >= 8;
  const below = b.y >= a.y + a.height + 2 || a.y >= b.y + b.height + 2;
  expect(beside || below, JSON.stringify({ a, b })).toBe(true);
  await shot(page, "S63", "s5b-too-long");
  // Playwright will not click what says it is disabled; a real click does nothing.
  await add(page).click({ force: true });
  await expect(panel(page).locator("li.cli")).toHaveCount(2);

  // 200 is fine.
  await field(page).fill(longText(200));
  await add(page).click();
  await expect(panel(page).locator("li.cli")).toHaveCount(3);

  // Editing has the same checks.
  await edit(page, "Update the live banner").click();
  await panel(page).getByLabel("Item text").fill("");
  await panel(page).getByRole("button", { name: "Save" }).click();
  await expect(
    panel(page).getByRole("alert").filter({
      hasText: "The step cannot be empty. Type it, or Cancel to keep the old text.",
    }),
  ).toBeVisible();
  await panel(page).getByLabel("Item text").fill(longText(201));
  await expect(
    panel(page).getByRole("alert").filter({ hasText: "Too long. Remove 1 character." }),
  ).toBeVisible();
  await panel(page).getByRole("button", { name: "Cancel" }).click();
  await expect(item(page, "Update the live banner")).toBeVisible();
});

test("the list stops at 50 steps: a hint from 45, then a 'full' message instead of the field", async ({
  page,
}) => {
  const { admin, neha } = await seeded();
  const items = Array.from({ length: 47 }, (_, n) => `Step ${n + 1}`);
  await seedItems(admin, items);
  await openAs(page, neha, "/tasks/T-1");
  await expect(summary(page)).toHaveText("0 of 47 done");
  await expect(panel(page)).toContainText("3 more items fit (47 of 50 used).");
  await shot(page, "S63", "s10a-hint");
  for (const text of ["Step 48", "Step 49", "Step 50"]) await addItem(page, text);
  const full = panel(page).getByRole("status").filter({
    hasText: "This checklist is full (50 items).",
  });
  await expect(full).toBeVisible();
  await expect(full).toContainText("move later steps into subtasks");
  await expect(field(page)).toHaveCount(0);
  await expect(summary(page)).toHaveText("0 of 50 done");
  await box(page, "Step 50").check();
  await expect(summary(page)).toHaveText("1 of 50 done");
  await shot(page, "S63", "s10b-full");

  // Removing one makes room again.
  await remove(page, "Step 1").click();
  await expect(field(page)).toBeVisible();
  await expect(panel(page)).toContainText("1 more item fits (49 of 50 used).");
});

test("long text wraps and keeps the buttons on the row", async ({ page }) => {
  const { admin, neha } = await seeded();
  const text =
    "Check the banner copy against the Acme brand voice guide, the legal disclaimer, the regional pricing note and the alt text, then log differences in https://brightlane.example/acme/review/banner-v3";
  await seedItems(admin, ["Short one", text]);
  await openAs(page, neha, "/tasks/T-1");
  const row = item(page, "Check the banner copy");
  await expect(row).toBeVisible();
  const rowBox = (await row.boundingBox())!;
  const editBox = (await row.getByRole("button", { name: /^Edit:/ }).boundingBox())!;
  expect(editBox.x + editBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 1);
  await shot(page, "S63", "s9-long-text");
});

test("a failed tick is put back, with a row message and Try again and Dismiss", async ({
  page,
}) => {
  const { admin, neha } = await seeded();
  await seedItems(admin, [{ text: "Draft three banner variants", done: true }, "Check the copy", "Send the draft"]);
  await openAs(page, neha, "/tasks/T-1");
  await expect(summary(page)).toHaveText("1 of 3 done");

  const restore = await breakServerCalls(page);
  // A click, not check(): the box is put back so fast that check() sees no change.
  await box(page, "Check the copy").click();
  const failed = item(page, "Check the copy");
  await expect(
    failed.getByRole("alert").filter({ hasText: "Could not tick this item. Nothing was changed." }),
  ).toBeVisible();
  // The box is back to what is saved, and the count is right.
  await expect(box(page, "Check the copy")).not.toBeChecked();
  await expect(summary(page)).toHaveText("1 of 3 done");
  await expect(
    panel(page).getByRole("alert").filter({ hasText: "1 change was not saved." }),
  ).toBeVisible();
  await shot(page, "S63", "s11a-tick-failed");

  // Try again can fail the same way.
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(failed.getByRole("alert")).toContainText("Could not tick this item.");

  // Then the connection is back.
  await restore();
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(box(page, "Check the copy")).toBeChecked();
  await expect(summary(page)).toHaveText("2 of 3 done");
  await expect(
    panel(page).getByRole("alert").filter({ hasText: "was not saved" }),
  ).toHaveCount(0);

  // Dismiss clears the message and leaves the saved state.
  const again = await breakServerCalls(page);
  await box(page, "Send the draft").click();
  await expect(item(page, "Send the draft").getByRole("alert")).toBeVisible();
  await item(page, "Send the draft").getByRole("button", { name: "Dismiss" }).click();
  await expect(item(page, "Send the draft").getByRole("alert")).toHaveCount(0);
  await expect(box(page, "Send the draft")).not.toBeChecked();
  await again();
});

test("a failed add keeps the text and offers Try again; a failed remove keeps the row", async ({
  page,
}) => {
  const { admin, neha } = await seeded();
  await seedItems(admin, ["Draft three banner variants", "Update the live banner"]);
  await openAs(page, neha, "/tasks/T-1");

  const restore = await breakServerCalls(page);
  await field(page).fill("Ask Rohan to approve the final banner");
  await add(page).click();
  await expect(
    panel(page).getByRole("alert").filter({ hasText: "We could not save that. Please try again." }),
  ).toBeVisible();
  await expect(field(page)).toHaveValue("Ask Rohan to approve the final banner");
  await expect(add(page)).toHaveText("Try again");
  await expect(summary(page)).toHaveText("0 of 2 done");
  await shot(page, "S63", "s11b-add-failed");

  await remove(page, "Update the live banner").click();
  const row = item(page, "Update the live banner");
  await expect(row).toBeVisible();
  await expect(row.getByRole("alert")).toContainText("Could not remove this item. Nothing was changed.");
  await restore();

  await add(page).click();
  await expect(item(page, "Ask Rohan to approve the final banner")).toBeVisible();
  await row.getByRole("button", { name: "Try again" }).click();
  await expect(item(page, "Update the live banner")).toHaveCount(0);
  await expect(summary(page)).toHaveText("0 of 2 done");
});

test("the panel shows a saving state while a tick is on its way, and Adding... while an add is", async ({
  page,
}) => {
  const { admin, neha } = await seeded();
  await seedItems(admin, [{ text: "Draft three banner variants", done: true }, "Check the copy"]);
  await openAs(page, neha, "/tasks/T-1");
  const release = await holdServerCalls(page);
  await box(page, "Check the copy").check();
  // Ahead of the server: the box and the count change at once.
  await expect(summary(page)).toHaveText("All 2 done");
  await expect(item(page, "Check the copy").getByText("Saving...")).toBeVisible();
  await shot(page, "S63", "s6a-saving");
  release();
  await expect(item(page, "Check the copy").getByText("Saving...")).toHaveCount(0);
  await expect(said(page, "Ticked: Check the copy. All 2 done.")).toBeVisible();
  await page.unroute("**/*");

  const again = await holdServerCalls(page);
  await field(page).fill("Ask Rohan to approve the final banner");
  await add(page).click();
  await expect(add(page)).toHaveText("Adding...");
  await expect(add(page)).toBeDisabled();
  await expect(field(page)).toHaveValue("Ask Rohan to approve the final banner");
  await expect(panel(page)).toHaveAttribute("aria-busy", "true");
  // The list is not changed until the server answers.
  await expect(panel(page).locator("li.cli")).toHaveCount(2);
  await shot(page, "S63", "s4b-adding");
  again();
  await expect(item(page, "Ask Rohan to approve the final banner")).toBeVisible();
  await expect(
    said(page, "Added: Ask Rohan to approve the final banner. 2 of 3 done."),
  ).toBeVisible();
  await expect(field(page)).toHaveValue("");
  await shot(page, "S63", "s4c-added");
});

test("the checklist loads apart: when it cannot load, the task works and Retry brings it back", async ({
  page,
}) => {
  const { admin, neha } = await seeded();
  await seedItems(admin, ["Draft three banner variants", FORCED_FAILURE]);
  await openAs(page, neha, "/tasks/T-1");
  await expect(page.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Description" })).toBeVisible();
  const failed = panel(page).getByRole("alert").filter({
    hasText: "We could not load the checklist.",
  });
  await expect(failed).toBeVisible();
  await expect(failed).toContainText("The rest of the task is not affected.");
  await expect(summary(page)).toHaveCount(0);
  await shot(page, "S63", "s12-load-failed");

  // Retry while still broken: the same message comes back.
  await failed.getByRole("button", { name: "Retry" }).click();
  await expect(failed).toBeVisible();

  // Fixed: Retry shows the list, held first to see the loading state.
  await query(
    "DELETE FROM checklist_items WHERE workspace_id = $1 AND text = $2",
    [admin.workspaceId, FORCED_FAILURE],
  );
  const release = await holdServerCalls(page);
  await failed.getByRole("button", { name: "Retry" }).click();
  await expect(panel(page).getByText("Loading checklist...")).toBeVisible();
  await expect(panel(page)).toHaveAttribute("aria-busy", "true");
  await shot(page, "S63", "s13-loading");
  release();
  await expect(item(page, "Draft three banner variants")).toBeVisible();
  await expect(summary(page)).toHaveText("0 of 1 done");
});

test("a step removed by someone else while it is on screen is told, not guessed", async ({
  page,
}) => {
  const { admin, neha } = await seeded();
  await seedItems(admin, ["Keep", "Gone soon"]);
  await openAs(page, neha, "/tasks/T-1");
  await query("DELETE FROM checklist_items WHERE workspace_id = $1 AND text = 'Gone soon'", [
    admin.workspaceId,
  ]);
  await box(page, "Gone soon").check();
  await expect(item(page, "Gone soon")).toHaveCount(0);
  await expect(
    panel(page).getByRole("alert").filter({ hasText: "That item was removed by someone else." }),
  ).toBeVisible();
  await expect(summary(page)).toHaveText("0 of 1 done");
});

test("every control has a name and a 44px target, and the keyboard reaches them in order", async ({
  page,
}) => {
  const { admin, neha } = await seeded();
  await seedItems(admin, [{ text: "Draft three banner variants", done: true }, "Check the copy", "Send the draft"]);
  await openAs(page, neha, "/tasks/T-1");

  const size = async (locator: Locator) => (await locator.boundingBox())!;
  for (const text of ["Draft three banner variants", "Check the copy", "Send the draft"]) {
    const row = item(page, text);
    expect((await size(row.locator("label.clcheck"))).height).toBeGreaterThanOrEqual(44);
    const editBox = await size(edit(page, text));
    const removeBox = await size(remove(page, text));
    for (const target of [editBox, removeBox]) {
      expect(target.width).toBeGreaterThanOrEqual(44);
      expect(target.height).toBeGreaterThanOrEqual(44);
    }
  }
  expect((await size(add(page))).height).toBeGreaterThanOrEqual(44);
  expect((await size(field(page))).height).toBeGreaterThanOrEqual(44);

  // Checkbox, then its Edit, then its Remove, then the next checkbox.
  await box(page, "Check the copy").focus();
  await page.keyboard.press("Space");
  await expect(box(page, "Check the copy")).toBeChecked();
  await page.keyboard.press("Tab");
  await expect(edit(page, "Check the copy")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(remove(page, "Check the copy")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(box(page, "Send the draft")).toBeFocused();
  await shot(page, "S63", "s18-keyboard");

  // Remove by keyboard: focus moves to the next item's checkbox.
  await remove(page, "Check the copy").focus();
  await page.keyboard.press("Enter");
  await expect(item(page, "Check the copy")).toHaveCount(0);
  await expect(box(page, "Send the draft")).toBeFocused();
  // Undo by keyboard puts it back, and focus goes to its box.
  await said(page, "Removed: Check the copy").getByRole("button", { name: "Undo" }).focus();
  await page.keyboard.press("Enter");
  await expect(box(page, "Check the copy")).toBeFocused();
});
