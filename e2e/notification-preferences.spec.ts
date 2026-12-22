// S59: notification preferences, the Notifications panel on My profile. One
// test per acceptance criterion, then the mockup's states. Every check runs at
// both viewports.
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import pg from "pg";
import { query } from "./auth-db";
import { addClientUser, addMember, openAs, shot, studio, type Member } from "./client-work-db";
import {
  breakServerCalls,
  button,
  heading,
  holdServerCalls,
  isNarrow,
} from "./helpers";

async function agency() {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  return { ...all, neha };
}

const EVENTS = ["Assigned to me", "Mentioned", "Approval decision", "Daily digest"];
const SHOWN = "+91 98765 43210";

const panel = (page: Page) => page.locator("main form#notifications");
const phonePanel = (page: Page) => page.locator("main form#phone-whatsapp");
/** A box by what it is for; on a phone the name also says "(not turned on)". */
const box = (page: Page, event: string, channel: "In-app" | "Email" | "WhatsApp") =>
  panel(page).getByRole("checkbox", {
    name: new RegExp(`^${channel}( \\(not turned on\\))? for ${event}$`),
  });
const save = (page: Page) => panel(page).getByRole("button", { name: /^Sav/ });
const restore = (page: Page) =>
  panel(page).getByRole("button", { name: "Restore starting settings", exact: true });
const pill = (page: Page) => panel(page).locator(".pill");
const saved = (page: Page) =>
  panel(page).getByRole("status").filter({ hasText: "Saved." });
const why = (page: Page) => panel(page).locator("#wa-why");
const warnings = (page: Page) => panel(page).locator(".rowwarn");
const bell = (page: Page) =>
  page.getByRole("banner").getByRole("button", { name: /^Notifications/ });

/** Opens My profile and waits for the loaded panel, not its placeholder. */
async function openSettings(page: Page, user: Member) {
  await openAs(page, user, "/profile");
  await expect(save(page)).toBeVisible();
}

async function stored(user: Member) {
  return query<{ event: string; channel: string; enabled: boolean }>(
    `SELECT event, channel, enabled FROM notification_preferences
     WHERE membership_id = $1 ORDER BY event, channel`,
    [user.membershipId],
  );
}

/** A number on the person's record, opted in if `on`. */
async function setPhone(user: Member, on: boolean) {
  await query(
    `UPDATE users SET phone = '+919876543210',
       whatsapp_opt_in_at = ${on ? "now()" : "NULL"} WHERE id = $1`,
    [user.userId],
  );
}

/** The Admin gives the person a new task, through the New task page. */
async function assignThroughTheForm(page: Page, admin: Member, to: string) {
  const title = `Homepage review ${randomBytes(8).toString("hex")}`;
  await openAs(page, admin, "/tasks/new");
  const main = page.locator("main");
  await main.getByLabel("Title").fill(title);
  await main.getByLabel("Client").selectOption({ label: "Acme Retail" });
  await main.getByLabel("Owner").selectOption({ label: to });
  await button(page, "Create task").click();
  await expect(page).toHaveURL(/\/tasks(\/T-\d+)?(\?.*)?$/);
  await expect(page).not.toHaveURL(/\/tasks\/new/);
  const [{ number }] = await query<{ number: number }>(
    "SELECT number FROM tasks WHERE workspace_id = $1 AND title = $2",
    [admin.workspaceId, title],
  );
  return { title, key: `T-${number}` };
}

async function mentionThroughTheForm(page: Page, admin: Member, key: string, name: string) {
  await openAs(page, admin, `/tasks/${key}`);
  const comment = page.getByLabel("Add a comment");
  await comment.fill(`Please check @${name.slice(0, 4)}`);
  await page.getByRole("option", { name: new RegExp(name) }).click();
  await button(page, "Post comment").click();
  await expect(comment).toHaveValue("");
}

// ---- Acceptance criteria ----

// AC2: a new user's starting settings.
test("a new user has the digest on and only the three events instant", async ({ page }) => {
  const a = await agency();
  await openSettings(page, a.neha);
  await expect(panel(page).getByRole("heading", { level: 2, name: "Notifications" })).toBeVisible();
  await expect(pill(page)).toHaveText("Daily digest on");
  // Three groups; the rows are the three instant events, the digest and (S87)
  // the WhatsApp-only due-date reminder, which is off until ticked.
  await expect(panel(page).locator("tr.grp th")).toHaveText([
    "Right away · sent as soon as it happens",
    "Once a day",
    "Reminders · one WhatsApp message for each task, so a reply is about one task",
  ]);
  const rowNames = await panel(page)
    .locator("tr.ev th[scope=row]")
    .evaluateAll((cells) => cells.map((cell) => cell.firstChild!.textContent));
  expect(rowNames).toEqual([...EVENTS, "Due-date reminder"]);
  for (const event of EVENTS) {
    await expect(box(page, event, "In-app")).toBeChecked();
    await expect(box(page, event, "Email")).toBeChecked();
    await expect(box(page, event, "WhatsApp")).not.toBeChecked();
    await expect(box(page, event, "WhatsApp")).toBeDisabled();
  }
  await expect(why(page)).toContainText("WhatsApp is not available yet.");
  await expect(warnings(page)).toHaveCount(0);
  expect(await stored(a.neha)).toEqual([]);
  await shot(page, "S59");
  await shot(page, "S59", "defaults");
});

// AC1: every event and channel can be set on or off, and stays set.
test("each event and channel can be set off and on and stays as saved", async ({ page }) => {
  const a = await agency();
  await setPhone(a.neha, true);
  await openSettings(page, a.neha);
  const channels = ["In-app", "Email", "WhatsApp"] as const;

  for (const event of EVENTS) {
    await box(page, event, "In-app").uncheck();
    await box(page, event, "Email").uncheck();
    await box(page, event, "WhatsApp").check();
  }
  await save(page).click();
  await expect(saved(page)).toContainText("Your notification choices are updated.");
  expect(await stored(a.neha)).toHaveLength(12);
  await page.reload();
  await expect(save(page)).toBeVisible();
  for (const event of EVENTS) {
    await expect(box(page, event, "In-app")).not.toBeChecked();
    await expect(box(page, event, "Email")).not.toBeChecked();
    await expect(box(page, event, "WhatsApp")).toBeChecked();
  }

  // And back again, one box at a time the other way.
  for (const event of EVENTS) {
    for (const channel of channels) {
      await box(page, event, channel).setChecked(channel !== "WhatsApp");
    }
  }
  await save(page).click();
  await expect(saved(page)).toBeVisible();
  expect(await stored(a.neha)).toEqual([]);
});

// AC1: later sends obey it. In-app is the channel that sends today.
test("an event turned off in the app no longer reaches the bell, the others still do", async ({ page }) => {
  const a = await agency();
  await openSettings(page, a.neha);
  await box(page, "Assigned to me", "In-app").uncheck();
  await save(page).click();
  await expect(saved(page)).toBeVisible();

  const task = await assignThroughTheForm(page, a.admin, "Neha Iyer");
  await openAs(page, a.neha, "/notifications");
  await expect(page.getByRole("heading", { level: 2, name: "No notifications yet" })).toBeVisible();
  await expect(bell(page)).toHaveAccessibleName("Notifications");

  // A mention was left on: it arrives.
  await mentionThroughTheForm(page, a.admin, task.key, "Neha Iyer");
  await openAs(page, a.neha, "/notifications");
  const rows = page.locator("main .nlist li");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("mentioned you on");
  await expect(bell(page)).toHaveAccessibleName("Notifications, 1 unread");

  // Turned on again, the next assignment arrives; the earlier one never does.
  await openSettings(page, a.neha);
  await box(page, "Assigned to me", "In-app").check();
  await save(page).click();
  await expect(saved(page)).toBeVisible();
  const next = await assignThroughTheForm(page, a.admin, "Neha Iyer");
  await openAs(page, a.neha, "/notifications");
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: next.title })).toContainText("assigned you");
  await expect(rows.filter({ hasText: "assigned you" })).toHaveCount(1);
});

// ---- The mockup's states ----

test("WhatsApp is off until the phone panel turns it on, and ticks are kept", async ({ page }) => {
  const a = await agency();
  await setPhone(a.neha, false);
  await openSettings(page, a.neha);
  await expect(why(page)).toContainText("WhatsApp is off. We have your number");
  // The column says so; on a phone each box says it instead (the headings are
  // kept for screen readers only).
  await expect(panel(page).getByRole("columnheader", { name: /^WhatsApp/ })).toContainText("Not turned on");
  await expect(panel(page).locator(".chnote").first()).toBeVisible({ visible: isNarrow(page) });
  for (const event of EVENTS) await expect(box(page, event, "WhatsApp")).toBeDisabled();
  await expect(box(page, "Mentioned", "WhatsApp")).toHaveAccessibleDescription(
    /We have your number, but you have not turned WhatsApp on\./,
  );
  await shot(page, "S59", "wa-off");

  // Turning it on above opens the column here, without a reload.
  await phonePanel(page).getByLabel("Send me WhatsApp messages on this number").check();
  await phonePanel(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(why(page)).toContainText(`WhatsApp is on for ${SHOWN}.`);
  await box(page, "Assigned to me", "WhatsApp").check();
  await box(page, "Approval decision", "WhatsApp").check();
  await save(page).click();
  await expect(saved(page)).toBeVisible();
  await expect(box(page, "Assigned to me", "WhatsApp")).toBeChecked();
  await expect(box(page, "Mentioned", "WhatsApp")).not.toBeChecked();
  await shot(page, "S59", "wa-on");

  // Turning it off above disables the column and keeps the ticks.
  await phonePanel(page).getByLabel("Send me WhatsApp messages on this number").uncheck();
  await phonePanel(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(why(page)).toContainText("WhatsApp is off.");
  await expect(box(page, "Assigned to me", "WhatsApp")).toBeDisabled();
  await expect(box(page, "Assigned to me", "WhatsApp")).toBeChecked();
  expect(await stored(a.neha)).toEqual([
    { event: "ASSIGNED", channel: "WHATSAPP", enabled: true },
    { event: "APPROVAL_DECIDED", channel: "WHATSAPP", enabled: true },
  ]);
});

test("changes are local until Save, an event with no channel is warned about, and Restore puts the start back", async ({ page }) => {
  const a = await agency();
  await openSettings(page, a.neha);
  await box(page, "Assigned to me", "Email").uncheck();
  await box(page, "Approval decision", "In-app").uncheck();
  await expect(warnings(page)).toHaveCount(0);
  await box(page, "Approval decision", "Email").uncheck();
  await expect(warnings(page)).toHaveText(
    "Every channel is off for this. You will not be told when it happens.",
  );
  await expect(panel(page).locator("tr.warnrow")).toContainText("Approval decision");
  await expect(pill(page)).toHaveText("Unsaved changes");
  expect(await stored(a.neha)).toEqual([]);
  await shot(page, "S59", "changed");

  await save(page).click();
  await expect(saved(page)).toBeVisible();
  await expect(pill(page)).toHaveText("Daily digest on");
  await expect(warnings(page)).toHaveCount(1);
  await shot(page, "S59", "saved");

  // Restore fills the form only; the banner goes with the edit.
  await restore(page).click();
  await expect(saved(page)).toHaveCount(0);
  await expect(box(page, "Approval decision", "Email")).toBeChecked();
  await expect(warnings(page)).toHaveCount(0);
  await expect(pill(page)).toHaveText("Unsaved changes");
  expect(await stored(a.neha)).toHaveLength(3);
  await save(page).click();
  await expect(saved(page)).toBeVisible();
  expect(await stored(a.neha)).toEqual([]);

  // The pill says when the digest is off altogether.
  await box(page, "Daily digest", "In-app").uncheck();
  await box(page, "Daily digest", "Email").uncheck();
  await save(page).click();
  await expect(pill(page)).toHaveText("Daily digest off");
});

test("shows Saving... and cannot be changed while it is held", async ({ page }) => {
  const a = await agency();
  await openSettings(page, a.neha);
  await box(page, "Mentioned", "Email").uncheck();
  const release = await holdServerCalls(page);
  await save(page).click();
  await expect(save(page)).toHaveText("Saving...");
  await expect(save(page)).toBeDisabled();
  await expect(restore(page)).toBeDisabled();
  await expect(box(page, "Assigned to me", "In-app")).toBeDisabled();
  await expect(panel(page)).toHaveAttribute("aria-busy", "true");
  await expect(pill(page)).toHaveText("Saving");
  await shot(page, "S59", "saving");
  release();
  await expect(saved(page)).toBeVisible();
  await expect(save(page)).toHaveText("Save");
});

test("says nothing was changed when saving fails, keeps the choices, and Save retries", async ({ page }) => {
  const a = await agency();
  await openSettings(page, a.neha);
  await box(page, "Mentioned", "Email").uncheck();
  const unbreak = await breakServerCalls(page);
  await save(page).click();
  const failed = panel(page).getByRole("alert");
  await expect(failed).toContainText("We could not save your changes. Nothing was changed.");
  await expect(box(page, "Mentioned", "Email")).not.toBeChecked();
  await expect(pill(page)).toHaveText("Unsaved changes");
  expect(await stored(a.neha)).toEqual([]);
  await shot(page, "S59", "failed-save");
  await unbreak();
  await save(page).click();
  await expect(saved(page)).toBeVisible();
  await expect(failed).toHaveCount(0);
  expect(await stored(a.neha)).toEqual([{ event: "MENTIONED", channel: "EMAIL", enabled: false }]);
});

test("the other panels do not wait while the choices load", async ({ page }) => {
  const a = await agency();
  await openAs(page, a.neha, "/home");
  // Holds the read of the choices for the few moments the placeholder is checked.
  const lock = new pg.Client({ connectionString: process.env.E2E_DATABASE_URL });
  await lock.connect();
  try {
    await lock.query("BEGIN");
    await lock.query("LOCK TABLE notification_preferences IN ACCESS EXCLUSIVE MODE");
    await page.goto("/profile", { waitUntil: "commit" });
    const loading = page.locator("main section#notifications");
    await expect(loading.getByRole("status")).toHaveText("Loading your notification choices...");
    await expect(loading.getByRole("heading", { level: 2, name: "Notifications" })).toBeVisible();
    await expect(phonePanel(page).getByLabel("Mobile phone number")).toBeVisible();
    await shot(page, "S59", "loading");
  } finally {
    await lock.query("ROLLBACK");
    await lock.end();
  }
  await expect(save(page)).toBeVisible();
});

test("says it could not load the choices, offers Try again, and shows no table", async ({ page }) => {
  const a = await agency();
  // A stored choice the app cannot read fails this person's read only.
  await query(`ALTER TYPE "NotificationChannel" ADD VALUE IF NOT EXISTS 'UNREADABLE'`);
  const id = randomUUID();
  await query(
    `INSERT INTO notification_preferences (id, workspace_id, membership_id, event, channel, enabled)
     VALUES ($1, $2, $3, 'MENTIONED', 'UNREADABLE', false)`,
    [id, a.neha.workspaceId, a.neha.membershipId],
  );
  await openAs(page, a.neha, "/profile");
  const failed = page.locator("main section#notifications");
  await expect(failed.getByRole("alert")).toContainText(
    "We could not load your notification choices. Please try again.",
  );
  await expect(phonePanel(page).getByLabel("Mobile phone number")).toBeVisible();
  await expect(page.locator("main table")).toHaveCount(0);
  await shot(page, "S59", "failed-load");

  await query("DELETE FROM notification_preferences WHERE id = $1", [id]);
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(save(page)).toBeVisible();
  await expect(box(page, "Mentioned", "Email")).toBeChecked();
});

test("can be used from the keyboard, and Enter on a box saves nothing", async ({ page }) => {
  const a = await agency();
  await setPhone(a.neha, false);
  await openSettings(page, a.neha);
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.postData()?.includes("DAILY_DIGEST")) sent.push(request.url());
  });
  await panel(page).getByRole("link", { name: "Phone and WhatsApp" }).focus();
  // Row by row, left to right; the unavailable WhatsApp boxes are passed over.
  const order = EVENTS.flatMap((event) => [
    box(page, event, "In-app"),
    box(page, event, "Email"),
  ]);
  for (const [at, next] of order.entries()) {
    await page.keyboard.press("Tab");
    await expect(next).toBeFocused();
    if (at === 3) {
      await shot(page, "S59", "keyboard-box");
      await page.keyboard.press("Space");
      await expect(next).not.toBeChecked();
      await page.keyboard.press("Enter");
      await expect(pill(page)).toHaveText("Unsaved changes");
    }
  }
  await page.keyboard.press("Tab");
  await expect(restore(page)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(save(page)).toBeFocused();
  await shot(page, "S59", "keyboard-save");
  expect(sent).toEqual([]);
  await page.keyboard.press("Enter");
  await expect(saved(page)).toBeVisible();
  // Exactly one save was sent: the one from Save.
  expect(sent).toHaveLength(1);
});

test("the bell's settings link lands on the panel", async ({ page }) => {
  const a = await agency();
  await openAs(page, a.neha, "/notifications");
  await page.locator("main .empty").getByRole("link", { name: "Notification settings" }).click();
  await expect(page).toHaveURL(/\/profile#notifications$/);
  await expect(heading(page, "My profile")).toBeVisible();
  await expect(save(page)).toBeVisible();
  await expect(panel(page).getByRole("heading", { level: 2, name: "Notifications" })).toBeInViewport();
});

test("a client user's profile has no notification choices", async ({ page }) => {
  const a = await agency();
  const anita = await addClientUser(a.admin, "Anita Rao", a.acme);
  await openAs(page, anita, "/portal/profile");
  // Wait for the loaded page before asserting what is not there.
  await expect(phonePanel(page).getByLabel("Mobile phone number")).toBeVisible();
  await expect(page.locator("main #notifications")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 2, name: "Notifications" })).toHaveCount(0);
});
