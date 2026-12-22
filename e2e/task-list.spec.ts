// S17: the task list.
import { expect, test, type Page } from "@playwright/test";
import {
  addClient,
  addMember,
  addProject,
  addTasks,
  alert,
  holdNavigation,
  newAdmin,
  openAs,
  prefetched,
  shot,
  status,
  studio,
  type Member,
} from "./client-work-db";
import {
  breakServerCalls,
  button,
  heading,
  holdServerCalls,
  isNarrow,
} from "./helpers";

const rows = (page: Page) =>
  page.locator("main table.tasks tbody tr").filter({ visible: true });
const titles = (page: Page) => rows(page).locator("td.title");
const pager = (page: Page) =>
  page.locator("main nav.pager").filter({ visible: true });
const summary = (page: Page) => pager(page).getByRole("status");
const next = (page: Page) => button(page, "Next");
const previous = (page: Page) => button(page, "Previous");
const sort = (page: Page) =>
  page.locator(isNarrow(page) ? "main .mobilesort button" : "main .sortbtn");
const newTask = (page: Page) =>
  page.locator("main").getByRole("link", { name: "New task" });

/** The tasks of the mockup. */
async function agency() {
  const all = await studio();
  const { admin, arjun, rahul, acme, greenleaf, northstar, tidal } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const farah = await addMember(admin, "Farah Khan", "GUEST");
  const launch = await addProject(admin, acme, "Store launch, Pune");
  const diwali = await addProject(admin, greenleaf, "Diwali campaign");
  await addTasks(admin, [
    {
      title: "Send December content calendar",
      owner: neha,
      clientId: acme,
      status: "Waiting for client",
      due: "2026-12-04",
    },
    {
      title: "Fix price errors on the store launch flyer",
      owner: farah,
      clientId: acme,
      projectId: launch,
      status: "Changes requested",
      priority: "URGENT",
      due: "2026-12-08",
    },
    {
      title: "Clinic brochure print proof",
      owner: rahul,
      clientId: northstar,
      status: "Under review",
      priority: "HIGH",
      due: "2026-12-10",
    },
    {
      title: "Schedule week 50 social posts",
      owner: arjun,
      clientId: greenleaf,
      status: "In progress",
      due: "2026-12-11",
    },
    {
      title: "Design Diwali hamper banner set",
      owner: neha,
      clientId: greenleaf,
      projectId: diwali,
      priority: "HIGH",
      due: "2026-12-15",
    },
    {
      title: "Archive November campaign files",
      owner: admin,
      clientId: tidal,
      status: "Completed",
      priority: "LOW",
      due: "2026-12-22",
    },
    { title: "Renew studio software licences", owner: admin },
  ]);
  return { ...all, neha, farah };
}

const ALL = [
  "Send December content calendar",
  "Fix price errors on the store launch flyer",
  "Clinic brochure print proof",
  "Schedule week 50 social posts",
  "Design Diwali hamper banner set",
  "Archive November campaign files",
  "Renew studio software licences",
];

// Acceptance criterion 1.
test("an Admin sees all tasks with their details", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { admin } = await agency();
  await openAs(page, admin, "/tasks");
  await expect(page.getByText("All tasks in the workspace.")).toBeVisible();
  await expect(newTask(page)).toBeVisible();
  await expect(titles(page)).toHaveText(ALL);
  await expect(rows(page).nth(1).locator("td")).toHaveText([
    "T-2",
    "Fix price errors on the store launch flyer",
    "Acme RetailStore launch, Pune",
    "Farah Khan",
    "Changes requested",
    "Urgent",
    // The clock is the real one, so from 9 December it is also some days late.
    /^8 Dec/,
    "None",
  ]);
  await expect(rows(page).last().locator("td")).toHaveText([
    "T-7",
    "Renew studio software licences",
    "No client",
    "Priya Sharma",
    "Not started",
    "Medium",
    "No date",
    "None",
  ]);
  await expect(summary(page)).toHaveText("1 to 7 of 7 tasks. Page 1 of 1.");
  await expect(next(page)).toHaveAttribute("aria-disabled", "true");
  await expect(previous(page)).toHaveAttribute("aria-disabled", "true");
  await shot(page, "S17");

  await rows(page).first().getByRole("link").click();
  await expect(heading(page, "Send December content calendar")).toBeVisible();
  expect(errors).toEqual([]);
});

// Acceptance criterion 2.
test("others see only the tasks they are permitted", async ({ page }) => {
  const { arjun, neha, farah } = await agency();
  const cases: [Member, string, number[], boolean, string][] = [
    [arjun, "Tasks for your assigned clients.", [0, 1, 3, 4], true, "manager"],
    [neha, "Tasks assigned to you.", [0, 4], true, "member"],
    [farah, "Tasks assigned to you.", [1], false, "guest"],
  ];
  for (const [user, subtitle, shown, creates, name] of cases) {
    await openAs(page, user, "/tasks");
    await expect(page.getByText(subtitle)).toBeVisible();
    await expect(titles(page)).toHaveText(shown.map((i) => ALL[i]));
    await expect(newTask(page)).toHaveCount(creates ? 1 : 0);
    // Nothing else reaches the browser, in the page or its data.
    for (const headers of [{}, { rsc: "1" }] as Record<string, string>[]) {
      const body = await (await page.request.get("/tasks", { headers })).text();
      expect(body).not.toContain("Clinic brochure print proof");
      expect(body).not.toContain("Renew studio software licences");
    }
    await shot(page, "S17", name);
  }
});

/** 63 tasks: T-1 to T-60 due on successive days, T-61 to T-63 undated. */
async function many() {
  const admin = await newAdmin();
  await addTasks(
    admin,
    Array.from({ length: 63 }, (_, i) => ({
      title: `Task ${i + 1}`,
      owner: admin,
      due:
        i < 60
          ? new Date(Date.UTC(2026, 11, i + 1)).toISOString().slice(0, 10)
          : undefined,
    })),
  );
  return admin;
}

const named = (from: number, to: number) =>
  Array.from(
    { length: Math.abs(to - from) + 1 },
    (_, i) => `Task ${from + (from < to ? i : -i)}`,
  );

// Acceptance criterion 3.
test("paging and sorting by due date", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const admin = await many();
  await openAs(page, admin, "/tasks");
  await expect(titles(page)).toHaveText(named(1, 25));
  await expect(summary(page)).toHaveText("1 to 25 of 63 tasks. Page 1 of 3.");

  // While the next page is on its way, the rows stay and the controls wait.
  const release = await holdServerCalls(page);
  await next(page).click();
  await expect(summary(page)).toHaveText("Loading page 2...");
  await expect(next(page)).toHaveAttribute("aria-disabled", "true");
  await expect(titles(page)).toHaveText(named(1, 25));
  await shot(page, "S17", "loading-page");
  release();
  await expect(summary(page)).toHaveText("26 to 50 of 63 tasks. Page 2 of 3.");
  await expect(titles(page)).toHaveText(named(26, 50));
  await expect(page).toHaveURL("/tasks?page=2");
  await page.unrouteAll({ behavior: "ignoreErrors" });

  await next(page).click();
  await expect(titles(page)).toHaveText(named(51, 63));
  await expect(summary(page)).toHaveText("51 to 63 of 63 tasks. Page 3 of 3.");
  await expect(next(page)).toHaveAttribute("aria-disabled", "true");
  await shot(page, "S17", "last-page");

  // The address keeps page and order across Back and reload.
  await page.goBack();
  await expect(page).toHaveURL("/tasks?page=2");
  await expect(titles(page)).toHaveText(named(26, 50));
  await page.goForward();
  await expect(titles(page)).toHaveText(named(51, 63));
  await page.reload();
  await expect(titles(page)).toHaveText(named(51, 63));
  await previous(page).click();
  await expect(titles(page)).toHaveText(named(26, 50));

  // Flipping the order goes back to page 1; undated stay last.
  await sort(page).click();
  await expect(page).toHaveURL("/tasks?order=latest");
  await expect(titles(page)).toHaveText(named(60, 36));
  await expect(sort(page)).toContainText(
    isNarrow(page) ? "Due date: latest first" : "Due date ↓",
  );
  await shot(page, "S17", "latest-first");
  await next(page).click();
  await expect(page).toHaveURL("/tasks?order=latest&page=2");
  await next(page).click();
  await expect(titles(page)).toHaveText([...named(10, 1), ...named(63, 61)]);

  // Leaving for a task and coming back keeps the place.
  await rows(page).first().getByRole("link").click();
  await expect(heading(page, "Task 10")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL("/tasks?order=latest&page=3");
  await expect(titles(page)).toHaveText([...named(10, 1), ...named(63, 61)]);

  // A page past the end shows the last page.
  await page.goto("/tasks?page=99");
  await expect(summary(page)).toHaveText("51 to 63 of 63 tasks. Page 3 of 3.");
  expect(errors).toEqual([]);
});

test("a page that cannot be fetched leaves the rows shown", async ({
  page,
}) => {
  const admin = await many();
  await openAs(page, admin, "/tasks");
  const restore = await breakServerCalls(page);
  await next(page).click();
  await expect(alert(page)).toHaveText(
    "We could not load that page. You are still on page 1.",
  );
  await expect(titles(page)).toHaveText(named(1, 25));
  await expect(page).toHaveURL("/tasks");
  await shot(page, "S17", "page-failed");
  await restore();
  await button(page, "Try again").click();
  await expect(titles(page)).toHaveText(named(26, 50));
  await expect(alert(page)).toHaveCount(0);
});

// Acceptance criterion 4.
test("an empty list offers a new task to those who may create", async ({
  page,
}) => {
  const admin = await newAdmin();
  const manager = await addMember(admin, "Arjun Mehta", "MANAGER");
  const idle = await addMember(admin, "Rahul Verma", "MANAGER");
  const member = await addMember(admin, "Neha Iyer", "MEMBER");
  const guest = await addMember(admin, "Farah Khan", "GUEST");
  await addClient(admin, "Acme Retail", [manager]);
  const cases: [Member, string, string, boolean, string][] = [
    [
      admin,
      "No tasks yet",
      "Create the first task and give it an owner.",
      true,
      "empty",
    ],
    [
      manager,
      "No tasks yet",
      "Tasks for your assigned clients appear here.",
      true,
      "empty-manager",
    ],
    [
      idle,
      "No tasks to show",
      "A workspace Admin needs to assign you to a client.",
      false,
      "empty-manager-none",
    ],
    [
      member,
      "No tasks assigned to you",
      "Create one for yourself, or wait to be assigned.",
      true,
      "empty-member",
    ],
    [
      guest,
      "No tasks assigned to you",
      "Tasks appear here when your team assigns them to you.",
      false,
      "empty-guest",
    ],
  ];
  for (const [user, title, text, creates, name] of cases) {
    await openAs(page, user, "/tasks");
    await expect(
      page.getByRole("heading", { level: 2, name: title }),
    ).toBeVisible();
    await expect(page.getByText(text)).toBeVisible();
    await expect(newTask(page)).toHaveCount(creates ? 1 : 0);
    await expect(page.locator("main table")).toHaveCount(0);
    await shot(page, "S17", name);
  }
  await openAs(page, admin, "/tasks");
  await newTask(page).click();
  await expect(heading(page, "New task")).toBeVisible();
});

test("the list shows loading", async ({ page }) => {
  const admin = await newAdmin();
  const ready = prefetched(page, "/tasks");
  await openAs(page, admin, "/home");
  const release = await holdNavigation(page, "/tasks");
  if (isNarrow(page)) await button(page, "Open menu").click();
  await ready;
  await page.getByRole("link", { name: "Tasks", exact: true }).click();
  await expect(status(page)).toHaveText("Loading tasks...");
  await shot(page, "S17", "loading");
  release();
  await expect(page.getByText("No tasks yet")).toBeVisible();
});

test("long unbroken text stays inside the list", async ({ page }) => {
  const admin = await newAdmin();
  const long = (letter: string, length: number) => letter.repeat(length);
  const owner = await addMember(admin, long("N", 100), "MEMBER");
  const clientId = await addClient(admin, long("C", 100));
  const projectId = await addProject(admin, clientId, long("P", 100));
  await addTasks(admin, [
    {
      title: long("T", 200),
      owner,
      clientId,
      projectId,
      status: "Waiting for client",
      due: "2026-12-30",
    },
  ]);
  await openAs(page, admin, "/tasks");
  await expect(rows(page)).toHaveCount(1);
  // Also fails if anything scrolls sideways.
  await shot(page, "S17", "long");
});
