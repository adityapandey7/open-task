// S25: My Work, Today and Upcoming.
import { expect, test, type Page } from "@playwright/test";
import { weekdayDay } from "../src/lib/dates.ts";
import { addDays, localToday } from "../src/lib/work-day.ts";
import {
  addClient,
  addMember,
  addProject,
  addTasks,
  alert,
  newAdmin,
  openAs,
  shot,
  studio,
} from "./client-work-db";
import { query } from "./auth-db";
import { button, heading, isNarrow, openAccount } from "./helpers";

// The workspace's own calendar, as the page sees it.
const today = localToday(new Date());
const iso = (offset: number) =>
  addDays(today, offset).toISOString().slice(0, 10);
const label = (offset: number) => weekdayDay(addDays(today, offset));

const section = (page: Page, name: string) =>
  page.locator("main section.wsec").filter({
    has: page.getByRole("heading", { level: 2, name }),
  });
const heading2 = (page: Page, name: RegExp) =>
  page.locator("main").getByRole("heading", { level: 2, name });
const titles = (page: Page, name: string) =>
  section(page, name).locator("td.title");
const nav = (page: Page) =>
  page
    .locator(isNarrow(page) ? "dialog" : "nav[aria-label='Main']")
    .getByRole("link", { name: "My Work" });

async function agency() {
  const all = await studio();
  const { admin, arjun, acme, greenleaf } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const farah = await addMember(admin, "Farah Khan", "GUEST");
  const diwali = await addProject(admin, greenleaf, "Diwali campaign");
  await addTasks(admin, [
    {
      title: "Retouch hamper product photos",
      owner: arjun,
      clientId: greenleaf,
      projectId: diwali,
      status: "In progress",
      due: iso(-2),
    },
    {
      title: "Fix price errors on the flyer",
      owner: arjun,
      clientId: acme,
      status: "Changes requested",
      priority: "URGENT",
      due: iso(-1),
    },
    {
      title: "Send content calendar",
      owner: arjun,
      clientId: acme,
      status: "Waiting for client",
      due: iso(0),
    },
    {
      title: "Schedule social posts",
      owner: arjun,
      clientId: greenleaf,
      status: "In progress",
      due: iso(1),
    },
    {
      title: "Design banner set",
      owner: arjun,
      clientId: greenleaf,
      projectId: diwali,
      priority: "HIGH",
      due: iso(3),
    },
    {
      title: "Edge of the week",
      owner: arjun,
      clientId: acme,
      due: iso(7),
    },
    // Never listed.
    {
      title: "Already finished",
      owner: arjun,
      clientId: acme,
      status: "Completed",
      due: iso(-3),
    },
    {
      title: "Put on hold",
      owner: arjun,
      clientId: acme,
      status: "Parked",
      due: iso(0),
    },
    { title: "Too far ahead", owner: arjun, clientId: acme, due: iso(8) },
    { title: "No date at all", owner: arjun, clientId: acme },
    // Someone else's.
    { title: "Neha's task", owner: neha, clientId: acme, due: iso(0) },
    { title: "Admin's own task", owner: admin, clientId: acme, due: iso(0) },
    { title: "Farah's task", owner: farah, clientId: acme, due: iso(-1) },
  ]);
  return { ...all, neha, farah };
}

// Acceptance criterion 1.
test("an internal user lands on My Work", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { arjun } = await agency();
  await openAs(page, arjun, "/home");
  await expect(heading(page, "My Work")).toBeVisible();
  await expect(page).toHaveTitle("My Work - Open Task");
  await expect(
    page.getByText("Your tasks due today, overdue, and in the next 7 days."),
  ).toBeVisible();
  await expect(section(page, "Today")).toBeVisible();
  await expect(section(page, "Upcoming")).toBeVisible();
  if (isNarrow(page)) await button(page, "Open menu").click();
  await expect(nav(page)).toHaveAttribute("aria-current", "page");
  if (isNarrow(page)) await button(page, "Close menu").click();
  await shot(page, "S25");
  expect(errors).toEqual([]);
});

// Acceptance criterion 2.
test("overdue tasks are apart from the ones due today, longest overdue first", async ({
  page,
}) => {
  const { arjun } = await agency();
  await openAs(page, arjun, "/home");
  await expect(titles(page, "Overdue")).toHaveText([
    "Retouch hamper product photos",
    "Fix price errors on the flyer",
  ]);
  await expect(titles(page, "Today")).toHaveText(["Send content calendar"]);
  await expect(
    section(page, "Overdue").getByRole("heading", { level: 2 }),
  ).toHaveText("Overdue (2)");
  await expect(
    section(page, "Today").getByRole("heading", { level: 2 }),
  ).toHaveText("Today (1)");
  const first = section(page, "Overdue").locator("tbody tr").first();
  await expect(first.locator("td[data-l='Due']")).toContainText(label(-2));
  await expect(first.locator(".late")).toHaveText("2 days overdue");
  await expect(
    section(page, "Overdue").locator("tbody tr").nth(1).locator(".late"),
  ).toHaveText("1 day overdue");
  await expect(
    section(page, "Today").locator("tbody tr").first().locator(".late"),
  ).toHaveCount(0);
  await expect(first.locator("td[data-l='Client']")).toContainText(
    "GreenLeaf Foods",
  );
  await expect(first.locator("td[data-l='Client']")).toContainText(
    "Diwali campaign",
  );
  // Completed and Parked never appear, whatever their date.
  await expect(page.getByText("Already finished")).toHaveCount(0);
  await expect(page.getByText("Put on hold")).toHaveCount(0);
  await shot(page, "S25", "today");

  await first
    .getByRole("link", { name: "Retouch hamper product photos" })
    .click();
  await expect(heading(page, "Retouch hamper product photos")).toBeVisible();
});

// Acceptance criterion 3.
test("Upcoming lists tasks due in the next 7 days, by day", async ({
  page,
}) => {
  const { arjun } = await agency();
  await openAs(page, arjun, "/home");
  const upcoming = section(page, "Upcoming");
  await expect(upcoming.locator(".day > h3")).toHaveText([
    `${label(1)} (1)`,
    `${label(3)} (1)`,
    `${label(7)} (1)`,
  ]);
  await expect(titles(page, "Upcoming")).toHaveText([
    "Schedule social posts",
    "Design banner set",
    "Edge of the week",
  ]);
  await expect(page.getByText("Too far ahead")).toHaveCount(0);
  await expect(page.getByText("No date at all")).toHaveCount(0);
  await shot(page, "S25", "upcoming");
});

// Acceptance criterion 4.
test("tasks of others and of other workspaces do not appear", async ({
  page,
}) => {
  const { neha, farah, admin } = await agency();
  const other = await newAdmin();
  const northstar = await addClient(other, "Other Co");
  await addTasks(other, [
    {
      title: "Other workspace task",
      owner: other,
      clientId: northstar,
      due: iso(0),
    },
  ]);

  await openAs(page, neha, "/home");
  await expect(titles(page, "Today")).toHaveText(["Neha's task"]);
  await expect(
    page.getByText("Tasks assigned to you, due now and in the next 7 days."),
  ).toBeVisible();
  await expect(section(page, "Upcoming")).toContainText(
    "Nothing due in the next 7 days",
  );
  await shot(page, "S25", "member");

  await openAs(page, farah, "/home");
  await expect(titles(page, "Overdue")).toHaveText(["Farah's task"]);
  // A Guest sees no client column.
  await expect(page.locator("main table.tasks th.c-client")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText("Acme Retail");
  await shot(page, "S25", "guest");

  await openAs(page, admin, "/home");
  await expect(titles(page, "Today")).toHaveText(["Admin's own task"]);
  // Today and Upcoming only hold the Admin's own tasks. (Assigned by me, S26,
  // lists what the Admin gave to others, so those names may appear below.)
  for (const text of ["Neha's task", "Farah's task"]) {
    await expect(section(page, "Today").getByText(text)).toHaveCount(0);
    await expect(section(page, "Upcoming").getByText(text)).toHaveCount(0);
  }
  await expect(page.getByText("Other workspace task")).toHaveCount(0);
  const body = await (await page.request.get("/home")).text();
  expect(body).not.toContain("Other workspace task");
});

test("nothing due shows one message", async ({ page }) => {
  const admin = await newAdmin();
  // With a client the workspace is not empty, so the template hint (S71) is
  // not shown and the usual message is.
  await addClient(admin, `Acme ${admin.email.slice(0, 12)}`);
  await openAs(page, admin, "/home");
  await expect(
    page.getByRole("heading", {
      level: 2,
      name: "Nothing due in the next 7 days",
    }),
  ).toBeVisible();
  await expect(page.getByText(`due by ${label(7)} appear here.`)).toBeVisible();
  await page.getByRole("link", { name: "Go to all your tasks" }).click();
  await expect(heading(page, "Tasks")).toBeVisible();
});

test("an empty Today still shows Upcoming", async ({ page }) => {
  const admin = await newAdmin();
  await addTasks(admin, [
    { title: "Later this week", owner: admin, due: iso(2) },
  ]);
  await openAs(page, admin, "/home");
  await expect(section(page, "Today")).toContainText("Nothing due today");
  // With nothing overdue there is no Overdue group.
  await expect(section(page, "Overdue")).toHaveCount(0);
  await expect(titles(page, "Upcoming")).toHaveText(["Later this week"]);
  await shot(page, "S25", "empty-today");
});

// S110: a section shows 200 rows at most, and says so.
test("a section with more tasks than it shows gives the real number and the way to the rest", async ({
  page,
}) => {
  const { admin, arjun, acme } = await studio();
  const [key] = await addTasks(admin, [
    { title: "Resize the banner", owner: arjun, clientId: acme, due: iso(-1), status: "Waiting for client" },
  ]);
  const extra = 242;
  await query(
    `INSERT INTO tasks (id, workspace_id, number, title, description, client_id, owner_id,
       assigned_by_id, status_id, priority, due_date, visibility, updated_at)
     SELECT gen_random_uuid(), workspace_id, number + n, title || ' ' || n, '', client_id, owner_id,
       assigned_by_id, status_id, priority, due_date, visibility, now()
     FROM tasks, generate_series(1, $3::int) n WHERE workspace_id = $1 AND number = $2`,
    [admin.workspaceId, Number(key.slice(2)), extra],
  );
  await openAs(page, arjun, "/home");

  await expect(heading2(page, /^Overdue/)).toHaveText("Overdue (243)");
  await expect(titles(page, "Overdue")).toHaveCount(200);
  const said =
    "Showing the 200 tasks due first, out of 243. Filter this page to narrow the list, or see them all in Tasks.";
  const note = section(page, "Overdue").locator(".mw-cut");
  await expect(note).toHaveText(said);
  await expect(note).toHaveCSS("margin-top", "12px");
  await expect(note.getByRole("link", { name: "Tasks" })).toHaveAttribute("href", "/tasks");
  await expect(section(page, "Upcoming").locator(".mw-cut")).toHaveCount(0);
  // The lower sections too.
  const waiting = page.getByRole("region", { name: "Waiting on others" });
  await expect(waiting.locator(".count")).toHaveText("243");
  await expect(waiting.locator(".mw-cut")).toHaveText(said);

  // Two long lists make a very tall page: only what is around the line.
  await note.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: `e2e/__screenshots__/S110-${test.info().project.name}.png`,
  });

  await page.goto("/home?group=client");
  await expect(page.locator("main .mw-cut").first()).toHaveText(
    "Showing 200 of 243 tasks. Filter this page to narrow the list, or see them all in Tasks.",
  );
  await page.goto("/home?priority=high");
  await expect(page.locator("main .mw-cut")).toHaveCount(0);
});

test("the welcome banner stays", async ({ page }) => {
  const admin = await newAdmin();
  await openAs(page, admin, "/home?welcome");
  await expect(
    page.locator("main").getByRole("status").filter({ hasText: "Welcome to" }),
  ).toBeVisible();
  await expect(heading(page, "My Work")).toBeVisible();
});

test("a Client user does not get My Work", async ({ page }) => {
  const { admin } = await agency();
  const sanjay = await addMember(admin, "Sanjay Rao", "CLIENT");
  // They land in their portal (S30), which has no My Work.
  await openAs(page, sanjay, "/home");
  await expect(page).toHaveURL(/\/portal$/);
  await expect(heading(page, "Home")).toBeVisible();
  await expect(heading(page, "My Work")).toHaveCount(0);
  await expect(section(page, "Today")).toHaveCount(0);
});

test("a failed load shows a message and Try again", async ({ page }) => {
  const admin = await newAdmin();
  await openAs(page, admin, "/tasks");
  // A role the app cannot read makes the page fail, as in the shell tests.
  await query(`ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'UNREADABLE'`);
  await query("UPDATE memberships SET role = 'UNREADABLE' WHERE user_id = $1", [
    admin.userId,
  ]);
  if (isNarrow(page)) await openAccount(page);
  await page
    .getByRole("navigation", { name: "Main", exact: true })
    .getByRole("link", { name: "My Work" })
    .click();
  await expect(alert(page)).toContainText("We could not load your work.");
  await expect(heading(page, "My Work")).toBeVisible();
  await expect(button(page, "Try again")).toBeVisible();
  await shot(page, "S25", "error");
  await query("UPDATE memberships SET role = 'ADMIN' WHERE user_id = $1", [
    admin.userId,
  ]);
});
