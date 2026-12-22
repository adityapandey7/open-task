// S26: My Work, Waiting on others, To review, Assigned by me.
import { expect, test, type Page } from "@playwright/test";
import { day } from "../src/lib/dates.ts";
import { addDays, localToday } from "../src/lib/work-day.ts";
import { query } from "./auth-db";
import {
  addMember,
  addTasks,
  alert,
  newAdmin,
  openAs,
  shot,
  studio,
} from "./client-work-db";
import { button, heading } from "./helpers";

const today = localToday(new Date());
const iso = (offset: number) =>
  addDays(today, offset).toISOString().slice(0, 10);
const label = (offset: number) => day(addDays(today, offset));

const section = (page: Page, name: string) =>
  page
    .locator("main section.mw-sec")
    .filter({ has: page.getByRole("heading", { level: 2, name, exact: true }) });
const titles = (page: Page, name: string) =>
  section(page, name).locator(".mw-title");
const sectionNames = (page: Page) =>
  page.locator("main section.mw-sec h2").allInnerTexts();

const WAITING = "Waiting on others";
const REVIEW = "To review";
const CONFIRM = "To confirm"; // E10 S86: Admins and Managers
const ASSIGNED = "Assigned by me";

async function agency() {
  const all = await studio();
  const { admin, arjun, rahul, acme, greenleaf, northstar } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const farah = await addMember(admin, "Farah Khan", "GUEST");
  await addTasks(admin, [
    // Waiting on others (Arjun's own).
    {
      title: "Send content calendar",
      owner: arjun,
      clientId: acme,
      status: "Waiting for client",
      due: iso(-3),
    },
    {
      title: "Fix flyer prices",
      owner: arjun,
      clientId: greenleaf,
      status: "Changes requested",
      due: iso(2),
    },
    { title: "Still working", owner: arjun, clientId: acme, status: "In progress" },
    { title: "Neha is waiting", owner: neha, clientId: acme, status: "Waiting for client" },
    { title: "Farah is waiting", owner: farah, clientId: acme, status: "Changes requested" },
    // To review.
    {
      title: "Week 50 social posts",
      owner: neha,
      clientId: greenleaf,
      status: "Under review",
      due: iso(1),
    },
    {
      title: "Flyer second proof",
      owner: farah,
      clientId: acme,
      status: "Under review",
      due: iso(-2),
    },
    {
      title: "Clinic brochure proof",
      owner: neha,
      clientId: northstar,
      status: "Under review",
    },
    { title: "Arjun's own review", owner: arjun, clientId: acme, status: "Under review" },
    // Assigned by Arjun.
    {
      title: "Design banner set",
      owner: neha,
      assignedBy: arjun,
      clientId: greenleaf,
      status: "Not started",
      due: iso(4),
    },
    {
      title: "Shortlist suppliers",
      owner: rahul,
      assignedBy: arjun,
      clientId: greenleaf,
      status: "In progress",
    },
    {
      title: "Already delivered",
      owner: neha,
      assignedBy: arjun,
      clientId: acme,
      status: "Completed",
    },
    {
      title: "Not visible any more",
      owner: neha,
      assignedBy: arjun,
      clientId: northstar,
      status: "In progress",
    },
    { title: "Arjun to himself", owner: arjun, assignedBy: arjun, clientId: acme },
  ]);
  return { ...all, neha, farah };
}

// Acceptance criterion 1.
test("Waiting on others shows my own tasks in a Waiting status", async ({
  page,
}) => {
  const { arjun } = await agency();
  await openAs(page, arjun, "/home");
  await expect(titles(page, WAITING)).toHaveText([
    "Send content calendar",
    "Fix flyer prices",
  ]);
  await expect(section(page, WAITING).locator(".count")).toHaveText("2");
  const first = section(page, WAITING).locator(".mw-item").first();
  await expect(first.locator(".mw-meta")).toHaveText("T-1 / Acme Retail");
  await expect(first.locator(".pill")).toHaveText("Waiting for client");
  await expect(first.locator(".mw-due")).toHaveText(`Overdue${label(-3)}`);
  await expect(page.getByText("Still working")).toHaveCount(0);
  await expect(page.getByText("Neha is waiting")).toHaveCount(0);
  // The sections come in order, after Today and Upcoming.
  expect(await sectionNames(page)).toEqual([WAITING, REVIEW, CONFIRM, ASSIGNED]);
  await shot(page, "S26");

  await first.getByRole("link", { name: "Send content calendar" }).click();
  await expect(heading(page, "Send content calendar")).toBeVisible();
});

test("a Member and a Guest get only Waiting on others", async ({ page }) => {
  const { neha, farah } = await agency();
  await openAs(page, neha, "/home");
  await expect(titles(page, WAITING)).toHaveText(["Neha is waiting"]);
  await expect(section(page, REVIEW)).toHaveCount(0);
  await expect(section(page, ASSIGNED)).toHaveCount(0);
  await shot(page, "S26", "member");

  await openAs(page, farah, "/home");
  await expect(titles(page, WAITING)).toHaveText(["Farah is waiting"]);
  // A Guest is not shown client names.
  await expect(section(page, WAITING).locator(".mw-meta")).toHaveText("T-5");
  expect(await sectionNames(page)).toEqual([WAITING]);
  await expect(section(page, REVIEW)).toHaveCount(0);
  await shot(page, "S26", "guest");
});

// Acceptance criterion 2.
test("a Manager's To review lists review tasks of assigned clients, not their own", async ({
  page,
}) => {
  const { arjun } = await agency();
  await openAs(page, arjun, "/home");
  // Oldest due date first.
  await expect(titles(page, REVIEW)).toHaveText([
    "Flyer second proof",
    "Week 50 social posts",
  ]);
  await expect(section(page, REVIEW).locator(".count")).toHaveText("2");
  const first = section(page, REVIEW).locator(".mw-item").first();
  await expect(first.locator(".mw-meta")).toHaveText(
    "T-7 / Acme Retail / Owner: Farah Khan",
  );
  await expect(first.locator(".mw-due")).toHaveText(`Overdue${label(-2)}`);
  await expect(
    first.getByRole("link", { name: "Approve T-7, opens the task" }),
  ).toBeVisible();
  await expect(
    first.getByRole("link", { name: "Request changes on T-7, opens the task" }),
  ).toBeVisible();
  // Not Northstar (not Arjun's client), not his own.
  await expect(page.getByText("Clinic brochure proof")).toHaveCount(0);
  await expect(titles(page, REVIEW).filter({ hasText: "Arjun's own" })).toHaveCount(0);
  await shot(page, "S26", "manager");

  await first.getByRole("link", { name: /^Approve T-7/ }).click();
  await expect(heading(page, "Flyer second proof")).toBeVisible();
});

test("an Admin's To review covers every client; a renamed review status still counts", async ({
  page,
}) => {
  const { admin } = await agency();
  await query(
    "UPDATE task_statuses SET name = 'Sign-off' WHERE workspace_id = $1 AND role = 'REVIEW'",
    [admin.workspaceId],
  );
  await openAs(page, admin, "/home");
  await expect(titles(page, REVIEW)).toHaveText([
    "Flyer second proof",
    "Week 50 social posts",
    "Clinic brochure proof",
    "Arjun's own review",
  ]);
  await shot(page, "S26", "admin");
});

// Acceptance criterion 3.
test("Assigned by me lists open tasks I gave to others that I can still see", async ({
  page,
}) => {
  const { arjun } = await agency();
  await openAs(page, arjun, "/home");
  await expect(titles(page, ASSIGNED)).toHaveText([
    "Design banner set",
    "Shortlist suppliers",
  ]);
  await expect(section(page, ASSIGNED).locator(".count")).toHaveText("2");
  const first = section(page, ASSIGNED).locator(".mw-item").first();
  await expect(first.locator(".mw-meta")).toContainText("Owner: Neha Iyer");
  await expect(first.locator(".pill")).toHaveText("Not started");
  await expect(first.locator(".mw-due")).toHaveText(label(4));
  await expect(page.getByText("Already delivered")).toHaveCount(0);
  await expect(page.getByText("Not visible any more")).toHaveCount(0);
  await expect(page.getByText("Arjun to himself")).toHaveCount(0);
  await shot(page, "S26", "assigned");
});

test("empty sections say so; a Manager with no clients still has To review", async ({
  page,
}) => {
  const { admin } = await studio();
  const idle = await addMember(admin, "Idle Manager", "MANAGER");
  await openAs(page, idle, "/home");
  await expect(section(page, WAITING)).toContainText(
    "Nothing is waiting on anyone",
  );
  await expect(section(page, REVIEW)).toContainText("Nothing to review");
  await expect(section(page, ASSIGNED)).toContainText(
    "No tasks assigned by you",
  );
  await expect(section(page, REVIEW).locator(".count")).toHaveText("0");
  await shot(page, "S26", "empty");
});

test("tasks of another workspace never appear", async ({ page }) => {
  const { arjun } = await agency();
  const other = await newAdmin();
  const { owner } = { owner: other };
  await addTasks(other, [
    { title: "Their review", owner, status: "Under review" },
    { title: "Their waiting", owner, status: "Waiting for client" },
  ]);
  await openAs(page, arjun, "/home");
  await expect(titles(page, WAITING)).toHaveCount(2);
  await expect(page.getByText("Their review")).toHaveCount(0);
  await expect(page.getByText("Their waiting")).toHaveCount(0);
});

test("a Client user gets no sections", async ({ page }) => {
  const { admin } = await agency();
  const sanjay = await addMember(admin, "Sanjay Rao", "CLIENT");
  // They land in their portal (S30), which has no sections.
  await openAs(page, sanjay, "/home");
  await expect(page).toHaveURL(/\/portal$/);
  await expect(page.getByText("Nothing shared yet")).toBeVisible();
  await expect(section(page, WAITING)).toHaveCount(0);
});

test("a section that fails shows its own message and Try again; the rest stay", async ({
  page,
}) => {
  const { arjun, admin } = await agency();
  // A category the app cannot read breaks only the section that reads it.
  await query(`ALTER TYPE "StatusCategory" ADD VALUE IF NOT EXISTS 'BROKEN'`);
  await query(
    "UPDATE task_statuses SET category = 'BROKEN' WHERE workspace_id = $1 AND role = 'REVIEW'",
    [admin.workspaceId],
  );
  await openAs(page, arjun, "/home");
  await expect(titles(page, WAITING)).toHaveText([
    "Send content calendar",
    "Fix flyer prices",
  ]);
  await expect(titles(page, ASSIGNED)).toHaveText([
    "Design banner set",
    "Shortlist suppliers",
  ]);
  const failed = section(page, REVIEW);
  await expect(failed.getByRole("alert")).toContainText(
    "We could not load tasks to review.",
  );
  await expect(failed.getByRole("alert")).toContainText(
    "The other sections are not affected.",
  );
  await expect(alert(page)).toHaveCount(1);
  await shot(page, "S26", "error");

  // Fixed, the section comes back on its own.
  await query(
    "UPDATE task_statuses SET category = 'ACTIVE' WHERE workspace_id = $1 AND role = 'REVIEW'",
    [admin.workspaceId],
  );
  await button(page, "Try again").click();
  await expect(titles(page, REVIEW)).toHaveText([
    "Flyer second proof",
    "Week 50 social posts",
  ]);
  await expect(titles(page, WAITING)).toHaveCount(2);
});
