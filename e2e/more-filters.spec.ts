// S50: due date, approval state and tag filters on /tasks and /dashboard.
// Dates are seeded relative to now, in the workspace's own week (Monday to
// Sunday, Asia/Kolkata), so the specs hold on any day.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { addDays, localToday, localWeekStart } from "../src/lib/work-day.ts";
import { query } from "./auth-db";
import {
  addMember,
  addProject,
  addTasks,
  DANGER,
  openAs,
  shot,
  studio,
  viewShot,
  type Member,
} from "./client-work-db";
import { isNarrow } from "./helpers";

const bar = (page: Page) => page.locator("main .tf-bar");
const chips = (page: Page) => bar(page).locator(".tf-chips");
const groups = (page: Page) => chips(page).locator(".tf-group");
const rows = (page: Page) => page.locator("main table.tasks tbody tr");
// The link only: the cell also holds the task's tags.
const titles = (page: Page) => rows(page).locator("td.title a");
const sheet = (page: Page) => page.getByRole("dialog", { name: "Filters" });
const count = (page: Page) => bar(page).locator("p.tf-count");
// Above the toolbar on the list, in the bar on the other views.
const notice = (page: Page) => page.locator("main .tf-notice");

const now = new Date();
const today = localToday(now);
const monday = localWeekStart(now);
const iso = (date: Date) => date.toISOString().slice(0, 10);
const inWeek = (offset: number) => iso(addDays(monday, offset));

interface Seed {
  title: string;
  due: string | null;
  tags: string[];
  approval: "PENDING" | "APPROVED" | "CHANGES_REQUESTED" | null;
  client: "acme" | "greenleaf" | "northstar";
}

// In order of due date. "Last Sunday" is before this week; "Next Monday" is after.
const SEEDS: Seed[] = [
  { title: "Long ago", due: iso(addDays(today, -30)), tags: [], approval: null, client: "acme" },
  { title: "Last Sunday", due: inWeek(-1), tags: ["Print"], approval: null, client: "acme" },
  { title: "Week start", due: inWeek(0), tags: ["Print", "Urgent fix"], approval: "PENDING", client: "acme" },
  { title: "Mid week", due: inWeek(3), tags: ["Social"], approval: "APPROVED", client: "greenleaf" },
  { title: "Week end", due: inWeek(6), tags: [], approval: "CHANGES_REQUESTED", client: "acme" },
  { title: "Next Monday", due: inWeek(7), tags: ["Print", "Clinic only"], approval: "PENDING", client: "northstar" },
  { title: "Undated", due: null, tags: [], approval: null, client: "acme" },
];

const names = (list: Seed[]) => list.map((seed) => seed.title);
const overdue = SEEDS.filter((seed) => seed.due && seed.due < iso(today));
const thisWeek = SEEDS.filter((seed) => seed.due && seed.due >= inWeek(0) && seed.due <= inWeek(6));

async function agency() {
  const all = await studio();
  const { admin, arjun, acme, greenleaf, northstar } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const launch = await addProject(admin, acme, "Store launch");
  const clients = { acme, greenleaf, northstar };
  await addTasks(
    admin,
    SEEDS.map((seed) => ({
      title: seed.title,
      owner: neha,
      assignedBy: arjun,
      clientId: clients[seed.client],
      projectId: seed.client === "acme" ? launch : undefined,
      status: "In progress",
      due: seed.due ?? undefined,
      tags: seed.tags,
      approval: seed.approval ?? undefined,
    })),
  );
  return { ...all, neha };
}

const tagId = async (admin: Member, name: string) =>
  (
    await query<{ id: string }>(
      "SELECT id FROM tags WHERE workspace_id = $1 AND name = $2",
      [admin.workspaceId, name],
    )
  )[0].id;

/**
 * Opens one field's picker: the popover on a desktop, its section of the
 * Filters sheet on a phone. Returns where the field's controls are.
 */
async function open(page: Page, field: string): Promise<Locator> {
  if (isNarrow(page)) {
    if (!(await sheet(page).isVisible())) {
      await bar(page).getByRole("button", { name: /^Filters/ }).click();
      await expect(sheet(page)).toBeVisible();
    }
    const section = sheet(page)
      .locator("details.tf-acc")
      .filter({ has: page.locator("summary", { hasText: new RegExp(`^${field}`) }) });
    if ((await section.getAttribute("open")) === null) {
      await section.locator("summary").click();
    }
    return section;
  }
  const button = bar(page)
    .locator(".tf-desk")
    .getByRole("button", { name: new RegExp(`^${field}`) });
  if ((await button.getAttribute("aria-expanded")) !== "true") {
    await button.click();
  }
  return page.getByRole("group", { name: `${field} filter` });
}

async function tick(page: Page, field: string, labels: string[]) {
  const where = await open(page, field);
  for (const label of labels) {
    await where.getByRole("checkbox", { name: label, exact: true }).check();
  }
}

/** A phone applies the sheet with "Show N tasks"; a desktop applied on each tick. */
async function apply(page: Page, shown?: number) {
  if (!isNarrow(page)) return;
  const show = sheet(page).getByRole("button", { name: /^Show/ });
  if (shown !== undefined) {
    await expect(show).toHaveText(`Show ${shown} ${shown === 1 ? "task" : "tasks"}`);
  }
  await show.click();
  await expect(sheet(page)).toBeHidden();
}

/** Closes an open desktop popover so what is under it can be seen. */
async function closePicker(page: Page) {
  if (isNarrow(page)) return;
  await page.keyboard.press("Escape");
  await expect(page.locator("main .tf-pop")).toHaveCount(0);
}

async function dueChoice(page: Page, label: string) {
  const where = await open(page, "Due date");
  await where.getByRole("radio", { name: label }).check();
  return where;
}

/** Fills the two dates of the custom range. */
async function dates(where: Locator, from: string, to: string) {
  await where.getByRole("radio", { name: "Custom range" }).check();
  await where.getByLabel("From", { exact: true }).fill(from);
  await where.getByLabel("To", { exact: true }).fill(to);
}

const apply_button = (where: Locator) => where.getByRole("button", { name: "Apply" });

// Acceptance criterion 1.
test("this week, overdue and a custom range each show the matching tasks", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { admin } = await agency();
  await openAs(page, admin, "/tasks");
  await expect(titles(page)).toHaveCount(SEEDS.length);
  // The Approval column and the tags are in the list.
  await expect(
    page.locator("main table.tasks thead th", { hasText: "Approval" }),
  ).toHaveCount(1);
  const start = rows(page).filter({ hasText: "Week start" });
  await expect(start.locator("td[data-l='Approval']")).toHaveText("Pending");
  await expect(start.locator("ul.ttags li")).toHaveText(["Print", "Urgent fix"]);
  await expect(
    rows(page).filter({ hasText: "Undated" }).locator("td[data-l='Approval']"),
  ).toHaveText("None");
  await shot(page, "S50", "list-with-approval-and-tags");

  // This week: Monday to Sunday, the dates are spelled out.
  await dueChoice(page, "This week");
  // The month is named twice in a week that runs into the next one.
  await expect(page.getByText(/Monday \d+ (\w+ )?to Sunday \d+ \w+/)).toBeVisible();
  await apply(page, thisWeek.length);
  await expect(page).toHaveURL(/[?&]due=this-week$/);
  await expect(titles(page)).toHaveText(names(thisWeek));
  await expect(groups(page)).toHaveCount(1);
  await expect(groups(page).first()).toContainText("Due");
  await expect(groups(page).first()).toContainText(/This week \(\d+ (\w+ )?to \d+ \w+\)/);
  await expect(count(page)).toHaveText(`${thisWeek.length} of ${SEEDS.length} tasks match`);
  await closePicker(page);
  await shot(page, "S50", "due-this-week-applied");

  // Overdue: before today, and not Completed or Parked.
  await dueChoice(page, "Overdue");
  await apply(page, overdue.length);
  await expect(page).toHaveURL(/[?&]due=overdue$/);
  await expect(titles(page)).toHaveText(names(overdue));
  await expect(groups(page).first()).toContainText("Overdue");
  await closePicker(page);
  await shot(page, "S50", "due-overdue-applied");

  // A custom range: both ends included, either may stay empty.
  const where = await open(page, "Due date");
  await dates(where, inWeek(0), inWeek(3));
  if (!isNarrow(page)) await apply_button(where).click();
  await apply(page, SEEDS.filter((s) => s.due && s.due >= inWeek(0) && s.due <= inWeek(3)).length);
  await expect(page).toHaveURL(new RegExp(`dueFrom=${inWeek(0)}&dueTo=${inWeek(3)}$`));
  await expect(titles(page)).toHaveText(
    names(SEEDS.filter((s) => s.due && s.due >= inWeek(0) && s.due <= inWeek(3))),
  );
  await expect(groups(page).first()).toContainText(" to ");
  await closePicker(page);
  await shot(page, "S50", "due-custom-range-applied");

  // The chip removes it; so does choosing Any date.
  await groups(page).first().getByRole("button", { name: /^Remove Due/ }).click();
  await expect(page).toHaveURL(/\/tasks$/);
  await expect(titles(page)).toHaveCount(SEEDS.length);

  // One open end: from a day on.
  const again = await open(page, "Due date");
  await dates(again, inWeek(6), "");
  if (!isNarrow(page)) await apply_button(again).click();
  await apply(page);
  await expect(page).toHaveURL(new RegExp(`dueFrom=${inWeek(6)}$`));
  await expect(titles(page)).toHaveText(
    names(SEEDS.filter((s) => s.due && s.due >= inWeek(6))),
  );
  expect(errors).toEqual([]);
});

test("a range that ends before it starts cannot be applied and changes nothing", async ({
  page,
}) => {
  const { admin } = await agency();
  await openAs(page, admin, "/tasks");
  const where = await open(page, "Due date");
  await dates(where, inWeek(5), inWeek(1));
  await expect(where.getByRole("alert")).toContainText(
    "The end date must be on or after the start date",
  );
  await expect(where.getByLabel("From", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await expect(where.getByLabel("To", { exact: true })).toHaveAttribute("aria-invalid", "true");
  if (isNarrow(page)) {
    const show = sheet(page).getByRole("button", { name: "Fix the dates to apply" });
    await expect(show).toHaveAttribute("aria-disabled", "true");
    // aria-disabled still takes clicks; it must do nothing.
    await show.click({ force: true });
    await expect(sheet(page)).toBeVisible();
  } else {
    await expect(apply_button(where)).toBeDisabled();
  }
  // In red, with its icon (S122).
  await expect(where.getByRole("alert")).toHaveCSS("color", DANGER);
  await expect(where.getByRole("alert").locator("svg")).toBeVisible();
  await shot(page, "S50", "due-invalid-range");
  await viewShot(page, "S122", "due-invalid-range");
  // The address and the list are as they were.
  await expect(page).toHaveURL(/\/tasks$/);
  await expect(chips(page)).toHaveCount(0);
  if (isNarrow(page)) {
    await sheet(page).getByRole("button", { name: "Close filters" }).click();
    await expect(sheet(page)).toBeHidden();
  } else {
    await closePicker(page);
  }
  await expect(titles(page)).toHaveCount(SEEDS.length);

  // Correcting the end date makes it applicable.
  const again = await open(page, "Due date");
  await dates(again, inWeek(1), inWeek(5));
  await expect(again.getByRole("alert")).toHaveCount(0);
  if (!isNarrow(page)) {
    await expect(apply_button(again)).toBeEnabled();
    await apply_button(again).click();
  }
  await apply(page);
  await expect(page).toHaveURL(new RegExp(`dueFrom=${inWeek(1)}&dueTo=${inWeek(5)}$`));
  await expect(titles(page)).toHaveText(
    names(SEEDS.filter((s) => s.due && s.due >= inWeek(1) && s.due <= inWeek(5))),
  );
});

// Acceptance criterion 2.
test("an approval state and tags combine with the other filters", async ({ page }) => {
  const { admin } = await agency();
  await openAs(page, admin, "/tasks");

  // Tag alone: a task has any of the chosen tags (OR within the field).
  await tick(page, "Tag", ["Print"]);
  await apply(page, 3);
  await expect(titles(page)).toHaveText(["Last Sunday", "Week start", "Next Monday"]);
  await tick(page, "Tag", ["Social"]);
  await apply(page, 4);
  await expect(titles(page)).toHaveText(["Last Sunday", "Week start", "Mid week", "Next Monday"]);
  await expect(groups(page).filter({ hasText: "Tag" })).toContainText("or");

  // AND across fields: an approval state narrows it.
  await tick(page, "Approval", ["Pending"]);
  await apply(page, 2);
  await expect(titles(page)).toHaveText(["Week start", "Next Monday"]);
  await expect(page).toHaveURL(/approval=pending/);
  await expect(page).toHaveURL(/tag=/);

  // Then a due date and a core filter.
  await dueChoice(page, "This week");
  await apply(page, 1);
  await expect(titles(page)).toHaveText(["Week start"]);
  await tick(page, "Client", ["Acme Retail"]);
  await apply(page, 1);
  await closePicker(page);
  await expect(titles(page)).toHaveText(["Week start"]);
  await expect(groups(page)).toHaveCount(4);
  await expect(count(page)).toHaveText(`1 of ${SEEDS.length} tasks match`);
  await shot(page, "S50", "approval-tag-combined");

  // Two approval states are OR within the field.
  await chips(page).getByRole("button", { name: "Clear all" }).click();
  await expect(page).toHaveURL(/\/tasks$/);
  await tick(page, "Approval", ["Approved", "Changes requested"]);
  await apply(page, 2);
  await expect(titles(page)).toHaveText(["Mid week", "Week end"]);
  await closePicker(page);
  await expect(groups(page).first()).toContainText("Approved");
  await expect(groups(page).first()).toContainText("Changes requested");

  // Nothing matches: the usual empty state, with the filters still there.
  await chips(page).getByRole("button", { name: "Clear all" }).click();
  await tick(page, "Tag", ["Social"]);
  await tick(page, "Approval", ["Pending"]);
  await apply(page);
  await closePicker(page);
  await expect(page.getByRole("heading", { name: "No tasks match these filters" })).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  await shot(page, "S50", "empty-result");
});

test("filters persist across reload and a shared link, on the dashboard too", async ({
  page,
}) => {
  const { admin } = await agency();
  const print = await tagId(admin, "Print");
  const link = `due=this-week&approval=pending&tag=${print}`;
  await openAs(page, admin, `/tasks?${link}`);
  await expect(titles(page)).toHaveText(["Week start"]);
  await expect(groups(page)).toHaveCount(3);
  await page.reload();
  await expect(titles(page)).toHaveText(["Week start"]);
  await expect(groups(page)).toHaveCount(3);

  // The same address on the dashboard is the same query over the same bar.
  await page.goto(`/dashboard?${link}`);
  await expect(page.locator("main ul.stats")).toBeVisible();
  await expect(titles(page)).toHaveText(["Week start"]);
  await expect(groups(page)).toHaveCount(3);
  await expect(count(page)).toHaveText(`1 of ${SEEDS.length} tasks match`);
  // The summary counts are for the whole workspace, not for the filters.
  await expect(page.locator('main ul.stats a[data-preset="waiting"] .num')).toHaveText("2");
  await closePicker(page);
  await shot(page, "S50", "dashboard-filtered");

  // Unticking one value on the dashboard keeps the others.
  await closePicker(page);
  await groups(page)
    .filter({ hasText: "Approval" })
    .getByRole("button", { name: "Remove Approval Pending" })
    .click();
  await expect(page).toHaveURL(/\/dashboard\?due=this-week&tag=[\w-]+$/);
  await expect(titles(page)).toHaveText(["Week start"]);
  await expect(groups(page)).toHaveCount(2);
});

test("values in the address that cannot be used are dropped, with a notice", async ({
  page,
}) => {
  const { admin } = await agency();
  await openAs(page, admin, "/tasks?approval=pending&dueFrom=31-31-2026");
  await expect(notice(page)).toContainText(
    "Part of this link was not a valid filter and was ignored.",
  );
  await expect(notice(page)).toContainText(
    "The date range was removed; the other filters were applied.",
  );
  await expect(titles(page)).toHaveText(["Week start", "Next Monday"]);
  await expect(groups(page)).toHaveCount(1);
  await shot(page, "S50", "malformed-values-dropped");

  // A reversed range, an unknown approval state and a malformed tag id.
  await page.goto(`/tasks?dueFrom=${inWeek(5)}&dueTo=${inWeek(1)}&approval=maybe&tag=%00`);
  await expect(notice(page)).toContainText(
    "The date range, the approval filter and the tag filter were removed.",
  );
  await expect(titles(page)).toHaveCount(SEEDS.length);
  await expect(groups(page)).toHaveCount(0);

  // A clean link has no notice, and the notice goes once a filter is changed.
  await page.goto("/tasks?approval=pending");
  await expect(notice(page)).toHaveCount(0);
  await page.goto("/tasks?approval=maybe");
  await expect(notice(page)).toBeVisible();
  await tick(page, "Approval", ["Approved"]);
  await apply(page);
  await expect(titles(page)).toHaveText(["Mid week"]);
  await expect(notice(page)).toHaveCount(0);
});

test("a tag only an unassigned client has is not offered, and forcing it returns nothing", async ({
  page,
}) => {
  const { admin, arjun } = await agency();
  const clinic = await tagId(admin, "Clinic only");
  const print = await tagId(admin, "Print");

  for (const path of ["/tasks", "/dashboard"]) {
    await openAs(page, arjun, `${path}?tag=${clinic}`);
    await expect(chips(page).locator(".tf-chip.warn")).toHaveText("A filter you cannot use");
    await expect(page.getByRole("heading", { name: "No tasks to show" })).toBeVisible();
    await expect(rows(page)).toHaveCount(0);
    await expect(count(page)).toHaveText("0 tasks");
    // No tag name, no task, no total of the hidden client's work.
    await expect(page.locator("main")).not.toContainText("Clinic only");
    await expect(page.locator("main")).not.toContainText("Next Monday");
    const html = await (await page.request.get(`${path}?tag=${clinic}`)).text();
    expect(html).not.toContain("Clinic only");
    expect(html).not.toContain("Next Monday");
    await shot(page, "S50", `tag-cannot-use-${path.slice(1)}`);

    await chips(page).getByRole("button", { name: "Remove the filter you cannot use" }).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(chips(page)).toHaveCount(0);
  }

  // The options are the tags on the Manager's own tasks only.
  await openAs(page, arjun, "/tasks");
  const where = await open(page, "Tag");
  await expect(where.locator("label.tf-opt")).toHaveText([
    "Print",
    "Social",
    "Urgent fix",
  ]);
  await expect(where).not.toContainText("Clinic only");
  await shot(page, "S50", "tag-options-for-a-manager");
  await closePicker(page);

  // A tag on both a visible and a hidden task lists only the visible one.
  await page.goto(`/tasks?tag=${print}`);
  await expect(titles(page)).toHaveText(["Last Sunday", "Week start"]);
  await expect(page.locator("main")).not.toContainText("Next Monday");
});

test("another workspace's tag returns nothing, even for an Admin", async ({ page }) => {
  const { admin } = await agency();
  const other = await studio();
  const otherNeha = await addMember(other.admin, "Omar Sheikh", "MEMBER");
  await addTasks(other.admin, [
    { title: "Foreign secret", owner: otherNeha, tags: ["Foreign only"] },
  ]);
  const foreign = await tagId(other.admin, "Foreign only");
  await openAs(page, admin, `/tasks?tag=${foreign}`);
  await expect(chips(page).locator(".tf-chip.warn")).toHaveText("A filter you cannot use");
  await expect(rows(page)).toHaveCount(0);
  await expect(count(page)).toHaveText("0 tasks");
  const html = await page.content();
  expect(html).not.toContain("Foreign secret");
  expect(html).not.toContain("Foreign only");
  // The Admin's own picker lists only the workspace's own tags.
  const where = await open(page, "Tag");
  await expect(where.locator("label.tf-opt")).toHaveText([
    "Clinic only",
    "Print",
    "Social",
    "Urgent fix",
  ]);
});

test("a workspace with no tags says so in the tag picker", async ({ page }) => {
  const { admin, arjun, acme } = await studio();
  await addTasks(admin, [{ title: "Plain task", owner: arjun, clientId: acme }]);
  await openAs(page, admin, "/tasks");
  const where = await open(page, "Tag");
  await expect(where).toContainText(
    "No tags exist yet. Add tags on a task and they appear here.",
  );
  await expect(where.locator("label.tf-opt")).toHaveCount(0);
  await shot(page, "S50", "tag-picker-no-tags");
  // The approval picker is always the four states, with no search box.
  const approval = await open(page, "Approval");
  await expect(approval.locator("label.tf-opt")).toHaveText([
    "None",
    "Pending",
    "Approved",
    "Changes requested",
  ]);
});
