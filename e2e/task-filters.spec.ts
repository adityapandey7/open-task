// S49: the six core filters on /tasks and /dashboard.
import { expect, test, type Page } from "@playwright/test";
import {
  addMember,
  addProject,
  addTasks,
  openAs,
  shot,
  studio,
} from "./client-work-db";
import { isNarrow } from "./helpers";

const bar = (page: Page) => page.locator("main .tf-bar");
const chips = (page: Page) => bar(page).locator(".tf-chips");
const groups = (page: Page) => chips(page).locator(".tf-group");
const rows = (page: Page) => page.locator("main table.tasks tbody tr");
const titles = (page: Page) => rows(page).locator("td.title");
const sheet = (page: Page) => page.getByRole("dialog", { name: "Filters" });
const count = (page: Page) => bar(page).locator("p.tf-count");

type Field =
  | "Client"
  | "Project"
  | "Assignee"
  | "Assigned by"
  | "Status"
  | "Priority";

/** The workspace of the mockups, with tasks that differ in every filterable way. */
async function agency() {
  const all = await studio();
  const { admin, arjun, rahul, acme, greenleaf, northstar } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const launch = await addProject(admin, acme, "Store launch");
  await addTasks(admin, [
    {
      title: "Menu posters",
      owner: neha,
      assignedBy: arjun,
      clientId: acme,
      projectId: launch,
      priority: "HIGH",
      status: "Under review",
      due: "2030-01-10",
    },
    {
      title: "Banner set",
      owner: neha,
      clientId: greenleaf,
      priority: "HIGH",
      status: "Not started",
      due: "2030-01-11",
    },
    {
      title: "Price flyer",
      owner: rahul,
      assignedBy: arjun,
      clientId: acme,
      projectId: launch,
      priority: "URGENT",
      status: "In progress",
      due: "2030-01-12",
    },
    {
      title: "Social posts",
      owner: arjun,
      clientId: greenleaf,
      priority: "MEDIUM",
      status: "In progress",
      due: "2030-01-13",
    },
    {
      title: "Clinic site",
      owner: rahul,
      clientId: northstar,
      priority: "HIGH",
      status: "In progress",
      due: "2030-01-14",
    },
    { title: "Internal admin", owner: admin, priority: "LOW", due: "2030-01-15" },
  ]);
  return { ...all, neha, launch };
}

/**
 * Ticks values: desktop applies on each tick in a popover, a phone ticks in the
 * Filters sheet and applies with "Show N tasks".
 */
async function choose(page: Page, picks: [Field, string][]) {
  if (isNarrow(page)) {
    await bar(page).getByRole("button", { name: /^Filters/ }).click();
    await expect(sheet(page)).toBeVisible();
    for (const [field, label] of picks) {
      const section = sheet(page)
        .locator("details.tf-acc")
        .filter({ has: page.locator("summary", { hasText: new RegExp(`^${field}`) }) });
      if ((await section.getAttribute("open")) === null) {
        await section.locator("summary").click();
      }
      await section.getByRole("checkbox", { name: label }).check();
    }
    return;
  }
  for (const [field, label] of picks) {
    const button = bar(page)
      .locator(".tf-desk")
      .getByRole("button", { name: new RegExp(`^${field}`) });
    if ((await button.getAttribute("aria-expanded")) !== "true") {
      await button.click();
    }
    const picker = page.getByRole("group", { name: `${field} filter` });
    await picker.getByRole("checkbox", { name: label }).check();
    // Each tick is applied: the address follows before the next one.
    await expect(page).toHaveURL(/[?&](client|project|assignee|assignedBy|status|priority)=/);
  }
}

/** On a phone, applies the sheet; on a desktop it is already applied. */
async function apply(page: Page, shown?: number) {
  if (!isNarrow(page)) return;
  const show = sheet(page).getByRole("button", { name: /^Show/ });
  if (shown !== undefined) {
    await expect(show).toHaveText(`Show ${shown} ${shown === 1 ? "task" : "tasks"}`);
  }
  await show.click();
  await expect(sheet(page)).toBeHidden();
}

// Acceptance criterion 1.
test("filters for client, project, assignee, assigned by, status and priority combine", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { admin } = await agency();
  await openAs(page, admin, "/tasks");
  await expect(titles(page)).toHaveCount(6);
  await expect(chips(page)).toHaveCount(0);

  // One field: Acme's two tasks.
  await choose(page, [["Client", "Acme Retail"]]);
  await apply(page, 2);
  await expect(page).toHaveURL(/[?&]client=[\w-]+$/);
  await expect(titles(page)).toHaveText(["Menu posters", "Price flyer"]);
  await expect(groups(page)).toHaveCount(1);
  await expect(groups(page).first()).toContainText("Client");
  await expect(groups(page).first()).toContainText("Acme Retail");
  await expect(count(page)).toHaveText("2 of 6 tasks match");

  // Values inside one field are OR: GreenLeaf adds its two.
  await choose(page, [["Client", "GreenLeaf Foods"]]);
  // Desktop: the Client popover is still open, the list already updated. Phone:
  // the sheet is open with "Show 4 tasks" not yet pressed.
  if (!isNarrow(page)) await expect(titles(page)).toHaveCount(4);
  else {
    await expect(
      sheet(page).getByRole("button", { name: "Show 4 tasks" }),
    ).toBeVisible();
  }
  await shot(page, "S49", isNarrow(page) ? "sheet-open" : "picker-open");
  await apply(page, 4);
  await expect(titles(page)).toHaveCount(4);
  await expect(groups(page).first()).toContainText("or");

  // Across fields they are AND: all six narrow it to one task.
  await choose(page, [
    ["Project", "Store launch"],
    ["Assignee", "Neha Iyer"],
    ["Assigned by", "Arjun Mehta"],
    ["Status", "Under review"],
    ["Priority", "High"],
  ]);
  await apply(page, 1);
  // Close the open popover (Escape), so the chips under it can be reached.
  await page.keyboard.press("Escape");
  await expect(page.locator("main .tf-pop")).toHaveCount(0);
  await expect(titles(page)).toHaveText(["Menu posters"]);
  await expect(groups(page)).toHaveCount(6);
  await expect(count(page)).toHaveText("1 of 6 tasks match");
  await shot(page, "S49", "all-six-filters");

  // A chip removes one value: Priority goes, the rest still hold.
  await groups(page)
    .filter({ hasText: "Priority" })
    .getByRole("button", { name: "Remove Priority High" })
    .click();
  await expect(groups(page)).toHaveCount(5);
  await expect(titles(page)).toHaveText(["Menu posters"]);

  // Clear all shows everything again.
  await chips(page).getByRole("button", { name: "Clear all" }).click();
  await expect(page).toHaveURL(/\/tasks$/);
  await expect(titles(page)).toHaveCount(6);
  await expect(chips(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("the dashboard has the same bar over the same query", async ({ page }) => {
  const { admin } = await agency();
  await openAs(page, admin, "/dashboard");
  await expect(page.locator("main ul.stats")).toBeVisible();
  await choose(page, [
    ["Client", "Acme Retail"],
    ["Priority", "Urgent"],
  ]);
  await apply(page, 1);
  await expect(page).toHaveURL(/\/dashboard\?client=[\w-]+&priority=urgent$/);
  await expect(titles(page)).toHaveText(["Price flyer"]);
  await expect(groups(page)).toHaveCount(2);
  await expect(count(page)).toHaveText("1 of 6 tasks match");
  // Summary counts are for the whole workspace, not for the filters.
  await expect(page.locator('main ul.stats a[data-preset="open"] .num')).toHaveText("6");
  await page.keyboard.press("Escape");
  await expect(page.locator("main .tf-pop")).toHaveCount(0);
  await shot(page, "S49", "dashboard-filtered");
  await chips(page).getByRole("button", { name: "Clear all" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(titles(page)).toHaveCount(6);
});

test("a change of filters returns the list to page 1", async ({ page }) => {
  const { admin, acme, neha } = await agency();
  await addTasks(
    admin,
    Array.from({ length: 30 }, (_, i) => ({
      title: `Bulk ${i + 1}`,
      owner: neha,
      clientId: acme,
      priority: "LOW",
      due: "2031-01-01",
    })),
  );
  await openAs(page, admin, "/tasks?page=2");
  await expect(page.locator("main nav.pager").getByRole("status")).toContainText(
    "Page 2 of 2",
  );
  await choose(page, [["Priority", "Low"]]);
  await apply(page);
  await expect(page).not.toHaveURL(/page=/);
  await expect(page).toHaveURL(/priority=low/);
  await expect(page.locator("main nav.pager").getByRole("status")).toContainText(
    "Page 1 of 2",
  );
});

// Acceptance criterion 2.
test("filters persist across reload, Back and a shared link", async ({ page }) => {
  const { admin, acme } = await agency();
  await openAs(page, admin, `/tasks?client=${acme}&priority=high`);
  await expect(titles(page)).toHaveText(["Menu posters"]);
  await expect(groups(page)).toHaveCount(2);
  await shot(page, "S49", "from-a-link");

  await page.reload();
  await expect(titles(page)).toHaveText(["Menu posters"]);
  await expect(groups(page)).toHaveCount(2);
  await expect(page).toHaveURL(new RegExp(`client=${acme}&priority=high$`));

  // Change a filter, then Back returns to the one before.
  await choose(page, [["Status", "Under review"]]);
  await apply(page);
  await expect(page).toHaveURL(/status=/);
  await expect(groups(page)).toHaveCount(3);
  await page.goBack();
  await expect(page).not.toHaveURL(/status=/);
  await expect(groups(page)).toHaveCount(2);
  await expect(titles(page)).toHaveText(["Menu posters"]);
  await page.goForward();
  await expect(page).toHaveURL(/status=/);
  await expect(groups(page)).toHaveCount(3);

  // The dashboard keeps them too.
  await page.goto(`/dashboard?assignee=${admin.membershipId}`);
  await expect(titles(page)).toHaveText(["Internal admin"]);
  await page.reload();
  await expect(titles(page)).toHaveText(["Internal admin"]);
  await expect(groups(page)).toHaveCount(1);
});

// Acceptance criterion 3.
test("a value the viewer may not use returns no data and is not named", async ({
  page,
}) => {
  const { arjun, northstar } = await agency();
  for (const path of ["/tasks", "/dashboard"]) {
    await openAs(page, arjun, `${path}?client=${northstar}`);
    await expect(chips(page).locator(".tf-chip.warn")).toHaveText(
      "A filter you cannot use",
    );
    await expect(
      page.getByRole("heading", { name: "No tasks to show" }),
    ).toBeVisible();
    await expect(
      page.getByText("One filter in this link is not available to you"),
    ).toBeVisible();
    await expect(rows(page)).toHaveCount(0);
    // No total, no name, no hint that it exists.
    await expect(count(page)).toHaveText("0 tasks");
    await expect(page.locator("main")).not.toContainText("Northstar");
    await expect(page.locator("main")).not.toContainText("Clinic site");
    const html = await (await page.request.get(`${path}?client=${northstar}`)).text();
    expect(html).not.toContain("Northstar Clinics");
    expect(html).not.toContain("Clinic site");
    await shot(page, "S49", `cannot-use-${path.slice(1)}`);

    // Removing it restores the viewer's own list.
    await chips(page).getByRole("button", { name: "Remove the filter you cannot use" }).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(titles(page)).toHaveCount(4);
    await expect(chips(page)).toHaveCount(0);
  }
});

test("another workspace's client id returns nothing, even for an Admin", async ({
  page,
}) => {
  const { admin } = await agency();
  const other = await studio();
  await addTasks(other.admin, [
    { title: "Foreign secret", owner: other.admin, clientId: other.acme },
  ]);
  await openAs(page, admin, `/tasks?client=${other.acme}`);
  await expect(chips(page).locator(".tf-chip.warn")).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  await expect(count(page)).toHaveText("0 tasks");
  const html = await page.content();
  expect(html).not.toContain("Foreign secret");
});

test("the options offered are only what the viewer may see", async ({ page }) => {
  test.skip(isNarrow(page), "the same options are asserted on the desktop run");
  const { arjun, admin } = await agency();
  await openAs(page, arjun, "/tasks");
  await bar(page).locator(".tf-desk").getByRole("button", { name: /^Client/ }).click();
  const picker = page.getByRole("group", { name: "Client filter" });
  await expect(picker.locator("label.tf-opt")).toHaveText([
    "Acme Retail",
    "GreenLeaf Foods",
  ]);
  await expect(picker).not.toContainText("Northstar");
  await shot(page, "S49", "manager-client-options");
  // Escape closes it.
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await openAs(page, admin, "/tasks");
  await bar(page).locator(".tf-desk").getByRole("button", { name: /^Client/ }).click();
  await expect(
    page.getByRole("group", { name: "Client filter" }).locator("label.tf-opt"),
  ).toHaveCount(4);
});
