// E11 S145, S146: deleting a whole workspace. One test per acceptance criterion that
// can be seen, plus every state of the mockup, each captured to
// e2e/__screenshots__/S146-<project>-<state>.png. The reminder and the deletion are
// the `workspace.delete` job, driven through POST /api/jobs/run with the test clock
// and limited to this workspace's jobs (x-test-job-prefix).
import { randomBytes } from "node:crypto";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addClient,
  addClientUser,
  addMember,
  addTasks,
  addVersion,
  holdNavigation,
  newAdmin,
  openAs,
  prefetched,
  row,
  shot,
  type Member,
} from "./client-work-db";
import { breakServerCalls, holdServerCalls } from "./helpers";
import { localFullWeekdayDay, localTime } from "../src/lib/dates";
import { deletionJobPrefix, deletionMailPrefix } from "../src/lib/workspace-deletion";

const DAY = 24 * 60 * 60 * 1000;
const PAGE = "/settings/delete-workspace";
const NAME = "Brightlane Studio";

const root = (page: Page) => page.locator("main .dw");
const title = (page: Page) => page.getByRole("heading", { level: 1, name: "Delete workspace" });
const open = (page: Page) => root(page).getByRole("button", { name: "Delete this workspace" });
const box = (page: Page) => page.getByRole("alertdialog", { name: `Delete ${NAME} in 14 days?` });
const field = (page: Page) => box(page).getByLabel(`Type ${NAME} to confirm`);
const confirm = (page: Page) => box(page).getByRole("button", { name: "Plan the deletion" });
const cancel = (page: Page) => root(page).getByRole("button", { name: "Cancel the deletion" });
const notice = (page: Page) => page.getByRole("note", { name: "Planned deletion" });
const said = (page: Page) => root(page).getByRole("status");

interface Row {
  due_at: Date;
  reminded_at: Date | null;
  deleted_at: Date | null;
}
const planned = async ({ workspaceId }: Member) =>
  (await query<Row>("SELECT * FROM workspace_deletions WHERE workspace_id = $1", [workspaceId])).at(0);
const exists = async ({ workspaceId }: Member) =>
  (await query("SELECT 1 FROM workspaces WHERE id = $1", [workspaceId])).length === 1;

/** A deletion that waits, as if `by` had asked for it just now. */
async function planFor(by: Member, dueAt = new Date(Date.now() + 14 * DAY)) {
  await query(
    `INSERT INTO workspace_deletions (id, workspace_id, planned_by_id, planned_at, due_at)
     VALUES (gen_random_uuid(), $1, $2, now(), $3)`,
    [by.workspaceId, by.membershipId, dueAt],
  );
  return localFullWeekdayDay(dueAt);
}

/** What the every-minute call does at `at`: the deletion's job, then its emails. */
async function runJobs(page: Page, { workspaceId }: Member, at: Date) {
  for (const prefix of [deletionJobPrefix(workspaceId), deletionMailPrefix(workspaceId)]) {
    const answer = await page.request.post("/api/jobs/run", {
      headers: {
        authorization: `Bearer ${process.env.E2E_CRON_SECRET}`,
        "x-test-now": at.toISOString(),
        "x-test-job-prefix": prefix,
      },
    });
    expect(answer.status()).toBe(200);
    expect(await answer.json()).toMatchObject({ retried: 0, failed: 0, errors: [] });
  }
}

const subjects = async ({ email }: Member) =>
  (
    await query<{ subject: string }>(
      `SELECT subject FROM outbound_emails WHERE "to" = $1 AND status = 'SENT' ORDER BY created_at`,
      [email],
    )
  ).map(({ subject }) => subject);

/** Two Admins, a Manager, a client user and a task with a file that is really in storage. */
async function studio() {
  const admin = await newAdmin();
  const second = await addMember(admin, "Kabir Mehta", "ADMIN");
  const manager = await addMember(admin, "Arjun Mehta", "MANAGER");
  const client = await addClient(admin, `Northwind ${randomBytes(4).toString("hex")}`, [manager]);
  const visitor = await addClientUser(admin, "Zoya Khan", client);
  const [task] = await addTasks(admin, [{ title: "Plan the launch", owner: admin, clientId: client }]);
  const id = await addVersion(admin, task, { version: 1, of: "brief.pdf", by: admin, added: "2026-12-10T09:00:00Z" });
  const [{ storage_key }] = await query<{ storage_key: string }>(
    "SELECT storage_key FROM deliverables WHERE id = $1",
    [id],
  );
  const directory = process.env.E2E_FILE_STORAGE_DIR!;
  await mkdir(directory, { recursive: true });
  const file = join(directory, storage_key);
  await writeFile(file, "%PDF-1.7 the brief");
  return { admin, second, manager, visitor, file };
}

test("the page says what goes, what stays and when, and offers the export first", async ({ page }) => {
  const { admin } = await studio();
  await openAs(page, admin, "/settings");
  const entry = row(page, "Delete workspace");
  await expect(entry).toContainText("Remove everything, for everyone, after 14 days.");
  await expect(page.locator("main li.row").last()).toContainText("Delete workspace");
  await shot(page, "S146", "settings");
  await entry.getByRole("link", { name: "Delete workspace" }).click();

  await expect(title(page)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${PAGE}$`));
  await expect(root(page).getByRole("heading", { level: 2 })).toHaveText(["Keep a copy first", "What happens"]);
  await expect(root(page).getByRole("link", { name: "Export workspace data" })).toHaveAttribute("href", "/settings/export");
  await expect(root(page).getByRole("heading", { level: 3 })).toHaveText([
    "For 14 days",
    "Then it is deleted",
    "What stays",
  ]);
  await expect(root(page)).toContainText("The accounts of your 3 team members and 1 client user.");
  await expect(root(page)).toContainText("Each one is deleted after about 30 days");
  await expect(notice(page)).toHaveCount(0);
  await shot(page, "S146", "page");
});

test("nothing can be asked for until the name is typed exactly; then the date is set and nothing is deleted", async ({
  page,
}) => {
  const { admin, second, manager } = await studio();
  await openAs(page, admin, PAGE);
  await open(page).click();
  await expect(box(page).getByRole("button", { name: "Keep the workspace" })).toBeFocused();
  await expect(box(page)).toContainText(`deleted on ${localFullWeekdayDay(new Date(Date.now() + 14 * DAY))}, for all 4 people.`);
  await expect(confirm(page)).toHaveAttribute("aria-disabled", "true");
  await shot(page, "S146", "dialog");

  // Capitals count. Neither the button nor Enter gets past it.
  await field(page).fill("brightlane studio");
  await field(page).press("Enter");
  await expect(box(page)).toContainText("That is not the name of this workspace.");
  await expect(field(page)).toHaveAttribute("aria-invalid", "true");
  await confirm(page).click({ force: true });
  await shot(page, "S146", "dialog-wrong");
  expect(await planned(admin)).toBeUndefined();

  // Escape keeps the workspace, and the focus goes back.
  await page.keyboard.press("Escape");
  await expect(box(page)).toBeHidden();
  await expect(open(page)).toBeFocused();
  await open(page).click();
  await expect(field(page)).toHaveValue("");

  // Not saved: nothing is planned, and what was typed stays.
  await field(page).fill(NAME);
  await expect(confirm(page)).not.toHaveAttribute("aria-disabled");
  const mend = await breakServerCalls(page);
  await confirm(page).click();
  await expect(box(page).getByRole("alert")).toContainText("Nothing was planned. It could not be saved. Please try again.");
  await expect(field(page)).toHaveValue(NAME);
  await expect(confirm(page)).toBeFocused();
  await shot(page, "S146", "dialog-failed");
  await mend();
  expect(await planned(admin)).toBeUndefined();

  const release = await holdServerCalls(page);
  await confirm(page).click();
  await expect(box(page).getByRole("button", { name: "Saving..." })).toHaveAttribute("aria-busy", "true");
  await expect(field(page)).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(box(page)).toBeVisible();
  await shot(page, "S146", "dialog-saving");
  release();

  await expect(said(page)).toContainText("The deletion is planned. Every Admin gets an email about it.");
  await expect(box(page)).toBeHidden();
  const { due_at } = (await planned(admin))!;
  expect(Math.abs(due_at.getTime() - Date.now() - 14 * DAY)).toBeLessThan(5 * 60_000);
  const day = localFullWeekdayDay(due_at);
  await expect(root(page).locator(".dw-when")).toHaveText(`${day}, about ${localTime(due_at)}`);
  await expect(root(page)).toContainText("In 14 days. Priya Sharma asked for it on");
  await expect(notice(page)).toContainText(`This workspace will be deleted on ${day}. Priya Sharma asked for it.`);
  await expect(open(page)).toHaveCount(0);
  await shot(page, "S146", "waiting");
  expect(await exists(admin)).toBe(true);

  await runJobs(page, admin, new Date());
  for (const one of [admin, second]) expect(await subjects(one)).toEqual([expect.stringMatching(`^${NAME} will be deleted on `)]);
  expect(await subjects(manager)).toEqual([]);

  await page.goto("/settings");
  await expect(row(page, "Delete workspace")).toContainText(`Will be deleted on ${day}.`);
});

test("while it waits every staff page says the date and everything works; clients are not told", async ({ page }) => {
  const { admin, manager, visitor } = await studio();
  const day = await planFor(admin);
  await openAs(page, admin, "/home");
  await expect(notice(page).getByRole("link", { name: "See or cancel" })).toHaveAttribute("href", PAGE);
  await shot(page, "S146", "notice-admin");

  await openAs(page, manager, "/home");
  await expect(notice(page)).toHaveText(
    `This workspace will be deleted on ${day}. Save what you need. Questions? Ask an Admin of ${NAME}.`,
  );
  await expect(notice(page).getByRole("link")).toHaveCount(0);
  await shot(page, "S146", "notice-others");
  await page.goto("/tasks");
  await expect(notice(page)).toBeVisible();
  await expect(page.locator("main").getByText("Plan the launch").first()).toBeVisible();

  await openAs(page, visitor, "/portal");
  await expect(page.locator("body")).not.toContainText("will be deleted");
});

test("any Admin can cancel: nothing is deleted, and the notice goes away", async ({ page }) => {
  const { admin, second, file } = await studio();
  await planFor(admin);
  await openAs(page, second, "/home");
  await notice(page).getByRole("link", { name: "See or cancel" }).click();
  await expect(title(page)).toBeVisible();

  const mend = await breakServerCalls(page);
  await cancel(page).click();
  await expect(root(page).getByRole("alert")).toContainText(
    "The deletion is still planned. Cancelling could not be saved. Please try again.",
  );
  await expect(cancel(page)).toBeFocused();
  await shot(page, "S146", "cancel-failed");
  await mend();
  expect(await planned(admin)).toBeTruthy();

  const release = await holdServerCalls(page);
  await cancel(page).click();
  await expect(root(page).getByRole("button", { name: "Cancelling..." })).toHaveAttribute("aria-busy", "true");
  release();
  await expect(said(page)).toContainText(
    "The deletion is cancelled. Nothing was deleted. Every Admin gets an email about it.",
  );
  await expect(notice(page)).toHaveCount(0);
  await expect(open(page)).toBeVisible();
  await shot(page, "S146", "cancelled");
  expect(await planned(admin)).toBeUndefined();

  // On the date it had, nothing happens.
  await runJobs(page, admin, new Date(Date.now() + 14 * DAY));
  expect(await exists(admin)).toBe(true);
  expect((await stat(file)).size).toBeGreaterThan(0);
  for (const one of [admin, second]) expect(await subjects(one)).toEqual([`${NAME} will not be deleted`]);
});

test("two Admins at once: the first date counts, and a second cancellation says so", async ({ page, browser, baseURL }) => {
  const { admin, second } = await studio();
  await openAs(page, second, PAGE);
  await open(page).click();
  await field(page).fill(NAME);
  // Meanwhile the other Admin asks, on their own computer.
  const other = await (await browser.newContext({ baseURL })).newPage();
  await openAs(other, admin, PAGE);
  await open(other).click();
  await field(other).fill(NAME);
  await confirm(other).click();
  await expect(said(other)).toContainText("The deletion is planned.");
  const before = (await planned(admin))!.due_at;

  await confirm(page).click();
  await expect(said(page)).toContainText("The deletion was planned already. Another Admin was quicker. Their date counts.");
  await expect(root(page)).toContainText("Priya Sharma asked for it on");
  expect((await planned(admin))!.due_at).toEqual(before);

  await cancel(other).click();
  await expect(said(other)).toContainText("The deletion is cancelled.");
  await cancel(page).click();
  await expect(said(page)).toContainText("The deletion was cancelled already. Another Admin was quicker. Nothing was deleted.");
  await expect(open(page)).toBeVisible();
  await other.context().close();
});

test("one reminder the day before; on the date everyone is signed out and everything is gone", async ({ page }) => {
  const { admin, second, manager, file } = await studio();
  const dueAt = new Date(Date.now() + 14 * DAY);
  await planFor(admin, dueAt);
  const at = (days: number) => new Date(dueAt.getTime() + days * DAY);
  await runJobs(page, admin, at(-2));
  expect(await subjects(admin)).toEqual([]);
  await runJobs(page, admin, at(-1));
  await runJobs(page, admin, at(-0.5));
  for (const one of [admin, second]) expect(await subjects(one)).toEqual([`Tomorrow: ${NAME} will be deleted`]);
  expect(await exists(admin)).toBe(true);

  await openAs(page, admin, "/home");
  await expect(notice(page)).toBeVisible();
  await runJobs(page, admin, at(0));
  expect(await exists(admin)).toBe(false);
  await expect(stat(file)).rejects.toThrow("ENOENT");
  expect(await planned(admin)).toMatchObject({ planned_by_id: null, deleted_at: at(0) });
  for (const one of [admin, second]) expect(await subjects(one)).toEqual([`${NAME} was deleted`]);
  expect(await subjects(manager)).toEqual([]);

  // The page that was open leads to signing in.
  await page.goto("/tasks");
  await expect(page).toHaveURL(/\/sign-in/);
  expect(await query("SELECT 1 FROM users WHERE id = ANY($1)", [[admin.userId, second.userId, manager.userId]])).toEqual([]);
});

test("anyone who is not an Admin is refused", async ({ page }) => {
  const { admin, manager } = await studio();
  await planFor(admin);
  await openAs(page, manager, PAGE);
  await expect(page.getByRole("heading", { level: 1, name: "Only Admins can delete the workspace" })).toBeVisible();
  await expect(page.locator("main")).toContainText(
    `Your role is Manager. Ask an Admin of ${NAME} if you have a question about this.`,
  );
  await expect(page.locator("main").getByRole("button", { name: /delet/i })).toHaveCount(0);
  await shot(page, "S146", "denied");
});

test("an Admin whose role changed while the page was open changes nothing", async ({ page }) => {
  const { admin, second } = await studio();
  await planFor(admin);
  await openAs(page, second, PAGE);
  await query("UPDATE memberships SET role = 'MANAGER' WHERE id = $1", [second.membershipId]);
  await cancel(page).click();
  await expect(root(page).getByRole("alert")).toContainText("Nothing was changed. Your role changed. Only Admins can do this.");
  expect(await planned(admin)).toBeTruthy();
});

test("the page while it loads, and when it cannot load", async ({ page }) => {
  const { admin } = await studio();
  await openAs(page, admin, `${PAGE}?probe=e2e-force-read-failure`);
  const failed = page.locator("main").getByRole("alert");
  await expect(failed).toContainText(
    "This page could not load. Nothing was changed. If a deletion is planned, its date still stands.",
  );
  await expect(failed.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(open(page)).toHaveCount(0);
  await shot(page, "S146", "error");

  // Opened from the settings, while the server has not answered.
  const ready = prefetched(page, PAGE);
  await page.goto("/settings");
  const release = await holdNavigation(page, PAGE);
  // On a phone the row is below the screen, and only a link in view is prefetched.
  const link = row(page, "Delete workspace").getByRole("link");
  await link.scrollIntoViewIfNeeded();
  await ready;
  await link.click();
  await expect(title(page)).toBeVisible();
  await expect(page.locator("main [aria-busy=true]")).toBeVisible();
  await expect(open(page)).toHaveCount(0);
  await shot(page, "S146", "loading");
  release();
  await expect(open(page)).toBeVisible();
});
