// S54: bulk edit of status, assignee and dates on the dashboard list. One test
// per acceptance criterion plus the states of the mockup: the selection, the
// bar with Apply held back until there is a value, the Completed confirmation,
// the result with skipped tasks and their reasons, a task that changed meanwhile
// and a request that failed as a whole. Dates are seeded relative to now.
import { expect, test, type Page } from "@playwright/test";
import { addDays, localToday } from "../src/lib/work-day.ts";
import { query } from "./auth-db";
import {
  addMember,
  addTasks,
  addVersion,
  DANGER,
  openAs,
  shot,
  studio,
  viewShot,
  type Member,
} from "./client-work-db";
import { breakServerCalls, holdServerCalls, isNarrow } from "./helpers";

const today = localToday(new Date());
const iso = (offset: number) =>
  addDays(today, offset).toISOString().slice(0, 10);

const rows = (page: Page) => page.locator("main table.tasks tbody tr");
const rowOf = (page: Page, title: string) =>
  rows(page).filter({ hasText: title });
const box = (page: Page, key: string) =>
  page.getByRole("checkbox", { name: `Select ${key}`, exact: true });
const panel = (page: Page) =>
  page.locator("main section.result");
const selectAllBox = (page: Page, total: number) =>
  isNarrow(page)
    ? page.getByRole("checkbox", { name: `Select all ${total} on this page` })
    : page.getByRole("checkbox", { name: "Select all rows on this page" });
const bar = (page: Page) =>
  page.getByRole("group", { name: "Edit selected tasks" });

async function pick(page: Page, keys: string[]) {
  for (const key of keys) await box(page, key).click();
  await expect(bar(page)).toBeVisible();
}

/** The bar on a desktop, or the sheet the phone's Edit button opens. */
async function editor(page: Page) {
  if (isNarrow(page)) {
    await bar(page).getByRole("button", { name: "Edit", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: /^Edit \d+ tasks?$/ });
    await expect(sheet).toBeVisible();
    return sheet;
  }
  await expect(bar(page)).toBeVisible();
  return bar(page);
}

const kindOf = (editorBox: ReturnType<Page["locator"]>, label: string) =>
  editorBox.locator(".bwhat label", { hasText: label }).click();
const applyOf = (editorBox: ReturnType<Page["locator"]>) =>
  editorBox.getByRole("button", { name: /^Apply to \d+ tasks?$/ });

async function chooseStatus(
  editorBox: ReturnType<Page["locator"]>,
  name: string,
) {
  await editorBox.getByLabel("New status").selectOption({ label: name });
  await expect(applyOf(editorBox)).toBeEnabled();
}

async function stored(admin: Member, title: string) {
  const [row] = await query<{
    id: string;
    status: string;
    owner: string;
    due: string | null;
    start: string | null;
    version: number;
    title: string;
  }>(
    `SELECT t.id, s.name::text AS status, t.owner_id AS owner,
            t.due_date::text AS due, t.start_date::text AS start,
            t.version, t.title
       FROM tasks t
       JOIN task_statuses s ON s.workspace_id = t.workspace_id AND s.id = t.status_id
      WHERE t.workspace_id = $1 AND t.title = $2`,
    [admin.workspaceId, title],
  );
  return row;
}

async function entries(taskId: string) {
  return query<{
    field: string;
    old_value: string | null;
    new_value: string | null;
    source: string;
    actor_id: string;
  }>(
    `SELECT field, old_value, new_value, source::text, actor_id
       FROM activity_entries WHERE entity_id = $1 ORDER BY sequence`,
    [taskId],
  );
}

async function agency() {
  const all = await studio();
  const { admin, arjun, rahul, acme, greenleaf, northstar } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const farah = await addMember(admin, "Farah Khan", "GUEST");
  const keys = await addTasks(admin, [
    { title: "Hoarding artwork", owner: neha, clientId: acme, status: "In progress", due: iso(1) },
    { title: "Content calendar", owner: neha, clientId: acme, status: "In progress", due: iso(2) },
    { title: "Price flyer", owner: neha, clientId: greenleaf, status: "Not started", due: iso(3) },
    { title: "Clinic poster", owner: neha, clientId: northstar, status: "Not started", due: iso(4) },
    { title: "Menu posters", owner: arjun, clientId: acme, status: "Under review", due: iso(5), priority: "URGENT" },
  ]);
  const key = Object.fromEntries(
    ["hoarding", "calendar", "flyer", "poster", "menu"].map((name, i) => [
      name,
      keys[i],
    ]),
  ) as Record<"hoarding" | "calendar" | "flyer" | "poster" | "menu", string>;
  return { ...all, neha, farah, rahul, key };
}

// Acceptance criterion 1: each selected task updates and is logged.
test("an Admin changes the status of selected tasks, and each change is logged", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { admin, key } = await agency();
  await openAs(page, admin, "/dashboard");
  await expect(rows(page)).toHaveCount(5);
  await expect(bar(page)).toBeHidden();
  await shot(page, "S54", "list-with-selection-column");

  await pick(page, [key.hoarding, key.calendar, key.flyer]);
  await expect(bar(page).getByRole("status")).toContainText("3 selected");
  if (!isNarrow(page)) {
    // The header checkbox is mixed while some rows are chosen.
    expect(
      await selectAllBox(page, 5).evaluate((el: HTMLInputElement) => el.indeterminate),
    ).toBe(true);
  }
  const edit = await editor(page);
  // Apply stays off, with its reason in view, until there is a value.
  await expect(applyOf(edit)).toBeDisabled();
  await expect(edit).toContainText("Choose a new status to continue.");
  await shot(page, "S54", "bar-nothing-chosen");
  await chooseStatus(edit, "Parked");
  await expect(edit).not.toContainText("Choose a new status to continue.");
  await shot(page, "S54", "bar-status-chosen");
  if (!isNarrow(page)) {
    // One row: Apply is beside the value it applies (S122).
    const value = (await edit.getByLabel("New status").boundingBox())!;
    const apply = (await applyOf(edit).boundingBox())!;
    expect(apply.x).toBeGreaterThan(value.x + value.width);
    expect(apply.y).toBeLessThan(value.y + value.height);
  }
  // On a phone this is a sheet over a scrim, which only covers the viewport.
  await (isNarrow(page) ? viewShot : shot)(page, "S122", "bulk-bar-status");
  await applyOf(edit).click();

  await expect(panel(page)).toContainText("3 tasks updated");
  await expect(panel(page).getByRole("heading").locator("svg")).toBeVisible();
  await expect(panel(page)).toContainText("Each change is logged");
  await expect(panel(page).getByRole("heading")).toBeFocused();
  await expect(bar(page)).toBeHidden();
  for (const title of ["Hoarding artwork", "Content calendar", "Price flyer"]) {
    await expect(rowOf(page, title).locator(".rowflag")).toHaveText(
      "Updated to Parked",
    );
    await expect(rowOf(page, title)).toContainText("Parked");
  }
  await shot(page, "S54", "result-all-updated");

  for (const title of ["Hoarding artwork", "Content calendar", "Price flyer"]) {
    const task = await stored(admin, title);
    expect(task).toMatchObject({ status: "Parked", version: 1 });
    expect(await entries(task.id)).toEqual([
      {
        field: "status",
        old_value: title === "Price flyer" ? "Not started" : "In progress",
        new_value: "Parked",
        source: "APP",
        actor_id: admin.membershipId,
      },
    ]);
  }
  expect(await stored(admin, "Clinic poster")).toMatchObject({
    status: "Not started",
    version: 0,
  });
  await panel(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(panel(page)).toBeHidden();
  expect(errors).toEqual([]);
});

test("an Admin gives selected tasks to someone, and the change of owner is logged", async ({
  page,
}) => {
  const { admin, key, farah } = await agency();
  await openAs(page, admin, "/dashboard");
  await pick(page, [key.hoarding, key.poster]);
  const edit = await editor(page);
  await kindOf(edit, "Assignee");
  await expect(applyOf(edit)).toBeDisabled();
  await expect(edit).toContainText("Choose a person to continue.");
  await edit.getByLabel("New assignee").selectOption({ label: "Farah Khan (Guest)" });
  await shot(page, "S54", "bar-assignee-chosen");
  if (!isNarrow(page)) {
    const value = (await edit.getByLabel("New assignee").boundingBox())!;
    const apply = (await applyOf(edit).boundingBox())!;
    expect(apply.y).toBeLessThan(value.y + value.height);
  }
  await applyOf(edit).click();
  await expect(panel(page)).toContainText("2 tasks updated");
  await expect(rowOf(page, "Hoarding artwork")).toContainText("Farah Khan");
  for (const title of ["Hoarding artwork", "Clinic poster"]) {
    const task = await stored(admin, title);
    expect(task.owner).toBe(farah.membershipId);
    const log = await entries(task.id);
    // The Admin assigned these before too, so only the owner changes here.
    expect(log.map((e) => [e.field, e.new_value])).toEqual([
      ["owner", farah.membershipId],
    ]);
    expect(log.every((e) => e.source === "APP")).toBe(true);
  }
});

test("an Admin sets and clears dates in bulk, one change at a time", async ({
  page,
}) => {
  const { admin, key } = await agency();
  await openAs(page, admin, "/dashboard");
  await pick(page, [key.hoarding, key.calendar]);
  const edit = await editor(page);
  await kindOf(edit, "Dates");
  await expect(applyOf(edit)).toBeDisabled();
  await edit.getByLabel("Due date", { exact: true }).selectOption("set");
  await expect(applyOf(edit)).toBeDisabled();
  await expect(edit).toContainText(
    "Choose a date for Due date, or change it to No change.",
  );
  await shot(page, "S54", "bar-dates-nothing-to-apply");
  // The missing date is marked, and the reason has its icon (S122).
  const missing = edit.getByLabel("Due date to set");
  await expect(missing).toHaveAttribute("aria-invalid", "true");
  await expect(missing).toHaveCSS("border-top-color", DANGER);
  await expect(edit.locator(".hint-line svg")).toBeVisible();
  if (!isNarrow(page)) {
    const [start, due] = await Promise.all(
      ["Start date", "Due date"].map(
        async (label) =>
          (await edit.getByLabel(label, { exact: true }).boundingBox())!,
      ),
    );
    expect(start.y).toBe(due.y);
  }
  await viewShot(page, "S122", "bulk-dates-missing");
  await edit.getByLabel("Due date to set").fill(iso(20));
  await applyOf(edit).click();
  await expect(panel(page)).toContainText("2 tasks updated");
  for (const title of ["Hoarding artwork", "Content calendar"]) {
    const task = await stored(admin, title);
    expect(task.due).toBe(iso(20));
    expect((await entries(task.id)).map((e) => [e.field, e.new_value])).toEqual([
      ["dueDate", iso(20)],
    ]);
  }

  // Clearing the due date of one of them, again from the bar.
  await panel(page).getByRole("button", { name: "Dismiss" }).click();
  await pick(page, [key.hoarding]);
  const again = await editor(page);
  await kindOf(again, "Dates");
  await again.getByLabel("Due date", { exact: true }).selectOption("clear");
  await applyOf(again).click();
  await expect(panel(page)).toContainText("1 task updated");
  expect((await stored(admin, "Hoarding artwork")).due).toBeNull();
});

// Acceptance criterion 2: tasks the user may not change are skipped and reported.
test("a Manager's assignment skips the tasks the new owner may not hold, and says why", async ({
  page,
}) => {
  const { arjun, admin, rahul, key } = await agency();
  await openAs(page, arjun, "/dashboard");
  // Arjun sees Acme and GreenLeaf tasks only.
  await expect(rowOf(page, "Clinic poster")).toHaveCount(0);
  await pick(page, [key.hoarding, key.calendar, key.flyer]);
  const edit = await editor(page);
  await kindOf(edit, "Assignee");
  await edit.getByLabel("New assignee").selectOption({ label: "Rahul Verma (Manager)" });
  await applyOf(edit).click();

  await expect(panel(page)).toContainText("1 task updated, 2 skipped");
  const skipped = panel(page).getByRole("list", { name: "Skipped tasks" });
  await expect(skipped.getByRole("listitem")).toHaveCount(2);
  for (const title of ["Hoarding artwork", "Content calendar"]) {
    await expect(skipped).toContainText(title);
  }
  await expect(skipped).toContainText("Assignee not allowed");
  await expect(rowOf(page, "Hoarding artwork").locator(".rowflag")).toHaveText(
    "Skipped: assignee not allowed",
  );
  await expect(rowOf(page, "Price flyer").locator(".rowflag")).toHaveText(
    "Assigned to Rahul Verma",
  );
  await shot(page, "S54", "result-partial-skipped");
  // A warning beside the heading; the reason in its own column (S122).
  await expect(panel(page).getByRole("heading").locator("svg")).toBeVisible();
  if (!isNarrow(page)) {
    const cells = skipped.getByRole("listitem").first().locator(":scope > *");
    const [, title, reason] = await Promise.all(
      [0, 1, 2].map(async (i) => (await cells.nth(i).boundingBox())!),
    );
    expect(reason.x).toBeGreaterThanOrEqual(title.x + title.width);
    expect(reason.y).toBeLessThan(title.y + title.height);
  }
  await shot(page, "S122", "bulk-skipped");

  // A skipped task is not written to or logged.
  const kept = await stored(admin, "Hoarding artwork");
  expect(kept.version).toBe(0);
  expect(await entries(kept.id)).toEqual([]);
  expect((await stored(admin, "Price flyer")).owner).toBe(rahul.membershipId);

  // The skipped ones can be chosen again for a different change.
  await panel(page)
    .getByRole("button", { name: "Select the 2 skipped tasks" })
    .click();
  await expect(box(page, key.hoarding)).toBeChecked();
  await expect(box(page, key.calendar)).toBeChecked();
  await expect(box(page, key.flyer)).not.toBeChecked();
  await expect(bar(page).getByRole("status")).toContainText("2 selected");
});

test("a task without a deliverable is skipped from review, and one that changed meanwhile is never overwritten", async ({
  page,
}) => {
  const { admin, key } = await agency();
  await addVersion(admin, key.hoarding, {
    version: 1,
    of: "https://example.com/proof",
    by: admin,
    added: new Date().toISOString(),
  });
  await openAs(page, admin, "/dashboard");
  await pick(page, [key.hoarding, key.calendar, key.flyer]);
  const edit = await editor(page);
  await chooseStatus(edit, "Under review");
  // Someone else edits Price flyer after this list loaded.
  await query(
    "UPDATE tasks SET title = 'Price flyer v2', version = version + 1 WHERE workspace_id = $1 AND title = 'Price flyer'",
    [admin.workspaceId],
  );
  await applyOf(edit).click();

  await expect(panel(page)).toContainText("1 task updated, 2 skipped");
  const skipped = panel(page).getByRole("list", { name: "Skipped tasks" });
  await expect(skipped.locator("li", { hasText: "Content calendar" })).toContainText(
    "No deliverable",
  );
  await expect(skipped.locator("li", { hasText: "Price flyer" })).toContainText(
    "Changed by someone else",
  );
  await expect(panel(page).getByRole("button", { name: "Reload list" })).toBeVisible();
  await shot(page, "S54", "result-conflict-and-deliverable");
  expect((await stored(admin, "Hoarding artwork")).status).toBe("Under review");
  expect((await stored(admin, "Content calendar")).status).toBe("In progress");
  expect(await stored(admin, "Price flyer v2")).toMatchObject({
    status: "Not started",
    version: 1,
  });
  await panel(page).getByRole("button", { name: "Reload list" }).click();
  await expect(rowOf(page, "Price flyer v2")).toBeVisible();
});

test("a Manager cannot complete their own task under review in bulk", async ({
  page,
}) => {
  const { admin, arjun, key } = await agency();
  await openAs(page, arjun, "/dashboard");
  await pick(page, [key.menu, key.hoarding]);
  const edit = await editor(page);
  await chooseStatus(edit, "Completed");
  await applyOf(edit).click();
  await dialogConfirm(page);
  await expect(panel(page)).toContainText("1 task updated, 1 skipped");
  await expect(
    panel(page).locator("li", { hasText: "Menu posters" }),
  ).toContainText("Needs a review decision");
  expect((await stored(admin, "Menu posters")).status).toBe("Under review");
  expect((await stored(admin, "Hoarding artwork")).status).toBe("Completed");
});

// Acceptance criterion 3: a bulk change to Completed needs a confirmation first.
async function dialogConfirm(page: Page) {
  const confirm = page.getByRole("dialog", { name: /^Mark \d+ tasks? as Completed\?$/ });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: /^Mark \d+ tasks? Completed$/ }).click();
  await expect(confirm).toBeHidden();
}

test("Completed asks for confirmation first, and Cancel changes nothing", async ({
  page,
}) => {
  const { admin, key } = await agency();
  let requests = 0;
  page.on("request", (request) => {
    if (request.method() === "POST") requests++;
  });
  await openAs(page, admin, "/dashboard");
  await pick(page, [key.hoarding, key.calendar, key.flyer]);
  const edit = await editor(page);
  await chooseStatus(edit, "Completed");
  const before = requests;
  await applyOf(edit).click();

  const confirm = page.getByRole("dialog", { name: "Mark 3 tasks as Completed?" });
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText("T-");
  await expect(confirm).toContainText("Hoarding artwork");
  await expect(confirm).toContainText("tasks waiting for a review decision");
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  await shot(page, "S54", "confirm-completed");
  // Nothing has been sent or changed yet.
  expect(requests).toBe(before);
  expect((await stored(admin, "Hoarding artwork")).status).toBe("In progress");

  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toBeHidden();
  expect(requests).toBe(before);
  expect((await stored(admin, "Hoarding artwork")).status).toBe("In progress");
  await expect(applyOf(edit)).toBeEnabled();

  await applyOf(edit).click();
  await confirm.getByRole("button", { name: "Mark 3 tasks Completed" }).click();
  await expect(panel(page)).toContainText("3 tasks updated");
  for (const title of ["Hoarding artwork", "Content calendar", "Price flyer"]) {
    expect((await stored(admin, title)).status).toBe("Completed");
  }
});

test("a request that fails as a whole offers Reload list, not a blind retry", async ({
  page,
}) => {
  const { admin, key } = await agency();
  await openAs(page, admin, "/dashboard");
  await pick(page, [key.hoarding, key.calendar, key.flyer]);
  const edit = await editor(page);
  await chooseStatus(edit, "Parked");
  const restore = await breakServerCalls(page);
  await applyOf(edit).click();

  await expect(panel(page)).toContainText("We could not confirm the result.");
  await expect(panel(page)).toContainText("some may have changed and some may not");
  await expect(panel(page).getByRole("button", { name: "Reload list" })).toBeVisible();
  await expect(page.getByRole("button", { name: /retry|try again/i })).toHaveCount(0);
  // The selection is kept so that the same rows can be looked at.
  await expect(box(page, key.hoarding)).toBeChecked();
  await shot(page, "S54", "request-failed");
  await restore();
  expect((await stored(admin, "Hoarding artwork")).status).toBe("In progress");
  await panel(page).getByRole("button", { name: "Reload list" }).click();
  await panel(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(panel(page)).toBeHidden();
});

test("the bar and the checkboxes are locked while a request runs", async ({
  page,
}) => {
  const { admin, key } = await agency();
  await openAs(page, admin, "/dashboard");
  await pick(page, [key.hoarding, key.calendar]);
  const edit = await editor(page);
  await chooseStatus(edit, "Parked");
  const release = await holdServerCalls(page);
  await applyOf(edit).click();
  await expect(edit).toContainText("Applying the change to 2 tasks");
  await expect(edit.getByRole("button", { name: "Applying to 2 tasks" })).toBeDisabled();
  await expect(box(page, key.flyer)).toBeDisabled();
  await shot(page, "S54", "applying");
  // The rows step back meanwhile (S122).
  const list = page.locator("main .taskwrap");
  await expect(list).toHaveCSS("opacity", "0.55");
  await viewShot(page, "S122", "bulk-applying");
  release();
  await expect(panel(page)).toContainText("2 tasks updated");
  await expect(list).toHaveCSS("opacity", "1");
  await expect(box(page, key.flyer)).toBeEnabled();
});

test("Shift+click chooses a range, the header chooses the page and a new list drops the choice", async ({
  page,
}) => {
  const { admin, key } = await agency();
  await openAs(page, admin, "/dashboard");
  await box(page, key.hoarding).click();
  await box(page, key.poster).click({ modifiers: ["Shift"] });
  for (const k of [key.hoarding, key.calendar, key.flyer, key.poster]) {
    await expect(box(page, k)).toBeChecked();
  }
  await expect(box(page, key.menu)).not.toBeChecked();
  await expect(bar(page).getByRole("status")).toContainText("4 selected");

  await selectAllBox(page, 5).click();
  await expect(bar(page).getByRole("status")).toContainText("5 selected");
  await expect(selectAllBox(page, 5)).toBeChecked();
  await shot(page, "S54", "all-rows-selected");
  await selectAllBox(page, 5).click();
  await expect(bar(page)).toBeHidden();

  await box(page, key.calendar).click();
  await expect(bar(page)).toBeVisible();
  const clear = isNarrow(page)
    ? bar(page).getByRole("button", { name: "Clear", exact: true })
    : bar(page).getByRole("button", { name: "Clear selection" });
  await clear.click();
  await expect(bar(page)).toBeHidden();
  await expect(box(page, key.calendar)).not.toBeChecked();

  // Another order is another list: the choice is dropped, and a notice says so.
  await box(page, key.calendar).click();
  await page.getByRole("link", { name: /^Due date/ }).click();
  await expect(page).toHaveURL(/order=latest/);
  await expect(
    page.getByText("Selection cleared because the list changed."),
  ).toBeVisible();
  await expect(bar(page)).toBeHidden();
  await expect(box(page, key.calendar)).not.toBeChecked();
  await shot(page, "S54", "selection-cleared-notice");
});

test("only the dashboard list offers it, and only to an Admin or a Manager", async ({
  page,
}) => {
  const { admin, neha, farah, key } = await agency();
  await openAs(page, admin, "/tasks");
  await expect(rows(page)).toHaveCount(5);
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await openAs(page, neha, "/tasks");
  await expect(rows(page).first()).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await openAs(page, farah, "/tasks");
  await expect(page.locator("main h1")).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  // The dashboard itself is not theirs.
  await page.goto("/dashboard");
  await expect(page.locator("main h1")).toBeVisible();
  await expect(page.locator("main table.tasks")).toHaveCount(0);
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  const html = await (await page.request.get("/dashboard")).text();
  expect(html).not.toContain("Edit selected tasks");
  expect(html).not.toContain(key.hoarding + "<");
});

test("long names wrap in the list and in the skipped tasks", async ({
  page,
}) => {
  const { admin, neha, acme } = await agency();
  const long =
    "Reconcile-and-resubmit-the-entire-FY2026-27-vendor-onboarding-documentation-bundle-with-signed-annexures";
  const [longKey] = await addTasks(admin, [
    {
      title: long,
      owner: neha,
      clientId: acme,
      status: "In progress",
      due: iso(-1),
    },
  ]);
  await openAs(page, admin, "/dashboard");
  // The title has room beside the checkboxes, and never runs under one (S122).
  const cell = rowOf(page, long).locator("td.title");
  const text = (await cell.locator("a").boundingBox())!;
  const check = (await box(page, longKey).boundingBox())!;
  if (isNarrow(page)) {
    expect(text.x + text.width).toBeLessThanOrEqual(check.x);
  } else {
    expect((await cell.boundingBox())!.width).toBeGreaterThan(180);
  }
  await shot(page, "S122", "bulk-long-title");
  await pick(page, [longKey]);
  const edit = await editor(page);
  await chooseStatus(edit, "Under review");
  await applyOf(edit).click();
  await expect(panel(page)).toContainText("No tasks were updated. 1 skipped");
  await expect(panel(page)).toContainText(long);
  await expect(panel(page)).toContainText("No deliverable");
  await shot(page, "S54", "long-name-skipped");
});

test("a list with no rows has no checkboxes and no bar", async ({ page }) => {
  const { admin, tidal } = await agency();
  await openAs(page, admin, `/dashboard?client=${tidal}`);
  await expect(page.getByText("No tasks match")).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(bar(page)).toBeHidden();
  await shot(page, "S54", "empty-list");
});
