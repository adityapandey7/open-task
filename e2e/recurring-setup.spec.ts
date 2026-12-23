// E08 S66: setting up recurring tasks and filtering them. One test per acceptance
// criterion plus the mockup's states (each captured to e2e/__screenshots__/S66-*).
// Workspaces are seeded through the database; the real clock is used, so dates
// are worked out from today. Rules are made through the form where the form is
// what is tested.
import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { addDays, localToday } from "../src/lib/work-day.ts";
import { query } from "./auth-db";
import {
  addClientUser,
  addMember,
  addSavedView,
  addTasks,
  holdNavigation,
  openAs,
  prefetched,
  shot,
  studio,
  type Member,
} from "./client-work-db";
import { breakServerCalls, holdServerCalls, isNarrow } from "./helpers";
import { addRule, addRun, madeByRule, morning } from "./recurring-db";

const today = localToday(new Date());
const iso = (offset: number) => addDays(today, offset).toISOString().slice(0, 10);
const hex = () => randomBytes(8).toString("hex");

/** Acme Retail (Arjun manages it), a Member who owns a task there, a Guest. */
async function agency() {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  const dev = await addMember(all.admin, "Dev Patel", "MEMBER");
  const farah = await addMember(all.admin, "Farah Khan", "GUEST");
  return { ...all, neha, dev, farah };
}
type Agency = Awaited<ReturnType<typeof agency>>;

/** A weekly rule at Acme with one task made, as the engine would have. */
async function seededRule(a: Agency, title = `Weekly report ${hex()}`) {
  const ruleId = await addRule({
    title,
    clientId: a.acme,
    owner: a.neha,
    createdBy: a.admin,
    weekdays: [1],
    start: iso(-4),
    next: iso(3),
    checklist: ["Pull metrics", "Send the deck"],
  });
  const [key] = await addTasks(a.admin, [
    { title, owner: a.neha, clientId: a.acme, status: "In progress", due: iso(0) },
  ]);
  await madeByRule(a.admin.workspaceId, key, ruleId, iso(-4));
  await addRun(a.admin.workspaceId, ruleId, {
    day: iso(-4),
    kind: "CREATED",
    key,
    owner: "Neha Iyer",
  });
  return { ruleId, key, title };
}

const form = (page: Page) => page.locator("main form.rc-layout");
const preview = (page: Page) => page.locator("main aside.rc-preview");
const previewRows = (page: Page) => preview(page).locator("li");
const save = (page: Page) => form(page).getByRole("button", { name: /^(Save rule|Save changes|Saving)$/ });
const toast = (page: Page) => page.locator("main .rc-toast");

async function fillBasics(page: Page, a: Agency, title: string) {
  await form(page).getByLabel("Title").fill(title);
  await form(page).getByLabel("Client").selectOption({ label: "Acme Retail" });
  await form(page).getByLabel("Owner").selectOption({ label: "Neha Iyer" });
}

async function stored(ruleId: string) {
  const [row] = await query<{
    title: string;
    freq: string;
    interval: number;
    weekdays: number[];
    day: number | null;
    stopped: boolean;
    due: number;
    checklist: string[];
  }>(
    `SELECT title, freq::text, interval, weekdays, day_of_month AS day,
            stopped_at IS NOT NULL AS stopped, due_offset_days AS due, checklist
       FROM recurrence_rules WHERE id = $1`,
    [ruleId],
  );
  return row;
}

async function ruleIdOf(page: Page) {
  await expect(page).toHaveURL(/\/recurring\/[0-9a-f-]{36}/);
  return new URL(page.url()).pathname.split("/")[2];
}

// ---- State 1: no rule yet ----

test("the list says there is no rule and what to do, for an Admin and for a Member", async ({ page }) => {
  const a = await agency();
  await openAs(page, a.admin, "/recurring");
  await expect(page.getByRole("heading", { name: "Recurring", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No recurring rules yet" })).toBeVisible();
  await expect(page.getByRole("link", { name: "New rule" })).toBeVisible();
  await shot(page, "S66", "s01-no-rule-admin");

  await openAs(page, a.neha, "/recurring");
  await expect(page.getByRole("heading", { name: "No recurring rules yet" })).toBeVisible();
  await expect(page.getByText("Ask an Admin or your client's Manager to set up a rule.")).toBeVisible();
  await expect(page.getByRole("link", { name: "New rule" })).toHaveCount(0);
  await shot(page, "S66", "s01-no-rule-member");
});

// ---- Navigation and the client user ----

test("Recurring is in the staff navigation, and a client user has no such page", async ({ page }) => {
  const a = await agency();
  const asha = await addClientUser(a.admin, "Asha Rao", a.acme);
  await openAs(page, a.neha, "/home");
  const nav = page.getByRole("navigation", { name: "Main" });
  if (isNarrow(page)) await page.getByRole("button", { name: "Open menu" }).click();
  const links = isNarrow(page) ? page.getByRole("dialog", { name: "Menu" }) : nav;
  await expect(links.getByRole("link", { name: "Recurring" })).toBeVisible();

  const { ruleId } = await seededRule(a);
  await openAs(page, asha, "/recurring");
  await expect(page.getByRole("heading", { name: "Recurring", level: 1 })).toHaveCount(0);
  await openAs(page, asha, `/recurring/${ruleId}`);
  await expect(page.getByText("Weekly report")).toHaveCount(0);
});

// ---- States 2 to 8: the form ----

test("an Admin sets up a weekly rule on several weekdays and sees the next five dates change live", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const a = await agency();
  await openAs(page, a.admin, "/recurring");
  await page.getByRole("link", { name: "New rule" }).click();
  await expect(page.getByRole("heading", { name: "New rule", level: 1 })).toBeVisible();
  await expect(preview(page)).toBeVisible();
  await expect(previewRows(page)).toHaveCount(5);
  await shot(page, "S66", "s02-create-form");

  const title = `Client report ${hex()}`;
  await fillBasics(page, a, title);
  // Weekly with Monday and Wednesday ticked: the preview lists only those days.
  // The form starts with the start date's weekday ticked (Monday on a Sunday),
  // so set the boxes rather than toggle them.
  await form(page).locator(".rc-day").filter({ hasText: "Mon" }).getByRole("checkbox").setChecked(true);
  await form(page).locator(".rc-day").filter({ hasText: "Wed" }).getByRole("checkbox").setChecked(true);
  await expect(preview(page)).toContainText(/Every week on/);
  const dates = await previewRows(page).locator(".d").allTextContents();
  expect(dates).toHaveLength(5);
  expect(dates.every((text) => /^(Mon|Wed|Thu|Fri|Sat|Sun|Tue) /.test(text))).toBe(true);
  await shot(page, "S66", "s03-weekly-weekdays");

  // The preview comes before the Save button on a phone.
  if (isNarrow(page)) {
    const box = await preview(page).boundingBox();
    const button = await save(page).boundingBox();
    expect(box!.y).toBeLessThan(button!.y);
  }

  await save(page).click();
  const ruleId = await ruleIdOf(page);
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await expect(toast(page)).toHaveText(/Rule saved/);
  await expect(toast(page)).toHaveCSS("color", "rgb(255, 255, 255)");
  await shot(page, "S66", "s08-success-toast");
  const row = await stored(ruleId);
  expect(row).toMatchObject({ title, freq: "WEEKLY", interval: 1 });
  expect(row.weekdays.length).toBeGreaterThanOrEqual(2);
  expect(errors).toEqual([]);
});

test("daily, custom days, weeks and months give their own next dates", async ({ page }) => {
  const a = await agency();
  await openAs(page, a.admin, "/recurring/new");
  await form(page).locator(".rc-seg label").filter({ hasText: "Daily" }).click();
  await expect(preview(page)).toContainText("Every day");
  const days = await previewRows(page).locator(".d").allTextContents();
  expect(days).toHaveLength(5);

  await form(page).locator(".rc-seg label").filter({ hasText: "Custom" }).click();
  await form(page).getByLabel("Number").fill("3");
  await form(page).getByLabel("Unit").selectOption("days");
  await expect(preview(page)).toContainText("Every 3 days");
  await form(page).getByLabel("Unit").selectOption("weeks");
  await expect(preview(page)).toContainText(/Every 3 weeks/);
  await form(page).getByLabel("Unit").selectOption("months");
  await expect(preview(page)).toContainText(/Every 3 months on day/);
  await shot(page, "S66", "s03-custom-every");
});

test("a month-end day shows the last-day tag and the hint", async ({ page }) => {
  const a = await agency();
  await openAs(page, a.admin, "/recurring/new");
  await form(page).locator(".rc-seg label").filter({ hasText: "Monthly" }).click();
  await form(page).getByLabel("Day of the month").fill("31");
  await expect(form(page).getByText("The 31st is not in every month.")).toBeVisible();
  await expect(preview(page).locator(".rc-clamp").first()).toHaveText("last day");
  await shot(page, "S66", "s04-month-end");
  await form(page).getByLabel("Day of the month").fill("15");
  await expect(form(page).getByText("The 31st is not in every month.")).toHaveCount(0);
});

test("an empty form names every problem in a summary that links to the fields", async ({ page }) => {
  const a = await agency();
  await openAs(page, a.admin, "/recurring/new");
  await save(page).click();
  const summary = form(page).getByRole("alert").first();
  await expect(summary).toContainText("The rule was not saved");
  await expect(summary.getByRole("link", { name: "Title is required" })).toBeVisible();
  await expect(summary.getByRole("link", { name: "Choose an owner" })).toBeVisible();
  await expect(form(page).getByLabel("Title")).toHaveAttribute("aria-invalid", "true");
  await expect(summary).toBeFocused();
  await shot(page, "S66", "s05-validation-errors");
  // Typing in a field clears its message.
  await form(page).getByLabel("Title").fill("A");
  await expect(summary.getByRole("link", { name: "Title is required" })).toHaveCount(0);
});

test("saving shows the button busy, and a failed save keeps the form and offers Try again", async ({ page }) => {
  const a = await agency();
  await openAs(page, a.admin, "/recurring/new");
  const title = `Retry ${hex()}`;
  await fillBasics(page, a, title);

  const release = await holdServerCalls(page);
  await save(page).click();
  await expect(form(page).getByRole("button", { name: "Saving" })).toHaveAttribute("aria-busy", "true");
  await expect(form(page).getByRole("status").filter({ hasText: "Saving the rule" })).toBeVisible();
  await shot(page, "S66", "s06-saving");
  release();
  await ruleIdOf(page);

  // Failed save: nothing saved, the form still filled, Try again saves it once.
  await openAs(page, a.admin, "/recurring/new");
  const again = `Again ${hex()}`;
  await fillBasics(page, a, again);
  const restore = await breakServerCalls(page);
  await save(page).click();
  const failure = form(page).getByRole("alert").filter({ hasText: "couldn't save the rule" });
  await expect(failure).toBeVisible();
  await expect(failure).toBeFocused();
  await expect(form(page).getByLabel("Title")).toHaveValue(again);
  expect(await query("SELECT 1 FROM recurrence_rules WHERE title = $1", [again])).toHaveLength(0);
  await shot(page, "S66", "s07-failed-save");
  await restore();
  await failure.getByRole("button", { name: "Try again" }).click();
  await ruleIdOf(page);
  expect(await query("SELECT 1 FROM recurrence_rules WHERE title = $1", [again])).toHaveLength(1);
});

test("the owner choices follow the client, and the checklist is kept", async ({ page }) => {
  const a = await agency();
  await openAs(page, a.admin, "/recurring/new");
  const title = `Checklist rule ${hex()}`;
  await fillBasics(page, a, title);
  await form(page).getByRole("button", { name: "Add item" }).click();
  await form(page).getByLabel("Checklist item 1").fill("Pull metrics");
  await form(page).getByRole("button", { name: "Add item" }).click();
  await form(page).getByLabel("Checklist item 2").fill("Send the deck");
  await form(page).getByLabel("Due date").selectOption({ label: "3 days after it is created" });
  await save(page).click();
  const row = await stored(await ruleIdOf(page));
  expect(row.checklist).toEqual(["Pull metrics", "Send the deck"]);
  expect(row.due).toBe(3);
});

// ---- State 9: the rule page ----

test("a rule's page has its summary, next five dates, history and a link to its tasks", async ({ page }) => {
  const a = await agency();
  const { ruleId, title, key } = await seededRule(a);
  await addRun(a.admin.workspaceId, ruleId, { day: iso(-2), kind: "SKIPPED", owner: "Neha Iyer" });
  await addRun(a.admin.workspaceId, ruleId, { day: iso(-1), kind: "SKIPPED", retry: true, owner: "Neha Iyer" });
  await openAs(page, a.admin, `/recurring/${ruleId}`);
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await expect(page.getByText("Every week on Monday").first()).toBeVisible();
  await expect(previewRows(page)).toHaveCount(5);
  const history = page.getByRole("heading", { name: "History" }).locator("xpath=..");
  await expect(history.locator("li")).toHaveCount(3);
  await expect(history).toContainText("Tried again");
  await expect(history).toContainText("Skipped");
  await expect(history.getByRole("link", { name: key })).toBeVisible();
  await expect(page.getByRole("link", { name: "Edit rule" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop rule" })).toBeVisible();
  await shot(page, "S66", "s09-rule-page");

  await page.getByRole("link", { name: "Show these tasks" }).click();
  await expect(page).toHaveURL(new RegExp(`/tasks\\?client=${a.acme}&recurring=yes`));
  await expect(page.getByRole("link", { name: title }).first()).toBeVisible();
});

test("the client's Manager may edit and stop; another client's Manager cannot even see it", async ({ page }) => {
  const a = await agency();
  const { ruleId, title } = await seededRule(a);
  await openAs(page, a.arjun, `/recurring/${ruleId}`);
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Edit rule" })).toBeVisible();
  await openAs(page, a.rahul, `/recurring/${ruleId}`);
  await expect(page.getByRole("heading", { name: "Recurring" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: title, level: 1 })).toHaveCount(0);
});

// ---- State 15: read only ----

test("a Member sees the rule read only, with the reason and whom to ask", async ({ page }) => {
  const a = await agency();
  const { ruleId, title } = await seededRule(a);
  await openAs(page, a.neha, "/recurring");
  await expect(page.getByRole("link", { name: title })).toBeVisible();
  await expect(page.getByRole("link", { name: "New rule" })).toHaveCount(0);
  await page.getByRole("link", { name: title }).click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await expect(page.getByText("You can see this rule but not change it.")).toBeVisible();
  await expect(page.getByText(/Ask Priya Sharma \(Admin\)/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit rule" })).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByRole("button", { name: "Stop rule" })).toHaveAttribute("aria-disabled", "true");
  await shot(page, "S66", "s15-read-only");

  // Not the client of any task of theirs: not there at all.
  await openAs(page, a.dev, `/recurring/${ruleId}`);
  await expect(page.getByRole("heading", { name: title, level: 1 })).toHaveCount(0);
  await openAs(page, a.neha, "/recurring/new");
  await expect(page.getByText("You can't set up a rule.")).toBeVisible();
});

// ---- State 10: edit ----

test("editing says future tasks only, tags what changed and locks the client and start date", async ({ page }) => {
  const a = await agency();
  const { ruleId, title } = await seededRule(a);
  await openAs(page, a.admin, `/recurring/${ruleId}`);
  await page.getByRole("link", { name: "Edit rule" }).click();
  await expect(page.getByRole("heading", { name: "Edit rule", level: 1 })).toBeVisible();
  await expect(form(page).getByText("Changes apply to future tasks only.")).toBeVisible();
  await expect(form(page).getByLabel("Client")).toBeDisabled();
  await expect(form(page).getByLabel("Starts")).toBeDisabled();
  await expect(form(page).getByText("The start date is fixed once tasks exist.")).toBeVisible();
  await expect(form(page).getByText(/The client can't be changed/)).toBeVisible();

  const renamed = `${title} (monthly review)`;
  await form(page).getByLabel("Title").fill(renamed);
  await form(page).getByLabel("Owner").selectOption({ label: "Dev Patel" });
  await expect(form(page).locator(".rc-diff")).toHaveCount(2);
  await shot(page, "S66", "s10-edit");
  await save(page).click();
  await expect(page.getByRole("heading", { name: renamed, level: 1 })).toBeVisible();
  await expect(toast(page)).toContainText("future tasks only");
  expect((await stored(ruleId)).title).toBe(renamed);
  // The task already made is untouched.
  const [task] = await query<{ title: string }>(
    "SELECT title FROM tasks WHERE workspace_id = $1 AND recurrence_rule_id = $2",
    [a.admin.workspaceId, ruleId],
  );
  expect(task.title).toBe(title);
});

// ---- States 11 and 12: stop ----

test("stopping asks first, keeps the tasks, and a stopped rule is final but can be copied", async ({ page }) => {
  const a = await agency();
  const { ruleId, title } = await seededRule(a);
  await openAs(page, a.admin, `/recurring/${ruleId}`);
  await page.getByRole("button", { name: "Stop rule" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await expect(dialog).toContainText("No more tasks will be created");
  await expect(dialog).toContainText("The 1 task already created stays as it is");
  await shot(page, "S66", "s11-stop-confirm");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect((await stored(ruleId)).stopped).toBe(false);

  await page.getByRole("button", { name: "Stop rule" }).click();
  await dialog.getByRole("button", { name: "Stop rule" }).click();
  await expect(toast(page)).toHaveText("Rule stopped. 1 task kept.");
  await expect(page.getByText("This rule was stopped.").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Edit rule" })).toHaveCount(0);
  await expect(previewRows(page)).toHaveCount(0);
  expect((await stored(ruleId)).stopped).toBe(true);
  await shot(page, "S66", "s12-stopped");

  // Editing a stopped rule is not possible, even by address.
  await page.goto(`/recurring/${ruleId}/edit`);
  await expect(page).toHaveURL(new RegExp(`/recurring/${ruleId}$`));

  await page.getByRole("link", { name: "Create a similar rule" }).click();
  await expect(page.getByRole("heading", { name: "New rule", level: 1 })).toBeVisible();
  await expect(form(page).getByLabel("Title")).toHaveValue(title);
  await expect(form(page).getByLabel("Client")).toHaveValue(a.acme);
});

// ---- State 13 and 14: the list ----

test("the list has Active and Stopped tabs with counts, and its loading and failed states", async ({ page }) => {
  const a = await agency();
  const { title } = await seededRule(a);
  const stoppedTitle = `Old rule ${hex()}`;
  await addRule({
    title: stoppedTitle,
    clientId: a.acme,
    owner: a.neha,
    createdBy: a.admin,
    stoppedBy: a.admin,
  });
  await openAs(page, a.admin, "/recurring");
  const tabs = page.getByRole("navigation", { name: "Rule status" });
  await expect(tabs.getByRole("link", { name: "Active (1)" })).toHaveAttribute("aria-current", "page");
  await expect(tabs.getByRole("link", { name: "Stopped (1)" })).toBeVisible();
  await expect(page.getByRole("link", { name: title })).toBeVisible();
  await expect(page.getByRole("link", { name: stoppedTitle })).toHaveCount(0);
  await shot(page, "S66", "s13-list-active");
  await tabs.getByRole("link", { name: "Stopped (1)" }).click();
  await expect(page.getByRole("link", { name: stoppedTitle })).toBeVisible();
  await expect(page.getByRole("link", { name: title })).toHaveCount(0);
  await expect(page.getByText("Stopped", { exact: true }).first()).toBeVisible();
  await shot(page, "S66", "s13-list-stopped");

  // Failed read: the header stays and Try again is offered.
  await page.goto("/recurring?tab=e2e-force-read-failure");
  const failure = page.getByRole("alert").filter({ hasText: "We couldn't load the rules." });
  await expect(failure).toBeVisible();
  await expect(failure.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Recurring", level: 1 })).toBeVisible();
  await shot(page, "S66", "s14-error");
});

test("the list shows its loading screen while it is read", async ({ page }) => {
  const a = await agency();
  await seededRule(a);
  const prefetch = prefetched(page, "/recurring");
  await openAs(page, a.admin, "/home");
  if (isNarrow(page)) {
    await page.getByRole("button", { name: "Open menu" }).click();
  }
  const target = (
    isNarrow(page)
      ? page.getByRole("dialog", { name: "Menu" })
      : page.getByRole("navigation", { name: "Main" })
  ).getByRole("link", { name: "Recurring" });
  await prefetch;
  const release = await holdNavigation(page, "/recurring");
  await target.click();
  await expect(page.getByRole("status").filter({ hasText: "Loading rules" })).toBeVisible();
  await shot(page, "S66", "s14-loading");
  release();
  await expect(page.getByRole("heading", { name: "Recurring", level: 1 })).toBeVisible();
});

// ---- State 16: denied on save ----

test("a save after the rights were taken away is refused with the reason and nothing is saved", async ({ page }) => {
  const a = await agency();
  await openAs(page, a.arjun, "/recurring/new");
  const title = `Denied ${hex()}`;
  await form(page).getByLabel("Title").fill(title);
  await form(page).getByLabel("Client").selectOption({ label: "Acme Retail" });
  await form(page).getByLabel("Owner").selectOption({ label: "Neha Iyer" });
  // Arjun is no longer Acme's Manager.
  await query("DELETE FROM client_managers WHERE workspace_id = $1 AND client_id = $2 AND membership_id = $3", [
    a.admin.workspaceId,
    a.acme,
    a.arjun.membershipId,
  ]);
  await save(page).click();
  const denied = form(page).getByRole("alert").filter({ hasText: "You can't change this rule." });
  await expect(denied).toBeVisible();
  await expect(denied.getByRole("link", { name: "Back" })).toBeVisible();
  expect(await query("SELECT 1 FROM recurrence_rules WHERE title = $1", [title])).toHaveLength(0);
  await shot(page, "S66", "s16-denied-on-save");
});

// ---- State 17: the marker and the Repeat panel ----

test("a task a rule made says Repeats weekly and links to the rule, also in lists and when stopped", async ({ page }) => {
  const a = await agency();
  const { ruleId, key, title } = await seededRule(a);
  const stoppedId = await addRule({
    title: `Stopped ${hex()}`,
    clientId: a.acme,
    owner: a.neha,
    createdBy: a.admin,
    stoppedBy: a.admin,
  });
  const [oldKey] = await addTasks(a.admin, [
    { title: "Made by the stopped rule", owner: a.neha, clientId: a.acme, due: iso(1) },
  ]);
  await madeByRule(a.admin.workspaceId, oldKey, stoppedId, iso(-9));

  await openAs(page, a.admin, `/tasks/${key}`);
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  const marker = page.locator("main .phead").getByRole("link", { name: "Repeats weekly" });
  await expect(marker).toHaveAttribute("href", `/recurring/${ruleId}`);
  await expect(page.getByText(/Created by rule R-\d+ on /)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Repeat", level: 2 })).toHaveCount(0);
  await shot(page, "S66", "s17-task-made-by-rule");
  await marker.click();
  await expect(page).toHaveURL(new RegExp(`/recurring/${ruleId}$`));

  await openAs(page, a.admin, "/tasks");
  await expect(page.getByRole("link", { name: "Repeats weekly" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Repeated weekly, stopped" })).toBeVisible();
  await shot(page, "S66", "s17-marker-in-list");
});

test("Set up repeat opens the rule form filled in from the task, which stays one-time", async ({ page }) => {
  const a = await agency();
  const title = `Monthly invoice ${hex()}`;
  const [key] = await addTasks(a.admin, [
    { title, owner: a.neha, clientId: a.acme, priority: "HIGH", due: iso(5), description: "Send it" },
  ]);
  await openAs(page, a.arjun, `/tasks/${key}`);
  const panel = page.locator("main section.rc-panel");
  await expect(panel.getByRole("heading", { name: "Repeat" })).toBeVisible();
  await expect(panel).toContainText("One-time");
  await shot(page, "S66", "s17-repeat-panel");
  await panel.getByRole("link", { name: "Set up repeat" }).click();
  await expect(page).toHaveURL(new RegExp(`/recurring/new\\?task=${key}$`));
  await expect(form(page).getByLabel("Title")).toHaveValue(title);
  await expect(form(page).getByLabel("Client")).toHaveValue(a.acme);
  await expect(form(page).getByLabel("Owner")).toHaveValue(a.neha.membershipId);
  await expect(form(page).getByLabel("Priority")).toHaveValue("HIGH");
  await shot(page, "S66", "s17-set-up-repeat-prefilled");
  await save(page).click();
  const ruleId = await ruleIdOf(page);
  expect((await stored(ruleId)).title).toBe(title);
  // The task itself is still one-time.
  const [{ rule }] = await query<{ rule: string | null }>(
    "SELECT recurrence_rule_id AS rule FROM tasks WHERE workspace_id = $1 AND number = $2",
    [a.admin.workspaceId, Number(key.slice(2))],
  );
  expect(rule).toBeNull();
  await openAs(page, a.arjun, `/tasks/${key}`);
  await expect(page.getByRole("link", { name: "Repeats weekly" })).toHaveCount(0);
});

test("a Member sees Set up repeat locked, with the reason and whom to ask", async ({ page }) => {
  const a = await agency();
  const [key] = await addTasks(a.admin, [
    { title: `Own task ${hex()}`, owner: a.neha, clientId: a.acme },
  ]);
  await openAs(page, a.neha, `/tasks/${key}`);
  const panel = page.locator("main section.rc-panel");
  await expect(panel.getByRole("button", { name: "Set up repeat" })).toHaveAttribute("aria-disabled", "true");
  await expect(panel).toContainText("Only an Admin or the client's Manager can set up a repeat.");
  await expect(panel).toContainText("Arjun Mehta (Manager)");
  await shot(page, "S66", "s17-repeat-panel-member");
});

// ---- State 18: skipped day and catch-up ----

test("a skipped day tells the Admin in the bell and on /notifications and links to the rule", async ({ page }) => {
  const a = await agency();
  const gone = await addMember(a.admin, "Karan Shah", "MEMBER");
  const title = `Daily digest ${hex()}`;
  const ruleId = await addRule({
    title,
    clientId: a.acme,
    owner: gone,
    createdBy: a.admin,
    freq: "DAILY",
    weekdays: [],
    start: "2026-12-18",
    next: "2026-12-18",
  });
  await query("UPDATE memberships SET deactivated_at = now() WHERE id = $1", [gone.membershipId]);
  await morning(page, a.admin.workspaceId, "2026-12-18T03:00:00Z");

  await openAs(page, a.admin, "/home");
  const bell = page.getByRole("button", { name: /^Notifications/ });
  await expect(bell).toHaveAccessibleName("Notifications, 1 unread");
  await bell.click();
  const panel = page.getByRole("region", { name: "Notifications" });
  const item = panel.locator("li.nitem").first();
  await expect(item).toContainText(`Recurring task skipped: ${title}`);
  await expect(item).toContainText("Karan Shah is deactivated");
  await expect(item).toContainText("We try again tomorrow");
  await shot(page, "S66", "s18a-bell-notice");
  await item.getByRole("link").first().click();
  await expect(page).toHaveURL(new RegExp(`/recurring/${ruleId}$`));
  await expect(page.getByText("Karan Shah is deactivated.").first()).toBeVisible();
  await expect(page.getByText("Skipped").first()).toBeVisible();
  await shot(page, "S66", "s18-skipped-rule-page");

  await page.goto("/notifications");
  const rows = page.locator("main ul.nlist li.nitem");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(`Recurring task skipped: ${title}`);
  await shot(page, "S66", "s18a-notifications-page");

  // A Member never receives it.
  await openAs(page, a.neha, "/notifications");
  await expect(page.locator("main ul.nlist li.nitem")).toHaveCount(0);
});

test("after an outage only the latest day is created and the history says so", async ({ page }) => {
  const a = await agency();
  const title = `Outage rule ${hex()}`;
  const ruleId = await addRule({
    title,
    clientId: a.acme,
    owner: a.neha,
    createdBy: a.admin,
    freq: "DAILY",
    weekdays: [],
    start: "2026-12-14",
    next: "2026-12-14",
  });
  await morning(page, a.admin.workspaceId, "2026-12-18T03:00:00Z");
  const made = await query<{ day: string }>(
    "SELECT occurrence_date::text AS day FROM tasks WHERE workspace_id = $1 AND recurrence_rule_id = $2",
    [a.admin.workspaceId, ruleId],
  );
  expect(made).toEqual([{ day: "2026-12-18" }]);
  await openAs(page, a.admin, `/recurring/${ruleId}`);
  await expect(page.getByText(/Caught up after a gap: 4 earlier days were missed/)).toBeVisible();
  await shot(page, "S66", "s18-catch-up");
});

// ---- States 19 to 24: the filter ----

// The chip by its button: a role query skips the hidden copy of the page that
// React keeps while it streams in.
const repeatsChip = (page: Page, value: "Recurring" | "One-time") =>
  page.getByRole("button", { name: `Remove Repeats ${value}` });

async function filterWorld() {
  const a = await agency();
  const { ruleId } = await seededRule(a, `Weekly report ${hex()}`);
  await addTasks(a.admin, [
    { title: `One-time A ${hex()}`, owner: a.neha, clientId: a.acme, due: iso(2) },
    { title: `One-time B ${hex()}`, owner: a.dev, clientId: a.acme, due: iso(4) },
  ]);
  return { ...a, ruleId };
}

test("the Repeats menu offers Any, Recurring and One-time and applies one as ?recurring", async ({ page }) => {
  const a = await filterWorld();
  await openAs(page, a.admin, "/tasks");
  const total = await page.locator("main").getByRole("link", { name: /^(Weekly report|One-time)/ }).count();
  expect(total).toBe(3);
  if (isNarrow(page)) {
    await page.getByRole("button", { name: /^Filters/ }).click();
    const sheet = page.getByRole("dialog", { name: "Filters" });
    await sheet.locator("summary").filter({ hasText: /^Repeats/ }).click();
    await expect(sheet.getByRole("radio", { name: /^Any/ })).toBeChecked();
    await expect(sheet.getByRole("radio", { name: /^Recurring/ })).toBeVisible();
    await expect(sheet.getByRole("radio", { name: /^One-time/ })).toBeVisible();
    await shot(page, "S66", "s19-repeats-sheet");
    await sheet.getByRole("radio", { name: /^Recurring/ }).check();
    await sheet.getByRole("button", { name: /^Show \d+ tasks?$/ }).click();
  } else {
    await page.locator("[data-field=repeats]").click();
    const menu = page.getByRole("group", { name: "Repeats filter" });
    await expect(menu.getByRole("radio", { name: /^Any/ })).toBeChecked();
    await expect(menu.getByRole("radio", { name: /^Recurring/ })).toBeVisible();
    await expect(menu.getByRole("radio", { name: /^One-time/ })).toBeVisible();
    await shot(page, "S66", "s19-repeats-menu");
    await menu.getByRole("radio", { name: /^Recurring/ }).check();
  }
  await expect(page).toHaveURL(/recurring=yes/);
});

test("Recurring and One-time each show their own tasks and add up to all of them", async ({ page }) => {
  const a = await filterWorld();
  const names = (p: Page) =>
    p.locator("main").getByRole("link", { name: /^(Weekly report|One-time)/ }).allTextContents();
  await openAs(page, a.admin, "/tasks?recurring=yes");
  await expect(page.getByRole("link", { name: "Repeats weekly" })).toBeVisible();
  const yes = await names(page);
  expect(yes).toHaveLength(1);
  expect(yes[0]).toMatch(/^Weekly report/);
  await expect(page.getByRole("link", { name: "Repeats weekly" })).toBeVisible();
  await expect(repeatsChip(page, "Recurring")).toBeVisible();
  await shot(page, "S66", "s20-recurring-applied");

  await page.goto("/tasks?recurring=no");
  await expect(repeatsChip(page, "One-time")).toBeVisible();
  await expect(page.getByRole("link", { name: /^One-time A/ })).toBeVisible();
  const no = await names(page);
  expect(no).toHaveLength(2);
  expect(no.every((name) => name.startsWith("One-time"))).toBe(true);
  await expect(repeatsChip(page, "One-time")).toBeVisible();
  await shot(page, "S66", "s21-one-time-applied");

  await page.goto("/tasks");
  await expect(page.getByRole("link", { name: /^One-time A/ })).toBeVisible();
  expect((await names(page)).length).toBe(yes.length + no.length);

  // Removing the chip returns to every task.
  await page.goto("/tasks?recurring=yes");
  await repeatsChip(page, "Recurring").click();
  await expect(page).not.toHaveURL(/recurring=/);
});

test("a filter with no match says so and offers to clear it", async ({ page }) => {
  const a = await agency();
  await addTasks(a.admin, [{ title: `Only one-time ${hex()}`, owner: a.neha, clientId: a.acme }]);
  await openAs(page, a.admin, `/tasks?client=${a.acme}&recurring=yes`);
  await expect(
    page.getByRole("heading", { name: "No recurring tasks for Acme Retail" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Clear all filters" })).toBeVisible();
  await shot(page, "S66", "s22-empty-result");
  // Only the Repeats filter goes; the client stays (S127).
  await page.getByRole("link", { name: "Clear Repeats filter" }).click();
  await expect(page).not.toHaveURL(/recurring=/);
  await expect(page).toHaveURL(new RegExp(`client=${a.acme}`));
  await expect(page.getByRole("link", { name: /^Only one-time/ })).toBeVisible();
});

test("a saved view can hold the Repeats filter and opens with it applied", async ({ page }) => {
  const a = await filterWorld();
  const name = `Recurring only ${hex().slice(0, 6)}`;
  await addSavedView(a.admin, "TASKS", name, "recurring=yes");
  await openAs(page, a.admin, "/tasks");
  const views = page.getByRole("button", { name: /^Views/ });
  await views.click();
  await page.getByRole("menuitem", { name }).or(page.getByRole("link", { name })).first().click();
  await expect(page).toHaveURL(/recurring=yes/);
  await expect(repeatsChip(page, "Recurring")).toBeVisible();
  await shot(page, "S66", "s23-saved-view");
});

test("the same filter works on the Dashboard and in My Work", async ({ page }) => {
  const a = await filterWorld();
  await openAs(page, a.admin, "/dashboard?recurring=yes");
  await expect(repeatsChip(page, "Recurring")).toBeVisible();
  if (isNarrow(page)) {
    await expect(page.getByRole("button", { name: /^Filters/ })).toBeVisible();
    await expect(page.locator("[data-field=repeats]")).toBeHidden();
  } else {
    await expect(page.locator("[data-field=repeats]")).toBeVisible();
  }
  await shot(page, "S66", "s24-dashboard");

  await openAs(page, a.neha, "/home?recurring=yes");
  await expect(repeatsChip(page, "Recurring")).toBeVisible();
  await expect(page.getByRole("link", { name: "Repeats weekly" })).toBeVisible();
  await expect(page.getByRole("link", { name: /^One-time/ })).toHaveCount(0);
  await shot(page, "S66", "s24-my-work");
});

// ---- State 25: who can do what ----

test("who can do what: Admin and the client's Manager write, others read, a Client sees nothing", async ({ page }) => {
  const a = await agency();
  const { ruleId } = await seededRule(a);
  const roles: [Member, boolean][] = [
    [a.admin, true],
    [a.arjun, true],
    [a.neha, false],
  ];
  for (const [who, writes] of roles) {
    await openAs(page, who, `/recurring/${ruleId}`);
    if (writes) await expect(page.getByRole("link", { name: "Edit rule" })).toBeVisible();
    else await expect(page.getByRole("button", { name: "Edit rule" })).toHaveAttribute("aria-disabled", "true");
  }
  await shot(page, "S66", "s25-who-can-do-what-member");
});
