// S47: the dashboard summary bar and the My Work / Dashboard toggle.
import { expect, test, type Page } from "@playwright/test";
import { presetHref } from "../src/lib/dashboard.ts";
import { addDays, localToday } from "../src/lib/work-day.ts";
import { query } from "./auth-db";
import {
  addApproval,
  addMember,
  addTasks,
  addVersion,
  alert,
  DANGER,
  newAdmin,
  openAs,
  shot,
  statusIds,
  studio,
} from "./client-work-db";
import { button, heading, isNarrow, menu } from "./helpers";

const today = localToday(new Date());
const iso = (offset: number) =>
  addDays(today, offset).toISOString().slice(0, 10);

const DENIED = "You do not have access to this page";

const card = (page: Page, preset: string) =>
  page.locator(`main ul.stats a[data-preset="${preset}"]`);
const number = (page: Page, preset: string) =>
  card(page, preset).locator(".num");
const rows = (page: Page) => page.locator("main table.tasks tbody tr");
const titles = (page: Page) => rows(page).locator("td.title");
const pager = (page: Page) => page.locator("main nav.pager");
const chip = (page: Page) => page.locator("main .fchip");
const toggle = (page: Page) =>
  page.locator('main nav[aria-label="Switch between My Work and Dashboard"]');

/** The links of the main navigation, opening the menu on a phone. */
async function navigation(page: Page) {
  if (isNarrow(page)) {
    if (!(await menu(page).isVisible())) {
      await button(page, "Open menu").click();
    }
    await expect(menu(page)).toBeVisible();
    return menu(page).getByRole("navigation", { name: "Main" });
  }
  return page.getByRole("navigation", { name: "Main" });
}

/** The workspace of the mockup, with tasks that fall in each card. */
async function agency() {
  const all = await studio();
  const { admin, arjun, rahul, acme, greenleaf, northstar, tidal } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const farah = await addMember(admin, "Farah Khan", "GUEST");
  const keys = await addTasks(admin, [
    // Due today.
    { title: "Due today A", owner: neha, clientId: acme, due: iso(0) },
    // Overdue.
    {
      title: "Overdue B",
      owner: neha,
      clientId: acme,
      status: "In progress",
      due: iso(-1),
    },
    {
      title: "Overdue C",
      owner: rahul,
      clientId: northstar,
      status: "In progress",
      due: iso(-4),
    },
    // Waiting for the client's decision.
    {
      title: "Waiting D",
      owner: arjun,
      clientId: greenleaf,
      status: "Waiting for client",
      due: iso(3),
    },
    // Not open: parked, though long overdue.
    {
      title: "Parked E",
      owner: admin,
      clientId: tidal,
      status: "Parked",
      due: iso(-9),
    },
    // Completed this week.
    { title: "Done F", owner: admin, clientId: tidal, status: "Completed" },
    // No client: only an Admin may see it.
    { title: "No client G", owner: admin },
  ]);
  const version = await addVersion(admin, keys[3], {
    version: 1,
    of: "https://example.com/proof",
    by: admin,
    added: new Date(Date.now() - 86_400_000).toISOString(),
    shared: new Date(Date.now() - 86_400_000).toISOString(),
  });
  await addApproval(admin, keys[3], version, {
    status: "PENDING",
    requestedBy: admin,
    requested: new Date(Date.now() - 3_600_000).toISOString(),
  });
  return { ...all, neha, farah };
}

// Acceptance criterion 1.
test("an Admin sees the five counts for every permitted task", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { admin } = await agency();
  await openAs(page, admin, "/dashboard");
  await expect(heading(page, "Dashboard")).toBeVisible();
  await expect(
    page.getByText("Workspace health across all clients."),
  ).toBeVisible();

  const expected: [string, string, string][] = [
    ["open", "5", "Open"],
    ["due-today", "1", "Due today"],
    ["overdue", "2", "Overdue"],
    ["waiting", "1", "Waiting for client approval"],
    ["completed-week", "1", "Completed this week"],
  ];
  await expect(page.locator("main ul.stats li")).toHaveCount(5);
  for (const [preset, count, label] of expected) {
    await expect(number(page, preset)).toHaveText(count);
    await expect(card(page, preset).locator(".lbl")).toHaveText(label);
  }
  // Under the bar: the list of every task, with no filter chip.
  await expect(page.getByRole("heading", { level: 2, name: /^All tasks/ })).toContainText(
    "7 tasks",
  );
  await expect(chip(page)).toHaveCount(0);
  await expect(titles(page)).toHaveCount(7);
  await expect(pager(page).getByRole("status")).toHaveText(
    "1 to 7 of 7 tasks. Page 1 of 1.",
  );
  // The dashboard has no "New task" button.
  await expect(
    page.locator("main").getByRole("link", { name: "New task" }),
  ).toHaveCount(0);
  await shot(page, "S47");
  expect(errors).toEqual([]);
});

test("a Manager's counts cover the assigned clients only", async ({ page }) => {
  const { arjun } = await agency();
  await openAs(page, arjun, "/dashboard");
  await expect(
    page.getByText("Workspace health for your assigned clients."),
  ).toBeVisible();
  await expect(number(page, "open")).toHaveText("3");
  await expect(number(page, "due-today")).toHaveText("1");
  await expect(number(page, "overdue")).toHaveText("1");
  await expect(number(page, "waiting")).toHaveText("1");
  await expect(number(page, "completed-week")).toHaveText("0");
  // 0 is muted but still a link.
  await expect(card(page, "completed-week")).toHaveClass(/zero/);
  await expect(titles(page)).toHaveCount(3);
  await shot(page, "S47", "manager");
});

// Acceptance criterion 2.
test("clicking a count shows a list with exactly that many tasks", async ({
  page,
}) => {
  const { admin } = await agency();
  await openAs(page, admin, "/dashboard");
  const cases: [string, string, string[], RegExp][] = [
    ["open", "5", [], /open=1/],
    ["due-today", "1", ["Due today A"], /due=today/],
    ["overdue", "2", ["Overdue C", "Overdue B"], /due=overdue/],
    ["waiting", "1", ["Waiting D"], /approval=pending/],
    ["completed-week", "1", ["Done F"], /done=this-week/],
  ];
  for (const [preset, count, expectedTitles, url] of cases) {
    await card(page, preset).click();
    await expect(page).toHaveURL(url);
    await expect(card(page, preset)).toHaveAttribute("aria-current", "true");
    await expect(card(page, preset).locator(".sub")).toHaveText(
      "Showing in the list",
    );
    // The number in the card is the list's total, on the heading, in the pager
    // and in the rows.
    await expect(number(page, preset)).toHaveText(count);
    await expect(
      page.locator("main #list-h .count"),
    ).toHaveText(`${count} ${count === "1" ? "task" : "tasks"}`);
    await expect(titles(page)).toHaveCount(Number(count));
    await expect(pager(page).getByRole("status")).toHaveText(
      `1 to ${count} of ${count} ${count === "1" ? "task" : "tasks"}. Page 1 of 1.`,
    );
    if (preset === "waiting") {
      // Approval is a filter of the bar (S50), so the bar's chip says it.
      await expect(chip(page)).toHaveCount(0);
      await expect(page.locator("main .tf-chips .tf-group")).toContainText("Pending");
    } else {
      await expect(chip(page)).toContainText("Clear filter");
    }
    if (expectedTitles.length) {
      await expect(titles(page)).toHaveText(expectedTitles);
    }
    if (preset === "overdue") {
      // Red, and in words: how late each one is (S122).
      const due = rows(page).locator("td .urgent + .sub");
      await expect(due).toHaveText(["4 days late", "1 day late"]);
      await expect(due.first().locator("xpath=../span[1]")).toHaveCSS("color", DANGER);
      await shot(page, "S47", "overdue");
      await shot(page, "S122", "overdue");
    }
  }

  // Only one card is chosen at a time; Clear filter shows everything again.
  await expect(page.locator('main ul.stats a[aria-current="true"]')).toHaveCount(1);
  await chip(page).getByRole("link", { name: "Clear filter" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(chip(page)).toHaveCount(0);
  await expect(titles(page)).toHaveCount(7);

  // Back and reload keep the filter.
  await card(page, "overdue").click();
  await expect(titles(page)).toHaveCount(2);
  await page.reload();
  await expect(titles(page)).toHaveCount(2);
  await expect(card(page, "overdue")).toHaveAttribute("aria-current", "true");
  await page.goBack();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(titles(page)).toHaveCount(7);
});

test("a count of 0 can be clicked and shows an honest empty list", async ({
  page,
}) => {
  const { rahul } = await agency();
  await openAs(page, rahul, "/dashboard");
  await expect(number(page, "due-today")).toHaveText("0");
  await card(page, "due-today").click();
  await expect(page).toHaveURL(/due=today/);
  // Named after the count that was clicked, with a way back (S122).
  const list = page.locator("main section.dashlist");
  await expect(
    list.getByRole("heading", { name: "No tasks due today", exact: true }),
  ).toBeVisible();
  await expect(list).toContainText(
    "None of your clients' tasks are due today. Completed and parked tasks are not counted.",
  );
  await expect(chip(page)).toContainText("Due today");
  await expect(number(page, "due-today")).toHaveText("0");
  await expect(rows(page)).toHaveCount(0);
  await shot(page, "S47", "click-zero");
  await shot(page, "S122", "click-zero");
  await list.getByRole("link", { name: "Show all tasks" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(rows(page)).not.toHaveCount(0);
});

test("a hand-made address filters too, and a Manager's scope still holds", async ({
  page,
}) => {
  const { arjun, northstar } = await agency();
  await openAs(page, arjun, `/dashboard?client=${northstar}&open=1`);
  // Not one of the five counts: a plain "Filtered" chip. Northstar is not the
  // Manager's client, so (S49) the value is "a filter you cannot use" and
  // nothing is returned.
  await expect(chip(page)).toContainText("Filtered");
  await expect(page.getByText("No tasks to show")).toBeVisible();
  await expect(page.locator('main ul.stats a[aria-current="true"]')).toHaveCount(0);
  // Rubbish in the address is dropped, not an error.
  await page.goto("/dashboard?due=nonsense&page=-4&open=1&open=1&client=%00");
  await expect(heading(page, "Dashboard")).toBeVisible();
  await expect(titles(page)).toHaveCount(3);
});

test("a workspace with no tasks shows real zeros and the empty copy", async ({
  page,
}) => {
  const admin = await newAdmin();
  await openAs(page, admin, "/dashboard");
  for (const preset of ["open", "due-today", "overdue", "waiting", "completed-week"]) {
    await expect(number(page, preset)).toHaveText("0");
  }
  // The list says so too (the attention panel above it has its own copy, S48).
  const list = page.locator("main section.dashlist");
  await expect(list.getByText("No tasks yet")).toBeVisible();
  // The first thing to do is right there, and no "0 tasks" beside the heading (S122).
  await expect(list.getByRole("link", { name: "New task" })).toHaveAttribute(
    "href",
    "/tasks/new",
  );
  await expect(list.locator("#list-h")).toHaveText("All tasks");
  await shot(page, "S47", "empty-workspace");
  await shot(page, "S122", "empty-workspace");
});

test("a Manager with no client has zeros and is told why", async ({ page }) => {
  const admin = await newAdmin();
  const manager = await addMember(admin, "Arjun Mehta", "MANAGER");
  await openAs(page, manager, "/dashboard");
  await expect(number(page, "open")).toHaveText("0");
  await expect(
    page
      .locator("main section.dashlist")
      .getByText("A workspace Admin needs to assign you to a client."),
  ).toBeVisible();
  await shot(page, "S47", "empty-manager");
});

test("large counts get thousands separators and still match the list", async ({
  page,
}) => {
  const { admin, acme, neha } = await agency();
  const ids = await statusIds(admin);
  await query(
    `WITH bump AS (
       UPDATE workspaces SET last_task_number = last_task_number + $2
       WHERE id = $1 RETURNING last_task_number AS last)
     INSERT INTO tasks (id, workspace_id, number, title, description, client_id,
       owner_id, assigned_by_id, status_id, priority, due_date, visibility, updated_at)
     SELECT gen_random_uuid(), $1, bump.last - $2 + g, 'Bulk ' || g, '', $3, $4, $5,
       $6, 'MEDIUM', $7::date, 'INTERNAL'::"Visibility", now()
     FROM bump, generate_series(1, $2::int) g`,
    [
      admin.workspaceId,
      1250,
      acme,
      neha.membershipId,
      admin.membershipId,
      ids.get("In progress"),
      iso(-2),
    ],
  );
  await openAs(page, admin, "/dashboard");
  await expect(number(page, "overdue")).toHaveText("1,252");
  await expect(number(page, "open")).toHaveText("1,255");
  await shot(page, "S47", "large-counts");
  await card(page, "overdue").click();
  await expect(page.locator("main #list-h .count")).toHaveText("1,252 tasks");
  await expect(pager(page).getByRole("status")).toHaveText(
    "1 to 25 of 1,252 tasks. Page 1 of 51.",
  );
  await pager(page).getByRole("link", { name: "Next" }).click();
  await expect(pager(page).getByRole("status")).toHaveText(
    "26 to 50 of 1,252 tasks. Page 2 of 51.",
  );
  // The filter stays across pages.
  await expect(card(page, "overdue")).toHaveAttribute("aria-current", "true");
  await expect(chip(page)).toContainText("Overdue");
});

test("when the list cannot load the counts stay and no zero is drawn for it", async ({
  page,
}) => {
  const { admin } = await agency();
  // A category the app cannot read breaks the list, which reads it; the
  // counts only filter on the categories they know, and this status is open
  // either way.
  await query(`ALTER TYPE "StatusCategory" ADD VALUE IF NOT EXISTS 'BROKEN'`);
  await query(
    "UPDATE task_statuses SET category = 'BROKEN' WHERE workspace_id = $1 AND name = 'Waiting for client'",
    [admin.workspaceId],
  );
  await openAs(page, admin, "/dashboard");
  await expect(number(page, "overdue")).toHaveText("2");
  const failed = alert(page);
  await expect(failed).toContainText("We could not load the task list.");
  await expect(failed).toHaveCount(1);
  await shot(page, "S47", "error-list");

  // Behind a chosen count, the message says which tasks and keeps the chip (S122).
  await query(
    `UPDATE tasks SET status_id = s.id FROM task_statuses s
     WHERE tasks.workspace_id = $1 AND tasks.title = 'Overdue C'
       AND s.workspace_id = $1 AND s.name = 'Waiting for client'`,
    [admin.workspaceId],
  );
  await page.goto(presetHref("overdue"));
  await expect(failed).toHaveText(
    "We could not load the overdue tasks. The count above is still correct.",
  );
  await expect(chip(page)).toContainText("Overdue");
  await expect(chip(page).getByRole("link", { name: "Clear filter" })).toBeVisible();
  await expect(page.locator("main .dashlist .status-note")).toHaveText(
    "The list is not showing 2 tasks yet.",
  );
  await expect(card(page, "overdue")).toHaveAttribute("aria-current", "true");
  await expect(number(page, "overdue")).toHaveText("2");
  await shot(page, "S122", "error-overdue-list");

  // Fixed, Try again brings it back.
  await query(
    "UPDATE task_statuses SET category = 'WAITING' WHERE workspace_id = $1 AND name = 'Waiting for client'",
    [admin.workspaceId],
  );
  await button(page, "Try again").click();
  await expect(titles(page)).toHaveText(["Overdue C", "Overdue B"]);
  await chip(page).getByRole("link", { name: "Clear filter" }).click();
  await expect(titles(page)).toHaveCount(7);
});

// Acceptance criterion 3.
test("a Manager moves between My Work and the dashboard with the toggle", async ({
  page,
}) => {
  const { arjun } = await agency();
  await openAs(page, arjun, "/home");
  await expect(heading(page, "My Work")).toBeVisible();
  const links = toggle(page).getByRole("link");
  await expect(links).toHaveText(["My Work", "Dashboard"]);
  await expect(links.nth(0)).toHaveAttribute("aria-current", "page");
  await expect(links.nth(1)).not.toHaveAttribute("aria-current", "page");
  await shot(page, "S47", "toggle-mywork");

  await links.nth(1).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(heading(page, "Dashboard")).toBeVisible();
  await expect(links).toHaveText(["My Work", "Dashboard"]);
  await expect(links.nth(1)).toHaveAttribute("aria-current", "page");
  await expect(links.nth(0)).not.toHaveAttribute("aria-current", "page");
  await shot(page, "S47", "toggle-dashboard");

  await links.nth(0).click();
  await expect(page).toHaveURL(/\/home$/);
  await expect(heading(page, "My Work")).toBeVisible();
});

test("the Dashboard item sits right after My Work in the navigation", async ({
  page,
}) => {
  const { admin, arjun } = await agency();
  for (const person of [admin, arjun]) {
    await openAs(page, person, "/home");
    const labels = (await (await navigation(page)).getByRole("link").allInnerTexts()).map(
      (text) => text.trim(),
    );
    expect(labels.slice(0, 3)).toEqual(["My Work", "Dashboard", "Tasks"]);
    await page.reload();
  }
});

// Acceptance criterion 4.
test("a Member and a Guest are refused the dashboard and see no way to it", async ({
  page,
}) => {
  const { neha, farah } = await agency();
  for (const person of [neha, farah]) {
    await openAs(page, person, "/home");
    await expect(heading(page, "My Work")).toBeVisible();
    await expect(toggle(page)).toHaveCount(0);
    const nav = await navigation(page);
    await expect(nav.getByRole("link", { name: "Dashboard" })).toHaveCount(0);

    await page.goto("/dashboard");
    await expect(heading(page, DENIED)).toBeVisible();
    // Nothing of the workspace is on the page, in the browser or on the wire.
    await expect(page.locator("main ul.stats")).toHaveCount(0);
    await expect(page.locator("main table.tasks")).toHaveCount(0);
    const html = await (await page.request.get("/dashboard?open=1")).text();
    expect(html).not.toContain("Summary of permitted tasks");
    for (const secret of ["Overdue B", "Due today A", "Waiting D"]) {
      expect(html).not.toContain(secret);
    }
    await shot(page, "S47", `denied-${person === neha ? "member" : "guest"}`);
  }
});

test("a Client user who opens the dashboard goes to their portal", async ({
  page,
}) => {
  const { admin, acme } = await agency();
  const anita = await addMember(admin, "Anita Rao", "CLIENT", acme);
  await openAs(page, anita, "/portal");
  await page.goto("/dashboard?open=1");
  await expect(page).toHaveURL(/\/portal$/);
  await expect(page.locator("main ul.stats")).toHaveCount(0);
  const html = await page.content();
  expect(html).not.toContain("Summary of permitted tasks");
});
