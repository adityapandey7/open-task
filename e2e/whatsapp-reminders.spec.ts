// E10 S87: the WhatsApp due-date reminder, on the production build. The messages
// are the rows of the fake provider's outbox (outbound_whatsapp), read through the
// e2e database helper; the reminder jobs are driven through POST /api/jobs/run
// with x-test-now (a Tuesday morning in India time) and x-test-job-prefix, so
// that parallel tests and --repeat-each never run each other's jobs. The screen
// is the "Due-date reminder" row of the Notifications panel on My profile
// (screenshots S87-*). Every test runs at both viewports.
import { randomUUID } from "node:crypto";
import { expect, test, type APIResponse, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addClientUser,
  addMember,
  addTasks,
  openAs,
  shot,
  studio,
  type Member,
} from "./client-work-db";

const route = "/api/jobs/run";
const PHONE = "+919876543210";
/** Tuesday 22 Dec 2026, 08:30 India time. */
const MORNING = "2026-12-22T03:00:00Z";
const TODAY = "2026-12-22";
const TOMORROW = "2026-12-23";

async function agency() {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  const dev = await addMember(all.admin, "Dev Nair", "MEMBER");
  const meera = await addClientUser(all.admin, "Meera Kapoor", all.acme);
  return { ...all, neha, dev, meera };
}
type Agency = Awaited<ReturnType<typeof agency>>;

const run = (page: Page, now: string, prefix: string): Promise<APIResponse> =>
  page.request.post(route, {
    headers: {
      authorization: `Bearer ${process.env.E2E_CRON_SECRET}`,
      "x-test-now": now,
      "x-test-job-prefix": prefix,
    },
  });

/** What the every-minute scheduler does from 08:00: the tick, then the day's reminders. */
async function morning(page: Page, a: Agency, now = MORNING) {
  const ws = a.admin.workspaceId;
  expect((await run(page, now, `notify.tick:${ws}:`)).status()).toBe(200);
  const jobs = await run(page, now, `notify.reminder:${ws}:`);
  expect(jobs.status()).toBe(200);
  return jobs.json();
}

/** Delivers one person's queued reminders, a minute after they were made. */
async function deliver(page: Page, who: Member, now = MORNING) {
  const later = new Date(Date.parse(now) + 60_000).toISOString();
  return (await run(page, later, `reminder:${who.membershipId}:`)).json();
}

interface Chat {
  template: string;
  params: Record<string, string>;
  status: string;
  task_id: string | null;
  provider_message_id: string | null;
}
const remindersTo = (who: Member) =>
  query<Chat>(
    `SELECT template, params, status::text AS status, task_id, provider_message_id
     FROM outbound_whatsapp
     WHERE workspace_id = $1 AND user_id = $2 AND template = 'task_due_reminder'
     ORDER BY created_at, (params->>'key')`,
    [who.workspaceId, who.userId],
  );
const keysOf = (rows: Chat[]) => rows.map((row) => row.params.key);

/** Opts in with a number, as My profile does; `tick` also ticks the reminder box. */
async function wantsReminders(
  a: Agency,
  who: Member,
  options: { tick?: boolean; eve?: boolean } = {},
) {
  await query(
    `UPDATE users SET phone = $2, whatsapp_opt_in_at = now() - interval '1 day',
       whatsapp_opt_out_at = NULL, whatsapp_replies_reviewed_at = now() WHERE id = $1`,
    [who.userId, PHONE],
  );
  const events = [
    ...(options.tick === false ? [] : ["DUE_REMINDER"]),
    ...(options.eve ? ["DUE_REMINDER_EVE"] : []),
  ];
  for (const event of events) {
    await query(
      `INSERT INTO notification_preferences (id, workspace_id, membership_id, event, channel, enabled)
       VALUES ($1, $2, $3, $4::"NotificationPreferenceEvent", 'WHATSAPP', true)`,
      [randomUUID(), a.admin.workspaceId, who.membershipId, event],
    );
  }
}

const tag = () => randomUUID().slice(0, 12);

// ---- Criterion 1: one message per due task, naming the task and ID, with a reply hint and link ----

test("a task due today gets one WhatsApp message that names the task and its ID, and the provider's id is kept", async ({
  page,
}) => {
  const a = await agency();
  await wantsReminders(a, a.neha);
  const t = tag();
  const [first, second] = await addTasks(a.admin, [
    { title: `Send revised quote ${t}`, owner: a.neha, clientId: a.northstar, due: TODAY, status: "In progress" },
    { title: `Approve banner copy ${t}`, owner: a.neha, due: TODAY, status: "In progress" },
  ]);

  expect(await morning(page, a)).toMatchObject({ failed: 0 });
  const queued = await remindersTo(a.neha);
  expect(keysOf(queued)).toEqual([first, second]);
  expect(queued.every((row) => row.status === "PENDING")).toBe(true);

  expect(await deliver(page, a.neha)).toMatchObject({ claimed: 1, done: 1, failed: 0 });
  const sent = await remindersTo(a.neha);
  expect(sent.every((row) => row.status === "SENT")).toBe(true);
  expect(sent[0].params).toMatchObject({
    name: "Neha",
    key: first,
    title: `Send revised quote ${t}`,
    due: "today, Tue 22 Dec",
  });
  expect(sent[0].params.client).not.toBe("Internal");
  expect(sent[1].params).toMatchObject({ key: second, client: "Internal" });
  // The link opens the task; the hint to reply is in the template itself.
  expect(sent[0].params.link).toMatch(new RegExp(`/tasks/${first}$`));
  // A quoted reply can name the task: the provider's id is stored against it.
  for (const row of sent) {
    expect(row.provider_message_id).toMatch(/^wamid\./);
    expect(row.task_id).not.toBeNull();
  }
  expect(new Set(sent.map((row) => row.provider_message_id)).size).toBe(2);
});

// ---- Criterion 2: when ----

test("the morning before is sent only when chosen, and a second run sends nothing again", async ({
  page,
}) => {
  const a = await agency();
  await wantsReminders(a, a.neha);
  await wantsReminders(a, a.dev, { eve: true });
  const t = tag();
  const [, , today, tomorrow] = await addTasks(a.admin, [
    { title: `Neha tomorrow ${t}`, owner: a.neha, due: TOMORROW, status: "In progress" },
    { title: `Neha later ${t}`, owner: a.neha, due: "2026-12-30", status: "In progress" },
    { title: `Dev today ${t}`, owner: a.dev, due: TODAY, status: "In progress" },
    { title: `Dev tomorrow ${t}`, owner: a.dev, due: TOMORROW, status: "In progress" },
  ]);

  await morning(page, a);
  await morning(page, a);
  expect(await remindersTo(a.neha)).toEqual([]);
  const dev = await remindersTo(a.dev);
  expect(keysOf(dev)).toEqual([today, tomorrow]);
  expect(dev[1].params.due).toBe("tomorrow, Wed 23 Dec");

  await deliver(page, a.dev);
  await deliver(page, a.dev);
  const [{ n }] = await query<{ n: string }>(
    `SELECT count(*)::text AS n FROM outbound_whatsapp
     WHERE workspace_id = $1 AND user_id = $2 AND template = 'task_due_reminder' AND status = 'SENT'`,
    [a.admin.workspaceId, a.dev.userId],
  );
  expect(Number(n)).toBe(2);
});

// ---- Criterion 3: who is not reminded ----

test("nothing is sent without WhatsApp on, with the box unticked, after an opt-out, or to a client user", async ({
  page,
}) => {
  const a = await agency();
  // Box ticked, but WhatsApp never turned on.
  await query(
    `INSERT INTO notification_preferences (id, workspace_id, membership_id, event, channel, enabled)
     VALUES ($1, $2, $3, 'DUE_REMINDER', 'WHATSAPP', true)`,
    [randomUUID(), a.admin.workspaceId, a.neha.membershipId],
  );
  // WhatsApp on, box not ticked.
  await wantsReminders(a, a.dev, { tick: false });
  // A client user, with WhatsApp on and the box ticked, is still never reminded.
  await wantsReminders(a, a.meera);
  const t = tag();
  await addTasks(a.admin, [
    { title: `Neha ${t}`, owner: a.neha, due: TODAY, status: "In progress" },
    { title: `Dev ${t}`, owner: a.dev, due: TODAY, status: "In progress" },
  ]);
  await morning(page, a);
  for (const who of [a.neha, a.dev, a.meera]) expect(await remindersTo(who)).toEqual([]);

  // Opted out after ticking: nothing either.
  await wantsReminders(a, a.admin);
  await addTasks(a.admin, [{ title: `Admin ${t}`, owner: a.admin, due: TODAY, status: "In progress" }]);
  await query("UPDATE users SET whatsapp_opt_out_at = now() WHERE id = $1", [a.admin.userId]);
  await morning(page, a);
  expect(await remindersTo(a.admin)).toEqual([]);
});

test("a completed, parked or Reported done task, one with no due date, and one they only follow are not reminded", async ({
  page,
}) => {
  const a = await agency();
  await wantsReminders(a, a.neha);
  const t = tag();
  const [, flagged, , , open] = await addTasks(a.admin, [
    { title: `Done ${t}`, owner: a.neha, due: TODAY, status: "Completed" },
    { title: `Flagged ${t}`, owner: a.neha, due: TODAY, status: "In progress" },
    { title: `No date ${t}`, owner: a.neha, status: "In progress" },
    { title: `Parked ${t}`, owner: a.neha, due: TODAY, status: "Parked" },
    { title: `Open ${t}`, owner: a.neha, due: TODAY, status: "In progress" },
    { title: `Dev's ${t}`, owner: a.dev, due: TODAY, status: "In progress" },
  ]);
  await query(
    `UPDATE tasks SET reported_done_at = now(), reported_done_by_id = $2
     WHERE workspace_id = $1 AND number = $3`,
    [a.admin.workspaceId, a.neha.membershipId, Number(flagged.slice(2))],
  );
  await morning(page, a);
  expect(keysOf(await remindersTo(a.neha))).toEqual([open]);
});

test("at most five a morning, in task-number order", async ({ page }) => {
  const a = await agency();
  await wantsReminders(a, a.neha);
  const t = tag();
  const keys = await addTasks(
    a.admin,
    Array.from({ length: 7 }, (_, i) => ({
      title: `Item ${i} ${t}`,
      owner: a.neha,
      due: TODAY,
      status: "In progress",
    })),
  );
  await morning(page, a);
  expect(keysOf(await remindersTo(a.neha))).toEqual(keys.slice(0, 5));
});

test("a person who opts out before delivery is sent nothing", async ({ page }) => {
  const a = await agency();
  await wantsReminders(a, a.neha);
  await addTasks(a.admin, [
    { title: `Late opt-out ${tag()}`, owner: a.neha, due: TODAY, status: "In progress" },
  ]);
  await morning(page, a);
  await query("UPDATE users SET whatsapp_opt_out_at = now() WHERE id = $1", [a.neha.userId]);
  await deliver(page, a.neha);
  const [row] = await remindersTo(a.neha);
  expect(row.status).toBe("SKIPPED");
});

// ---- The Notifications panel: the "Due-date reminder" row (mockup states) ----

const panel = (page: Page) => page.locator("main form#notifications");
const row = (page: Page) =>
  panel(page).locator("tr.ev").filter({ has: page.getByRole("rowheader", { name: /^Due-date reminder/ }) });
const reminderBox = (page: Page) =>
  panel(page).getByRole("checkbox", { name: /^WhatsApp( \(not turned on\))? for Due-date reminder$/ });
const saveButton = (page: Page) => panel(page).getByRole("button", { name: /^Sav/ });
const savedStatus = (page: Page) => panel(page).getByRole("status").filter({ hasText: "Saved." });
const phonePanel = (page: Page) => page.locator("main form#phone-whatsapp");

async function openSettings(page: Page, user: Member) {
  await openAs(page, user, "/profile");
  await expect(saveButton(page)).toBeVisible();
}

test("the row is WhatsApp only, off for a new person, and unavailable until WhatsApp is on", async ({
  page,
}) => {
  const a = await agency();
  await openSettings(page, a.neha);
  await expect(row(page)).toBeVisible();
  await expect(row(page).getByText("New", { exact: true })).toBeVisible();
  await expect(row(page)).toContainText("A WhatsApp message on the morning a task you own is due");
  // In-app and email are not offered, and say so rather than showing a box.
  await expect(row(page).getByText("Not offered")).toHaveCount(2);
  await expect(row(page).getByRole("checkbox")).toHaveCount(1);
  await expect(reminderBox(page)).not.toBeChecked();
  await expect(reminderBox(page)).toBeDisabled();
  // Not ticking it is not a warning.
  await expect(row(page).locator(".rowwarn")).toHaveCount(0);
  await expect(row(page).getByRole("group", { name: "When" })).toHaveCount(0);
  await shot(page, "S87", "prefs-whatsapp-off");
});

test("ticking it shows the When choice; the morning before is saved with it, and restoring clears both", async ({
  page,
}) => {
  const a = await agency();
  await query(
    `UPDATE users SET phone = $2, whatsapp_opt_in_at = now(), whatsapp_replies_reviewed_at = now() WHERE id = $1`,
    [a.neha.userId, PHONE],
  );
  await openSettings(page, a.neha);
  await expect(reminderBox(page)).toBeEnabled();
  await reminderBox(page).check();

  const when = row(page).getByRole("group", { name: "When" });
  await expect(when).toBeVisible();
  const morningOnly = when.getByRole("radio", { name: /^On the morning it is due/ });
  const before = when.getByRole("radio", { name: "The morning before as well" });
  await expect(morningOnly).toBeChecked();
  await expect(when).toContainText("open tasks you own that have a due date");
  await expect(when).toContainText("At most 5 messages a morning");
  await shot(page, "S87", "prefs-ticked");

  await before.check();
  await expect(before).toBeChecked();
  await saveButton(page).click();
  await expect(savedStatus(page)).toBeVisible();
  const stored = await query<{ event: string; channel: string; enabled: boolean }>(
    `SELECT event::text AS event, channel::text AS channel, enabled FROM notification_preferences
     WHERE membership_id = $1 ORDER BY event`,
    [a.neha.membershipId],
  );
  expect(stored).toEqual([
    { event: "DUE_REMINDER", channel: "WHATSAPP", enabled: true },
    { event: "DUE_REMINDER_EVE", channel: "WHATSAPP", enabled: true },
  ]);
  await shot(page, "S87", "prefs-saved");

  // It is still chosen after a reload.
  await page.reload();
  await expect(saveButton(page)).toBeVisible();
  await expect(reminderBox(page)).toBeChecked();
  await expect(
    row(page).getByRole("radio", { name: "The morning before as well" }),
  ).toBeChecked();

  // Unticking the reminder drops "the morning before" with it.
  await reminderBox(page).uncheck();
  await expect(row(page).getByRole("group", { name: "When" })).toHaveCount(0);
  await saveButton(page).click();
  await expect(savedStatus(page)).toBeVisible();
  const after = await query<{ n: string }>(
    `SELECT count(*)::text AS n FROM notification_preferences
     WHERE membership_id = $1 AND event::text LIKE 'DUE_REMINDER%'`,
    [a.neha.membershipId],
  );
  expect(Number(after[0].n)).toBe(0);
});

test("turning WhatsApp off on the profile disables the box again but keeps what was ticked", async ({
  page,
}) => {
  const a = await agency();
  await wantsReminders(a, a.neha);
  await openSettings(page, a.neha);
  await expect(reminderBox(page)).toBeChecked();
  await phonePanel(page).getByLabel("Send me WhatsApp messages on this number").uncheck();
  await phonePanel(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(panel(page).locator("#wa-why")).toContainText("WhatsApp is off.");
  await expect(reminderBox(page)).toBeDisabled();
  await expect(reminderBox(page)).toBeChecked();
});

test("a client user's profile has no reminder row", async ({ page }) => {
  const a = await agency();
  await openAs(page, a.meera, "/profile");
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.getByRole("rowheader", { name: /^Due-date reminder/ })).toHaveCount(0);
});
