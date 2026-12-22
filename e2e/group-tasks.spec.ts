// S51: group tasks by client, assignee, status or project on /tasks and the
// dashboard list. Headings carry the whole group's count after the filters,
// a group may continue onto the next page, and a Manager never sees a group
// they have no right to. Dates are seeded relative to now.
import { expect, test, type Page } from "@playwright/test";
import { addDays, localToday } from "../src/lib/work-day.ts";
import {
  addClient,
  addMember,
  addProject,
  addTasks,
  holdNavigation,
  openAs,
  shot,
  studio,
} from "./client-work-db";
import { isNarrow } from "./helpers";

const today = localToday(new Date());
const iso = (offset: number) =>
  addDays(today, offset).toISOString().slice(0, 10);

const table = (page: Page) => page.locator("main table.tasks");
const headings = (page: Page) => table(page).locator("tbody tr.gh .gname");
const counts = (page: Page) => table(page).locator("tbody tr.gh .gcount");
const section = (page: Page, name: string) =>
  table(page).locator("tbody").filter({
    has: page.locator("tr.gh .gname", { hasText: new RegExp(`^${name}$`) }),
  });
const titlesIn = (page: Page, name: string) =>
  section(page, name).locator("td.title a");
const summary = (page: Page) => page.locator("main p.tf-count");
const trigger = (page: Page) => page.locator("main button.tg-btn:visible");
const picker = (page: Page) =>
  isNarrow(page)
    ? page.getByRole("dialog", { name: "Group by" })
    : page.locator("main").getByRole("group", { name: "Group by" });

/** Opens the Group by control (a popover, or a sheet on a phone). */
async function openPicker(page: Page) {
  await trigger(page).click();
  await expect(picker(page)).toBeVisible();
}

/** Chooses a grouping and waits for the address to say so. */
async function choose(page: Page, label: string, group: string | null) {
  await openPicker(page);
  // A click, not check(): choosing closes the picker, and check() would wait
  // for a radio that is gone to read as checked.
  await picker(page).getByRole("radio", { name: label }).click();
  await expect(picker(page)).toBeHidden();
  if (group) await expect(page).toHaveURL(new RegExp(`[?&]group=${group}`));
  else await expect(page).not.toHaveURL(/group=/);
  await expect(trigger(page)).toContainText(`Group by: ${label}`);
  await expect(trigger(page)).toBeEnabled();
}

async function agency() {
  const all = await studio();
  const { admin, arjun, acme, greenleaf, northstar, tidal } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const farah = await addMember(admin, "Farah Khan", "MEMBER");
  const tara = await addMember(admin, "Tara Bose", "MEMBER");
  const launch = await addProject(admin, acme, "Store launch");
  await addTasks(admin, [
    { title: "Fix price errors", owner: neha, assignedBy: arjun, clientId: acme, projectId: launch, status: "Under review", due: iso(-3), priority: "URGENT" },
    { title: "Menu posters", owner: farah, assignedBy: arjun, clientId: acme, projectId: launch, status: "In progress", due: iso(-2) },
    { title: "Hoarding artwork", owner: neha, assignedBy: arjun, clientId: acme, projectId: launch, status: "Completed", due: iso(-5) },
    { title: "Label proofs", owner: farah, assignedBy: arjun, clientId: greenleaf, status: "In progress", due: iso(4) },
    { title: "Recipe cards", owner: neha, assignedBy: arjun, clientId: greenleaf, status: "In progress" },
    { title: "Clinic poster", owner: tara, assignedBy: admin, clientId: northstar, status: "Under review", due: iso(-4) },
    { title: "Waiting room signs", owner: tara, assignedBy: admin, clientId: northstar, status: "In progress", due: iso(6) },
    { title: "Gym flyer", owner: neha, assignedBy: admin, clientId: tidal, status: "In progress", due: iso(1) },
    { title: "Admin note", owner: neha, assignedBy: admin, status: "In progress", due: iso(2) },
  ]);
  return { ...all, neha, farah, tara, launch };
}

// Acceptance criterion 1.
test("tasks sit under the right headings, with counts, for each grouping", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { admin } = await agency();
  await openAs(page, admin, "/tasks");
  // Default: one flat list and the control says None.
  await expect(trigger(page)).toContainText("Group by: None");
  await expect(headings(page)).toHaveCount(0);
  await expect(table(page).locator("tbody tr")).toHaveCount(9);
  // The number of tasks is said without a grouping or a filter too (S122).
  await expect(summary(page)).toHaveText("9 tasks");
  await shot(page, "S51", "no-grouping");
  await shot(page, "S122", "no-grouping");

  await openPicker(page);
  await expect(
    picker(page).getByRole("radio"),
  ).toHaveCount(5);
  await expect(picker(page).getByRole("radio", { name: "None" })).toBeChecked();
  await shot(page, "S51", "picker-open");
  await picker(page).getByRole("radio", { name: "Client" }).click();
  await expect(page).toHaveURL(/[?&]group=client$/);

  // Client: names A to Z, "No client" last; the project column replaces client.
  await expect(headings(page)).toHaveText([
    "Acme Retail",
    "GreenLeaf Foods",
    "Northstar Clinics",
    "Tidal Fitness",
    "No client",
  ]);
  await expect(counts(page)).toHaveText([
    "3 tasks",
    "2 tasks",
    "2 tasks",
    "1 task",
    "1 task",
  ]);
  await expect(titlesIn(page, "Acme Retail")).toHaveText([
    "Hoarding artwork",
    "Fix price errors",
    "Menu posters",
  ]);
  await expect(titlesIn(page, "GreenLeaf Foods")).toHaveText([
    "Label proofs",
    "Recipe cards",
  ]);
  await expect(titlesIn(page, "No client")).toHaveText(["Admin note"]);
  await expect(summary(page)).toHaveText("9 tasks in 5 groups");
  await expect(
    table(page).locator("thead th", { hasText: /^Project$/ }),
  ).toHaveCount(1);
  await expect(table(page).locator("caption")).toHaveText(
    "Tasks grouped by client",
  );
  await shot(page, "S51", "grouped-by-client");

  // Assignee: people A to Z; "Assigned by" replaces Owner.
  await choose(page, "Assignee", "assignee");
  await expect(headings(page)).toHaveText(["Farah Khan", "Neha Iyer", "Tara Bose"]);
  await expect(counts(page)).toHaveText(["2 tasks", "5 tasks", "2 tasks"]);
  await expect(titlesIn(page, "Tara Bose")).toHaveText([
    "Clinic poster",
    "Waiting room signs",
  ]);
  await expect(
    table(page).locator("thead th", { hasText: /^Assigned by$/ }),
  ).toHaveCount(1);
  await expect(
    section(page, "Tara Bose").locator("td[data-l='Assigned by']"),
  ).toHaveText(["Priya Sharma", "Priya Sharma"]);
  await expect(summary(page)).toHaveText("9 tasks in 3 groups");
  // The cell holds both, and the heading says so (S122).
  await expect(
    table(page).locator("thead th", { hasText: /^Client \/ project$/ }),
  ).toHaveCount(1);
  await shot(page, "S51", "grouped-by-assignee");

  // Status: workflow order, not A to Z; no Status column.
  await choose(page, "Status", "status");
  await expect(headings(page)).toHaveText([
    "In progress",
    "Under review",
    "Completed",
  ]);
  await expect(counts(page)).toHaveText(["6 tasks", "2 tasks", "1 task"]);
  await expect(
    table(page).locator("thead th", { hasText: /^Status$/ }),
  ).toHaveCount(0);
  // Each heading is the status pill the rows of a flat list have (S122).
  await expect(headings(page).locator(".pill")).toHaveText([
    "In progress",
    "Under review",
    "Completed",
  ]);
  await shot(page, "S51", "grouped-by-status");
  await shot(page, "S122", "grouped-by-status");

  // Project: the client beside the name; "No project" last; no client column.
  await choose(page, "Project", "project");
  await expect(headings(page)).toHaveText(["Store launch", "No project"]);
  await expect(counts(page)).toHaveText(["3 tasks", "6 tasks"]);
  await expect(section(page, "Store launch").locator(".gsub")).toHaveText(
    "Acme Retail",
  );
  await expect(
    table(page).locator("thead th", { hasText: /^Client/ }),
  ).toHaveCount(0);
  await shot(page, "S51", "grouped-by-project");

  // None puts the flat list back and takes group= out of the address.
  await choose(page, "None", null);
  await expect(headings(page)).toHaveCount(0);
  await expect(table(page).locator("tbody tr")).toHaveCount(9);
  expect(errors).toEqual([]);
});

// Acceptance criterion 2.
test("filters still apply, and the headings count only the filtered tasks", async ({
  page,
}) => {
  const { admin, acme, northstar } = await agency();
  await openAs(
    page,
    admin,
    `/tasks?due=overdue&client=${acme}&client=${northstar}`,
  );
  // Overdue, and Acme or Northstar: the finished task is not overdue.
  await expect(table(page).locator("tbody tr")).toHaveCount(3);
  await choose(page, "Status", "status");
  await expect(page).toHaveURL(/due=overdue/);
  await expect(headings(page)).toHaveText(["In progress", "Under review"]);
  await expect(counts(page)).toHaveText(["1 task", "2 tasks"]);
  await expect(titlesIn(page, "Under review")).toHaveText([
    "Clinic poster",
    "Fix price errors",
  ]);
  await expect(summary(page)).toHaveText("3 of 9 tasks match, in 2 groups");
  await shot(page, "S51", "grouping-with-filters");

  // Removing a chip regroups what is left; the grouping stays.
  await page
    .locator("main .tf-chips")
    .getByRole("button", { name: "Remove Client Northstar Clinics" })
    .click();
  await expect(page).toHaveURL(/group=status/);
  await expect(headings(page)).toHaveText(["In progress", "Under review"]);
  await expect(counts(page)).toHaveText(["1 task", "1 task"]);
  await expect(summary(page)).toHaveText("2 of 9 tasks match, in 2 groups");

  // Filters that match nothing: no headings, the grouping is kept.
  await page.goto(`/tasks?group=status&priority=low`);
  await expect(trigger(page)).toContainText("Group by: Status");
  await expect(headings(page)).toHaveCount(0);
  await expect(
    page.locator("main").getByRole("heading", { name: "No tasks match these filters" }),
  ).toBeVisible();
  await shot(page, "S51", "empty-while-grouped");
  // It says the grouping is kept, and clearing keeps it (S122).
  await expect(
    page
      .locator("main")
      .getByText(
        "Try removing a filter, or widen the date range. Grouping by status is kept.",
      ),
  ).toBeVisible();
  const clear = page
    .locator("main .empty")
    .getByRole("link", { name: "Clear all filters" });
  await expect(clear).toHaveClass(/btn-primary/);
  await shot(page, "S122", "empty-while-grouped");
  await clear.click();
  await expect(page).toHaveURL(/\/tasks\?group=status$/);
  await expect(headings(page)).toHaveText(["In progress", "Under review", "Completed"]);
});

test("a group continues onto the next page with its full count", async ({
  page,
}) => {
  const { admin, acme, neha } = await agency();
  // 28 more Acme tasks: 31 in all, and 37 tasks, so two pages of 25.
  await addTasks(
    admin,
    Array.from({ length: 28 }, (_, i) => ({
      title: `Bulk ${String(i).padStart(2, "0")}`,
      owner: neha,
      clientId: acme,
      status: "In progress",
      due: iso(10 + i),
    })),
  );
  await openAs(page, admin, "/tasks?group=client");
  await expect(headings(page)).toHaveText(["Acme Retail"]);
  await expect(counts(page)).toHaveText(["31 tasks"]);
  await expect(section(page, "Acme Retail").locator(".gnote")).toHaveText([
    "25 on this page",
  ]);
  await expect(section(page, "Acme Retail").locator("td.title")).toHaveCount(25);
  await expect(section(page, "Acme Retail").locator("tr.gend")).toHaveText(
    "Continues on page 2: 6 more Acme Retail tasks",
  );
  await expect(summary(page)).toHaveText("37 tasks in 5 groups");
  await expect(page.locator("main nav.pager [role=status]")).toHaveText(
    "1 to 25 of 37 tasks. Page 1 of 2.",
  );
  await shot(page, "S51", "group-continues-page-1");

  await page.locator("main nav.pager").getByRole("button", { name: "Next" }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(page).toHaveURL(/group=client/);
  await expect(headings(page)).toHaveText([
    "Acme Retail",
    "GreenLeaf Foods",
    "Northstar Clinics",
    "Tidal Fitness",
    "No client",
  ]);
  await expect(counts(page).first()).toHaveText("31 tasks");
  await expect(section(page, "Acme Retail").locator(".gnote")).toHaveText([
    "continued",
    "6 on this page",
  ]);
  await expect(section(page, "Acme Retail").locator("td.title")).toHaveCount(6);
  await expect(section(page, "GreenLeaf Foods").locator(".gnote")).toHaveText([
    "all 2 on this page",
  ]);
  await expect(page.locator("tr.gend")).toHaveCount(0);
  await shot(page, "S51", "group-continued-page-2");

  // The address alone brings the same page back.
  await page.reload();
  await expect(counts(page).first()).toHaveText("31 tasks");
  await expect(section(page, "Acme Retail").locator("td.title")).toHaveCount(6);
});

test("a Manager's groups come only from their own clients", async ({ page }) => {
  const { arjun } = await agency();
  await openAs(page, arjun, "/tasks");
  await choose(page, "Client", "client");
  await expect(headings(page)).toHaveText(["Acme Retail", "GreenLeaf Foods"]);
  await expect(counts(page)).toHaveText(["3 tasks", "2 tasks"]);
  await choose(page, "Assignee", "assignee");
  // Tara only has Northstar tasks, which Arjun does not manage.
  await expect(headings(page)).toHaveText(["Farah Khan", "Neha Iyer"]);
  await expect(counts(page)).toHaveText(["2 tasks", "3 tasks"]);
  await expect(page.locator("main")).not.toContainText("Tara Bose");
  await expect(page.locator("main")).not.toContainText("Northstar");
  await expect(page.locator("main")).not.toContainText("Tidal");
  await expect(summary(page)).toHaveText("5 tasks in 2 groups");
});

test("the dashboard list groups the same way", async ({ page }) => {
  const { arjun } = await agency();
  await openAs(page, arjun, "/dashboard");
  await expect(trigger(page)).toContainText("Group by: None");
  await choose(page, "Assignee", "assignee");
  await expect(page).toHaveURL(/\/dashboard\?group=assignee$/);
  await expect(headings(page)).toHaveText(["Farah Khan", "Neha Iyer"]);
  await expect(counts(page)).toHaveText(["2 tasks", "3 tasks"]);
  await expect(summary(page)).toHaveText("5 tasks in 2 groups");
  await expect(page.locator("main")).not.toContainText("Tara Bose");
  await shot(page, "S51", "dashboard-grouped");
});

test("a grouping that is not one of the four is dropped, the rest applies", async ({
  page,
}) => {
  const { admin, acme } = await agency();
  await openAs(page, admin, `/tasks?client=${acme}&group=owner`);
  await expect(page.locator("main .tf-notice")).toContainText(
    "The grouping was removed; the other filters were applied.",
  );
  await expect(trigger(page)).toContainText("Group by: None");
  await expect(headings(page)).toHaveCount(0);
  await expect(table(page).locator("tbody tr")).toHaveCount(3);
  await shot(page, "S51", "malformed-grouping");
  // Read before the control it is about, on both lists (S122).
  for (const path of ["/tasks", "/dashboard"]) {
    await page.goto(`${path}?client=${acme}&group=owner`);
    const notice = page.locator("main .tf-notice");
    await expect(notice).toHaveCount(1);
    const above = await notice.boundingBox();
    const control = await trigger(page).boundingBox();
    expect(above!.y + above!.height).toBeLessThanOrEqual(control!.y);
    await shot(page, "S122", `malformed-grouping${path.replace("/", "-")}`);
  }
});

test("changing the grouping keeps the list on screen until the new one arrives", async ({
  page,
}) => {
  const { admin } = await agency();
  await openAs(page, admin, "/tasks?group=client");
  await expect(headings(page).first()).toHaveText("Acme Retail");
  const release = await holdNavigation(page, "/tasks");
  await openPicker(page);
  await picker(page).getByRole("radio", { name: "Status" }).click();
  await expect(trigger(page)).toBeDisabled();
  await expect(trigger(page)).toHaveAttribute("aria-busy", "true");
  await expect(page.locator("main .tg-status")).toHaveText("Updating the list");
  // The old headings are still there.
  await expect(headings(page).first()).toHaveText("Acme Retail");
  await shot(page, "S51", "loading-after-changing");
  release();
  await expect(headings(page).first()).toHaveText("In progress");
  await expect(page.locator("main .tg-status")).toHaveCount(0);
});

test("a grouped link shows placeholder headings while it first loads", async ({
  page,
}) => {
  const { admin } = await agency();
  await openAs(page, admin, "/home");
  const release = await holdNavigation(page, "/tasks");
  await page.evaluate(() => {
    (window as unknown as { next: { router: { push(href: string): void } } }).next.router.push(
      "/tasks?group=client",
    );
  });
  const loading = page.getByTestId("group-loading");
  await expect(loading).toBeVisible();
  await expect(loading.locator("button").first()).toContainText("Group by: Client");
  await expect(page.locator("main [role=status]").first()).toHaveText(
    "Loading tasks...",
  );
  // The filters hold their place, and there is one set of placeholders (S122).
  await expect(
    loading.getByRole("button", {
      name: isNarrow(page) ? "Filters" : "Assignee",
      exact: true,
    }),
  ).toBeDisabled();
  await expect(page.locator("main .section")).toHaveCount(0);
  await shot(page, "S51", "loading-first-load");
  await shot(page, "S122", "loading-first-load");
  release();
  await expect(headings(page).first()).toHaveText("Acme Retail");
  await expect(loading).toHaveCount(0);
});

test("long names wrap in headings and rows without scrolling sideways", async ({
  page,
}) => {
  const admin = (await studio()).admin;
  const long = (letter: string) => letter.repeat(90);
  const client = await addClient(admin, `${long("C")} Holdings`);
  const project = await addProject(admin, client, long("P"));
  const owner = await addMember(admin, `${long("N")} Owner`, "MEMBER");
  await addTasks(admin, [
    { title: long("T"), owner, clientId: client, projectId: project, status: "In progress", due: iso(1) },
  ]);
  await openAs(page, admin, "/tasks?group=client");
  await expect(headings(page)).toHaveText([`${long("C")} Holdings`]);
  await shot(page, "S51", "long-names-client");
  await choose(page, "Project", "project");
  await expect(headings(page).first()).toHaveText(long("P"));
  await shot(page, "S51", "long-names-project");
  await choose(page, "Assignee", "assignee");
  await expect(headings(page).first()).toHaveText(`${long("N")} Owner`);
  await shot(page, "S51", "long-names-assignee");
});

test("the Escape key closes the popover and the choice is by keyboard", async ({
  page,
}) => {
  test.skip(isNarrow(page), "a phone has a sheet, not a popover");
  const { admin } = await agency();
  await openAs(page, admin, "/tasks");
  await openPicker(page);
  await page.keyboard.press("Escape");
  await expect(picker(page)).toBeHidden();
  await expect(trigger(page)).toBeFocused();
  await openPicker(page);
  await picker(page).getByRole("radio", { name: "None" }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(page).toHaveURL(/group=client/);
});
