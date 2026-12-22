// E08 S64: subtasks on tasks. One test per acceptance criterion (adding a
// subtask with its own owner, status and due date; a subtask's own page; the
// warning before completing a parent with open subtasks, on the task page and in
// My Work; the board, bulk edit and the edit form refusing it; the client portal
// showing Shared subtasks only) plus the panel's states: load failed, saving,
// failed save with retry, and the read-only view.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { addDays, localToday } from "../src/lib/work-day.ts";
import { query } from "./auth-db";
import {
  addClientUser,
  addMember,
  addTasks,
  openAs,
  shot,
  studio,
  type Member,
} from "./client-work-db";
import { breakServerCalls, holdServerCalls, isNarrow } from "./helpers";

const today = localToday(new Date());
const iso = (offset: number) =>
  addDays(today, offset).toISOString().slice(0, 10);

const PARENT = "Winter campaign launch";
/** A subtask title that makes the read fail under the e2e flag. */
const FORCED_FAILURE = "e2e-force-read-failure";

/** T-1 at GreenLeaf Foods, owned by Neha (a Member); Arjun manages the client. */
async function seeded(
  options: { subtasks?: "none" | "mixed"; shared?: boolean } = {},
) {
  const all = await studio();
  const { admin, greenleaf } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const dev = await addMember(admin, "Dev Patel", "MEMBER");
  const [parent] = await addTasks(admin, [
    {
      title: PARENT,
      owner: neha,
      clientId: greenleaf,
      status: "In progress",
      due: iso(0),
      visibility: options.shared ? "SHARED" : "INTERNAL",
    },
  ]);
  const keys: string[] = [];
  if (options.subtasks === "mixed") {
    keys.push(
      ...(await addTasks(admin, [
        {
          title: "Write the headline",
          owner: neha,
          clientId: greenleaf,
          status: "Completed",
          due: iso(-1),
          parent,
        },
        {
          title: "Design three banner variants for the homepage hero",
          owner: dev,
          clientId: greenleaf,
          status: "In progress",
          due: iso(0),
          parent,
        },
        {
          title: "Schedule the social posts",
          owner: neha,
          clientId: greenleaf,
          status: "Not started",
          due: iso(3),
          parent,
        },
      ])),
    );
  }
  return { ...all, neha, dev, parent, keys };
}

const panel = (page: Page) => page.locator("main section.sp");
const form = (page: Page) => panel(page).locator("form.subform");
const submit = (page: Page) =>
  form(page).getByRole("button", { name: /^(Add subtask|Adding\.\.\.)$/ });
const statusButton = (page: Page, key: string) =>
  page
    .locator("main")
    .getByRole("button", { name: new RegExp(`^${key}\\. Status: `) });
const item = (page: Page, name: string) =>
  page.getByRole("menuitemradio", { name, exact: true });
const completeDialog = (page: Page, key: string, open: number) =>
  page.getByRole("dialog", {
    name: `Complete ${key} with ${open} open ${open === 1 ? "subtask" : "subtasks"}?`,
  });

async function stored(admin: Member, key: string) {
  const [row] = await query<{
    status: string;
    parent: string | null;
    owner: string;
    due: string | null;
    visibility: string;
    client: string | null;
  }>(
    `SELECT s.name::text AS status,
            (SELECT 'T-' || p.number FROM tasks p
              WHERE p.workspace_id = t.workspace_id AND p.id = t.parent_id) AS parent,
            u.name AS owner, to_char(t.due_date, 'YYYY-MM-DD') AS due,
            t.visibility::text AS visibility, c.name AS client
       FROM tasks t
       JOIN task_statuses s ON s.workspace_id = t.workspace_id AND s.id = t.status_id
       JOIN memberships m ON m.id = t.owner_id
       JOIN users u ON u.id = m.user_id
       LEFT JOIN client_companies c ON c.workspace_id = t.workspace_id AND c.id = t.client_id
      WHERE t.workspace_id = $1 AND t.number = $2`,
    [admin.workspaceId, Number(key.slice(2))],
  );
  return row;
}

// Criterion 1: a subtask has its own owner, status and due date, and the
// parent shows how many are done.
test("a Manager adds a subtask with its own owner, status and due date", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { admin, arjun, dev, parent } = await seeded();
  await openAs(page, arjun, `/tasks/${parent}`);
  await expect(panel(page).getByRole("heading", { name: /^Subtasks/ })).toBeVisible();
  await expect(panel(page).getByRole("heading", { name: "No subtasks" })).toBeVisible();
  await expect(panel(page).getByRole("progressbar")).toHaveCount(0);
  await shot(page, "S64", "empty");

  await panel(page).getByRole("button", { name: "Add subtask" }).click();
  await expect(form(page)).toBeVisible();
  await expect(form(page).getByLabel("Title")).toBeFocused();
  await expect(form(page)).toContainText(`New subtask of ${parent}`);
  // Nothing typed: the problem is told, and nothing is saved.
  await submit(page).click();
  await expect(form(page).getByText("Enter a title for the subtask.")).toBeVisible();
  await expect(form(page).getByLabel("Title")).toHaveAttribute("aria-invalid", "true");
  await shot(page, "S64", "add-errors");

  await form(page).getByLabel("Title").fill("Write the welcome email");
  await form(page).getByLabel("Owner").selectOption({ label: "Dev Patel" });
  await form(page).getByLabel("Status").selectOption({ label: "In progress" });
  await form(page).getByLabel(/^Due date/).fill(iso(5));
  // The parent is Internal: the subtask cannot be shared, and it says why.
  await expect(form(page).getByLabel(/^Shared with client/)).toBeDisabled();
  await expect(form(page)).toContainText(`the parent task ${parent} is Internal`);
  await shot(page, "S64", "add-internal-parent");
  await submit(page).click();

  await expect(panel(page).getByText(/^Subtask T-\d+ added to T-1$/)).toBeVisible();
  const row = panel(page).locator("li.subrow").filter({ hasText: "Write the welcome email" });
  await expect(row).toBeVisible();
  await expect(row).toHaveClass(/flash/);
  await expect(row).toContainText("Dev Patel");
  await expect(row).toContainText("Internal");
  await expect(panel(page).getByText("0 of 1 done")).toBeVisible();
  await expect(panel(page).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
  await expect(panel(page).getByRole("button", { name: "Add subtask" })).toBeFocused();
  await shot(page, "S64", "added");

  const key = "T-2";
  expect(await stored(admin, key)).toEqual({
    status: "In progress",
    parent: parent,
    owner: "Dev Patel",
    due: iso(5),
    visibility: "INTERNAL",
    client: "GreenLeaf Foods",
  });
  // The new owner was told, like for any assigned task.
  const told = await query<{ n: string }>(
    `SELECT count(*)::text AS n FROM notifications n
       JOIN tasks t ON t.workspace_id = n.workspace_id AND t.id = n.task_id
      WHERE n.workspace_id = $1 AND t.number = 2 AND n.recipient_id = $2
        AND n.event = 'ASSIGNED'`,
    [admin.workspaceId, dev.membershipId],
  );
  expect(told[0].n).toBe("1");

  // The parent's own row says how many are done; the subtask is a row of its own.
  await page.goto("/tasks");
  const rows = page.locator("main table.tasks tbody tr").filter({ visible: true });
  await expect(rows.filter({ hasText: PARENT })).toContainText("0 of 1 subtask done");
  const sub = rows.filter({ hasText: "Write the welcome email" });
  await expect(sub.getByRole("link", { name: `Subtask of ${parent}` })).toHaveAttribute(
    "href",
    `/tasks/${parent}`,
  );
  expect(errors).toEqual([]);
});

test("the list shows progress, long titles wrap, and a row's status changes in place", async ({
  page,
}) => {
  const { admin, arjun, parent, keys } = await seeded({ subtasks: "mixed" });
  await openAs(page, arjun, `/tasks/${parent}`);
  await expect(panel(page).getByText("1 of 3 done")).toBeVisible();
  await expect(panel(page).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
  await expect(panel(page).getByRole("progressbar")).toHaveAttribute("aria-valuemax", "3");
  const rows = panel(page).locator("li.subrow");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toHaveClass(/done/);
  await expect(rows.nth(1)).toContainText("Design three banner variants for the homepage hero");
  await expect(rows.nth(1)).toContainText("Dev Patel");
  await shot(page, "S64", "list");

  // Its own status control, saved at once.
  await statusButton(page, keys[2]).click();
  await item(page, "Completed").click();
  await expect(panel(page).getByText("2 of 3 done")).toBeVisible();
  expect((await stored(admin, keys[2])).status).toBe("Completed");
  await page.reload();
  await expect(panel(page).getByText("2 of 3 done")).toBeVisible();

  // The parent's details say it too.
  await expect(page.locator("main dl")).toContainText("2 of 3 done");
});

// Criterion 2: a subtask is a task with its own page, no add panel, one level.
test("a subtask's own page names its parent, and offers no subtasks of its own", async ({
  page,
}) => {
  const { arjun, parent, keys } = await seeded({ subtasks: "mixed" });
  await openAs(page, arjun, `/tasks/${keys[1]}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Design three banner variants for the homepage hero" }),
  ).toBeVisible();
  await expect(page.locator("main .phead").getByRole("link", { name: `Subtask of ${parent}` })).toHaveAttribute(
    "href",
    `/tasks/${parent}`,
  );
  // With its title (S127).
  await expect(page.locator("main .phead .submarker")).toHaveText(
    new RegExp(`^Subtask of ${parent}: \\S`),
  );
  await expect(page.locator("main .crumb").getByRole("link", { name: parent })).toBeVisible();
  await expect(panel(page)).toContainText(`already a subtask of ${parent}`);
  await expect(panel(page).getByRole("button", { name: "Add subtask" })).toHaveCount(0);
  await expect(panel(page).locator("li.subrow")).toHaveCount(0);
  await shot(page, "S64", "subtask-page");
});

test("someone who may not change the task sees the subtasks read only, with the reason", async ({
  page,
}) => {
  const { admin, dev, parent } = await seeded({ subtasks: "mixed" });
  // Dev watches the task: he can see it, but it is not his.
  await query(
    `INSERT INTO task_watchers (id, workspace_id, task_id, membership_id)
     SELECT $1, $2, id, $3 FROM tasks WHERE workspace_id = $2 AND number = 1`,
    [randomUUID(), admin.workspaceId, dev.membershipId],
  );
  await openAs(page, dev, `/tasks/${parent}`);
  await expect(panel(page).locator("li.subrow")).toHaveCount(3);
  const add = panel(page).getByRole("button", { name: "Add subtask" });
  await expect(add).toHaveAttribute("aria-disabled", "true");
  await expect(panel(page)).toContainText("You can view these subtasks but not change them.");
  await add.click({ force: true });
  await expect(form(page)).toHaveCount(0);
  await shot(page, "S64", "no-permission");
});

test("a deactivated owner is flagged on the row, with a way to reassign", async ({
  page,
}) => {
  const { admin, arjun, dev, parent } = await seeded({ subtasks: "mixed" });
  await query("UPDATE memberships SET deactivated_at = now() WHERE id = $1", [
    dev.membershipId,
  ]);
  await openAs(page, arjun, `/tasks/${parent}`);
  const row = panel(page).locator("li.subrow").filter({ hasText: "Design three banner variants" });
  await expect(row).toContainText("(deactivated)");
  await expect(row).toContainText("Owner deactivated.");
  await expect(row.getByRole("link", { name: "Reassign" })).toHaveAttribute(
    "href",
    /^\/tasks\/T-\d+\/edit$/,
  );
  await shot(page, "S64", "owner-deactivated");
  void admin;
});

test("the lists mark subtasks, and the panel shows Shared, waiting and overdue subtasks", async ({
  page,
}) => {
  const { admin, greenleaf, neha, dev, parent } = await seeded({ shared: true });
  await addTasks(admin, [
    {
      title: "Approve the banner copy",
      owner: neha,
      clientId: greenleaf,
      parent,
      visibility: "SHARED",
      status: "Waiting for client",
      due: iso(-3),
    },
    {
      title: "Cut the hero image",
      owner: dev,
      clientId: greenleaf,
      parent,
      visibility: "SHARED",
      status: "In progress",
      due: iso(2),
    },
    { title: "Internal QA pass", owner: dev, clientId: greenleaf, parent },
  ]);
  await openAs(page, admin, `/tasks/${parent}`);
  const waiting = panel(page).locator("li.subrow").filter({ hasText: "Approve the banner copy" });
  await expect(waiting).toContainText("Shared");
  await expect(waiting).toContainText("Waiting for client");
  await expect(waiting).toContainText("Overdue");
  await expect(
    panel(page).locator("li.subrow").filter({ hasText: "Internal QA pass" }),
  ).toContainText("Internal");
  await shot(page, "S64", "list-states");

  await page.goto("/tasks");
  const rows = page.locator("main table.tasks tbody tr").filter({ visible: true });
  await expect(rows.filter({ hasText: PARENT })).toContainText("0 of 3 subtasks done");
  await expect(
    rows
      .filter({ hasText: "Cut the hero image" })
      .getByRole("link", { name: `Subtask of ${parent}` }),
  ).toBeVisible();
  await shot(page, "S64", "tasks-list");
});

test("making a parent Internal while it has Shared subtasks is refused, naming them", async ({
  page,
}) => {
  const { admin, greenleaf, neha, parent } = await seeded({ shared: true });
  const [child] = await addTasks(admin, [
    {
      title: "Approve the banner copy",
      owner: neha,
      clientId: greenleaf,
      parent,
      visibility: "SHARED",
    },
  ]);
  await openAs(page, admin, `/tasks/${parent}/edit`);
  const edit = page.locator("main form.form");
  await edit.getByRole("radio", { name: /^Internal/ }).check();
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toContainText(`Subtask ${child} is shared with the client`);
  await shot(page, "S64", "parent-internal-refused");
  const [row] = await query<{ visibility: string }>(
    "SELECT visibility::text AS visibility FROM tasks WHERE workspace_id = $1 AND number = 1",
    [admin.workspaceId],
  );
  expect(row.visibility).toBe("SHARED");
});

// Criterion 3: completing a parent with open subtasks asks first.
test("completing a parent with open subtasks warns first; Cancel changes nothing, Complete anyway leaves them open", async ({
  page,
}) => {
  const { admin, parent, keys } = await seeded({ subtasks: "mixed" });
  await openAs(page, admin, `/tasks/${parent}`);
  const trigger = statusButton(page, parent);
  await trigger.click();
  await item(page, "Completed").click();

  const dialog = completeDialog(page, parent, 2);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  const open = dialog.getByRole("list", { name: "Open subtasks" }).locator("li");
  await expect(open).toHaveCount(2);
  await expect(dialog).toContainText(keys[1]);
  await expect(dialog).toContainText(keys[2]);
  await expect(dialog).not.toContainText(keys[0]);
  await shot(page, "S64", "dialog");
  // Nothing was saved just by asking.
  expect((await stored(admin, parent)).status).toBe("In progress");

  // Focus stays inside; Escape cancels and returns to the status control.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  expect(
    await page.evaluate(() => !!document.activeElement?.closest("dialog")),
  ).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  expect((await stored(admin, parent)).status).toBe("In progress");

  // Again, and confirm.
  await trigger.click();
  await item(page, "Completed").click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Complete anyway" }).click();
  await expect(dialog).toBeHidden();
  await expect(trigger).toHaveAccessibleName(`${parent}. Status: Completed. Change status`);
  await expect(
    page
      .locator("main")
      .getByRole("status")
      .filter({ hasText: `${parent} is now Completed. 2 subtasks are still open.` }),
  ).toBeVisible();
  await expect(trigger).toBeFocused();
  // The warning stays on the parent.
  await expect(
    panel(page).getByRole("status").filter({ hasText: "This task is Done but 2 subtasks are still open." }),
  ).toBeVisible();
  await shot(page, "S64", "parent-done-warning");
  expect((await stored(admin, parent)).status).toBe("Completed");
  expect((await stored(admin, keys[1])).status).toBe("In progress");
  expect((await stored(admin, keys[2])).status).toBe("Not started");
  await page.reload();
  await expect(panel(page)).toContainText("This task is Done but 2 subtasks are still open.");
});

// S127: the focus was lost now and then on a busy machine, where the next frame
// can come before React has drawn the answer. Here it always does.
test("focus returns also when the page is drawn late", async ({ page }) => {
  const { admin, dev, parent } = await seeded({ subtasks: "mixed" });
  const late = () =>
    page.evaluate(() => {
      window.requestAnimationFrame = (draw) => {
        queueMicrotask(() => draw(performance.now()));
        return 0;
      };
    });
  await openAs(page, admin, `/tasks/${parent}`);
  await late();

  const add = panel(page).getByRole("button", { name: "Add subtask" });
  await add.click();
  await form(page).getByLabel("Title").fill("Write the captions");
  await form(page).getByLabel("Owner").selectOption({ label: dev.name });
  await submit(page).click();
  await expect(panel(page).getByText(/^Subtask T-\d+ added to T-1$/)).toBeVisible();
  await expect(add).toBeFocused();

  const trigger = statusButton(page, parent);
  const answer = async (choice: "Complete anyway" | "Cancel") => {
    await trigger.click();
    await item(page, "Completed").click();
    const dialog = completeDialog(page, parent, 3);
    await dialog.getByRole("button", { name: choice }).click();
    await expect(dialog).toBeHidden();
  };
  await answer("Complete anyway");
  await expect(trigger).toHaveAccessibleName(`${parent}. Status: Completed. Change status`);
  await expect(trigger).toBeFocused();

  // The same from a row of My Work.
  await query(
    `UPDATE tasks t SET owner_id = $2, due_date = $3, status_id = s.id FROM task_statuses s
     WHERE t.workspace_id = $1 AND t.number = 1 AND s.workspace_id = $1 AND s.name = 'In progress'`,
    [admin.workspaceId, admin.membershipId, iso(0)],
  );
  await page.goto("/home");
  await expect(statusButton(page, parent)).toBeVisible();
  await page.waitForLoadState("networkidle");
  await late();
  await answer("Cancel");
  await expect(trigger).toBeFocused();
  // Completed, the task leaves the page: the focus goes to the page area.
  await answer("Complete anyway");
  await expect(trigger).toHaveCount(0);
  await expect(page.locator("main#content")).toBeFocused();
});

test("when the confirmed save fails, the dialog says so and Try again completes it", async ({
  page,
}) => {
  const { admin, parent } = await seeded({ subtasks: "mixed" });
  await openAs(page, admin, `/tasks/${parent}`);
  await statusButton(page, parent).click();
  await item(page, "Completed").click();
  const dialog = completeDialog(page, parent, 2);
  await expect(dialog).toBeVisible();
  const restore = await breakServerCalls(page);
  await dialog.getByRole("button", { name: "Complete anyway" }).click();
  await expect(dialog.getByRole("alert")).toContainText(`Couldn't save. ${parent} is still In progress.`);
  await shot(page, "S64", "dialog-failed");
  expect((await stored(admin, parent)).status).toBe("In progress");
  await restore();
  const release = await holdServerCalls(page);
  await dialog.getByRole("button", { name: "Try again" }).click();
  await expect(dialog.getByRole("button", { name: "Completing…" })).toBeDisabled();
  await shot(page, "S64", "dialog-saving");
  release();
  await expect(dialog).toBeHidden();
  expect((await stored(admin, parent)).status).toBe("Completed");
});

test("My Work marks subtasks and parents, and asks before completing a parent", async ({
  page,
}) => {
  const { admin, neha, parent, keys } = await seeded({ subtasks: "mixed" });
  await openAs(page, neha, "/home");
  const row = (key: string) =>
    page.locator("main table.tasks tbody tr").filter({ visible: true }).filter({
      has: page.getByRole("button", { name: new RegExp(`^${key}\\. Status: `) }),
    });
  await expect(row(parent)).toContainText("1 of 3 subtasks done");
  await expect(row(keys[2]).getByRole("link", { name: `Subtask of ${parent}` })).toBeVisible();
  await shot(page, "S64", "mywork");

  await statusButton(page, parent).click();
  await item(page, "Completed").click();
  const dialog = completeDialog(page, parent, 2);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(statusButton(page, parent)).toBeFocused();
  expect((await stored(admin, parent)).status).toBe("In progress");
  await statusButton(page, parent).click();
  await item(page, "Completed").click();
  await dialog.getByRole("button", { name: "Complete anyway" }).click();
  // A completed task leaves My Work once the page catches up.
  await expect(statusButton(page, parent)).toHaveCount(0);
  expect((await stored(admin, parent)).status).toBe("Completed");
  expect((await stored(admin, keys[2])).status).toBe("Not started");
});

test("bulk edit skips a parent with open subtasks and says why", async ({
  page,
}) => {
  const { admin, parent, keys } = await seeded({ subtasks: "mixed" });
  await openAs(page, admin, "/dashboard");
  await page.getByRole("checkbox", { name: `Select ${parent}`, exact: true }).click();
  const bar = page.getByRole("group", { name: "Edit selected tasks" });
  await expect(bar).toBeVisible();
  let edit = bar;
  if (isNarrow(page)) {
    await bar.getByRole("button", { name: "Edit", exact: true }).click();
    edit = page.getByRole("dialog", { name: /^Edit \d+ tasks?$/ });
  }
  await edit.getByLabel("New status").selectOption({ label: "Completed" });
  await edit.getByRole("button", { name: /^Apply to \d+ tasks?$/ }).click();
  const confirm = page.getByRole("dialog", { name: /^Mark \d+ tasks? as Completed\?$/ });
  await confirm.getByRole("button", { name: /^Mark \d+ tasks? Completed$/ }).click();
  const result = page.locator("main section.result");
  await expect(result).toContainText("No tasks were updated. 1 skipped");
  const skipped = result.locator("li", { hasText: parent });
  await expect(skipped).toContainText("Has 2 open subtasks");
  await expect(skipped).toContainText(`Complete ${keys[1]} and ${keys[2]} first`);
  await shot(page, "S64", "bulk");
  expect((await stored(admin, parent)).status).toBe("In progress");
});

test("the board refuses a Done column for a parent with open subtasks, and the card stays", async ({
  page,
}) => {
  const { admin, parent } = await seeded({ subtasks: "mixed" });
  if (!isNarrow(page)) await page.setViewportSize({ width: 2600, height: 900 });
  await openAs(page, admin, "/dashboard?view=kanban");
  const board = page.getByRole("region", { name: "Kanban board" });
  const column = (name: string) =>
    board.locator("section.kcol").filter({
      has: page.locator(".colhead").getByRole("heading", { name, exact: true }),
    });
  const card = column("In progress").locator(`li.kcard[data-key="${parent}"]`);
  await expect(card).toContainText("1 of 3 subtasks");

  // The menu says it, and offers no way to do it.
  await card.getByRole("button", { name: `Actions for ${parent}` }).click();
  const menu = board.getByRole("menu", { name: isNarrow(page) ? `Move ${parent}` : "Move to" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("alert")).toContainText(`${parent} has 2 open subtasks`);
  await expect(menu.getByRole("menuitem", { name: /^Completed/ })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await shot(page, "S64", "kanban-menu");
  await page.keyboard.press("Escape");

  if (isNarrow(page)) return; // Phones do not drag.
  const target = column("Completed");
  // The Done column is past the edge of the board, so the drag is sent as events.
  const data = await page.evaluateHandle(() => new DataTransfer());
  await card.dispatchEvent("dragstart", { dataTransfer: data });
  await target.dispatchEvent("dragenter", { dataTransfer: data });
  await target.dispatchEvent("dragover", { dataTransfer: data });
  await expect(target).toHaveClass(/badrop/);
  await expect(target.locator(".droptext")).toHaveText(
    `Can't drop here: ${parent} has open subtasks`,
  );
  await target.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "e2e/__screenshots__/S64-desktop-kanban-drag.png" });
  await target.dispatchEvent("drop", { dataTransfer: data });
  await card.dispatchEvent("dragend", { dataTransfer: data });
  const stay = column("In progress").locator(`li.kcard[data-key="${parent}"]`);
  await expect(stay).toHaveClass(/refused/);
  await expect(stay.getByRole("alert")).toContainText("2 open subtasks");
  await shot(page, "S64", "kanban-refused");
  expect((await stored(admin, parent)).status).toBe("In progress");
});

// Criterion 4: a client sees Shared subtasks only.
test("a client sees Shared subtasks only, counted from those, with status and due date and nothing else", async ({
  page,
}) => {
  const { admin, greenleaf, neha, parent } = await seeded({ shared: true });
  const secret = `Internal plan ${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  await addTasks(admin, [
    { title: secret, owner: neha, clientId: greenleaf, parent, tags: ["internal-only"] },
    {
      title: "Approve the banner copy",
      owner: neha,
      clientId: greenleaf,
      parent,
      visibility: "SHARED",
      status: "In progress",
      due: iso(4),
    },
    {
      title: "Send the final files",
      owner: neha,
      clientId: greenleaf,
      parent,
      visibility: "SHARED",
      status: "Completed",
    },
  ]);
  const dana = await addClientUser(admin, "Dana Fernandes", greenleaf);
  await openAs(page, dana, `/portal/tasks/${parent}`);
  const shown = page.locator("main section.sp");
  await expect(shown.getByRole("heading", { name: /^Subtasks/ })).toBeVisible();
  await expect(shown.getByText("1 of 2 done")).toBeVisible();
  await expect(shown.locator("li.subrow")).toHaveCount(2);
  await expect(shown).toContainText("Approve the banner copy");
  await expect(shown).toContainText("Send the final files");
  await expect(page.locator("main")).not.toContainText(secret);
  await expect(page.locator("main")).not.toContainText("Neha Iyer");
  await expect(page.locator("main")).not.toContainText("internal-only");
  await expect(shown.getByRole("button")).toHaveCount(0);
  await shot(page, "S64", "client");
});

test("a client sees no Subtasks panel at all when none is Shared", async ({ page }) => {
  const { admin, greenleaf, neha, parent } = await seeded({ shared: true });
  await addTasks(admin, [
    { title: "Hidden internal work", owner: neha, clientId: greenleaf, parent },
  ]);
  const dana = await addClientUser(admin, "Dana Fernandes", greenleaf);
  await openAs(page, dana, `/portal/tasks/${parent}`);
  await expect(page.getByRole("heading", { level: 1, name: PARENT })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Subtasks/ })).toHaveCount(0);
  await expect(page.locator("main section.sp")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText("Hidden internal work");
  await expect(page.locator("main")).not.toContainText("subtask");
  await shot(page, "S64", "client-none");
});

// The panel's own states.
test("the panel loads apart: when it cannot load, the task works and Try again brings it back", async ({
  page,
}) => {
  const { admin, arjun, parent, keys } = await seeded({ subtasks: "mixed" });
  await query("UPDATE tasks SET title = $3 WHERE workspace_id = $1 AND number = $2", [
    admin.workspaceId,
    Number(keys[2].slice(2)),
    FORCED_FAILURE,
  ]);
  await openAs(page, arjun, `/tasks/${parent}`);
  await expect(page.getByRole("heading", { level: 1, name: PARENT })).toBeVisible();
  const failed = panel(page).getByRole("alert").filter({ hasText: "Couldn't load the subtasks." });
  await expect(failed).toBeVisible();
  await expect(failed).toContainText("The rest of the task is fine.");
  await shot(page, "S64", "load-failed");
  const answered = page.waitForResponse((r) => r.request().method() === "POST");
  await failed.getByRole("button", { name: "Try again" }).click();
  await answered;
  await expect(failed.getByRole("button", { name: "Try again" })).toBeEnabled();
  await expect(failed).toBeVisible();

  await query("UPDATE tasks SET title = 'Schedule the social posts' WHERE workspace_id = $1 AND number = $2", [
    admin.workspaceId,
    Number(keys[2].slice(2)),
  ]);
  const release = await holdServerCalls(page);
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(panel(page).getByText("Loading subtasks...")).toBeVisible();
  await expect(panel(page)).toHaveAttribute("aria-busy", "true");
  await shot(page, "S64", "loading");
  release();
  await expect(panel(page).locator("li.subrow")).toHaveCount(3);
});

test("a failed add keeps what was typed and Retry adds it; saving shows the form disabled", async ({
  page,
}) => {
  const { admin, arjun, parent } = await seeded();
  await openAs(page, arjun, `/tasks/${parent}`);
  await panel(page).getByRole("button", { name: "Add subtask" }).click();
  await form(page).getByLabel("Title").fill("Book the photographer");
  await form(page).getByLabel("Owner").selectOption({ label: "Dev Patel" });

  const restore = await breakServerCalls(page);
  await submit(page).click();
  const failed = form(page).getByRole("alert").filter({ hasText: "The subtask was not added." });
  await expect(failed).toBeVisible();
  await expect(form(page).getByLabel("Title")).toHaveValue("Book the photographer");
  await shot(page, "S64", "add-failed");
  expect((await query("SELECT 1 FROM tasks WHERE workspace_id = $1 AND number = 2", [admin.workspaceId])).length).toBe(0);
  await restore();

  const release = await holdServerCalls(page);
  await failed.getByRole("button", { name: "Retry" }).click();
  await expect(form(page).getByRole("button", { name: "Adding..." })).toBeDisabled();
  await expect(form(page).getByLabel("Title")).toBeDisabled();
  await shot(page, "S64", "saving");
  release();
  await expect(panel(page).getByText("Subtask T-2 added to T-1")).toBeVisible();
  expect((await stored(admin, "T-2")).owner).toBe("Dev Patel");
});

test("a failed status change on a subtask shows the old status and Retry", async ({
  page,
}) => {
  const { admin, arjun, parent, keys } = await seeded({ subtasks: "mixed" });
  await openAs(page, arjun, `/tasks/${parent}`);
  const restore = await breakServerCalls(page);
  await statusButton(page, keys[2]).click();
  await item(page, "In progress").click();
  const row = panel(page).locator("li.subrow").filter({ hasText: "Schedule the social posts" });
  await expect(row.getByRole("alert")).toContainText("It is still Not started.");
  await shot(page, "S64", "row-failed");
  await restore();
  await row.getByRole("button", { name: "Retry" }).click();
  await expect(statusButton(page, keys[2])).toHaveAccessibleName(
    `${keys[2]}. Status: In progress. Change status`,
  );
  await expect(row.getByRole("alert")).toHaveCount(0);
  expect((await stored(admin, keys[2])).status).toBe("In progress");
});
