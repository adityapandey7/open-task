// S62: overdue escalation, on the production build. The messages are rows of the
// fake providers' outboxes (outbound_emails, outbound_whatsapp), read through the
// e2e database helper; the in-app alerts are shown in the bell and on the
// notifications page, which the mockup defines (the owner's and the manager's
// row). The day's check is driven through POST /api/jobs/run with x-test-now (a
// fixed Friday or Saturday morning in India time) and x-test-job-prefix, so that
// parallel tests and --repeat-each never run each other's jobs. Every test runs
// at both viewports.
import { randomUUID } from "node:crypto";
import { expect, test, type APIResponse, type Page } from "@playwright/test";
import { query } from "./auth-db";
import { addMember, addTasks, openAs, shot, studio, type Member } from "./client-work-db";
import { heading } from "./helpers";

const route = "/api/jobs/run";
const PHONE = "+919876543210";
/** 08:30 India time on Fri 11 Dec, Sat 12, Sun 13 Dec 2026. */
const FRI = "2026-12-11T03:00:00Z";
const SAT = "2026-12-12T03:00:00Z";
const SUN = "2026-12-13T03:00:00Z";
const THU = "2026-12-10";
const TITLE = "Update GST details on the Kapoor Interiors site";

async function agency() {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  return { ...all, neha };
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

/** What the every-minute scheduler does from 08:00: the tick, the day's check, the deliveries. */
async function morning(page: Page, a: Agency, now: string) {
  const ws = a.admin.workspaceId;
  expect((await run(page, now, `notify.tick:${ws}:`)).status()).toBe(200);
  const check = await run(page, now, `notify.escalation:${ws}:`);
  expect(check.status()).toBe(200);
  const result = await check.json();
  await deliver(page, a, now);
  return result;
}

const deliver = async (page: Page, a: Agency, now: string) =>
  (
    await run(
      page,
      new Date(Date.parse(now) + 60_000).toISOString(),
      `notify.deliver:${a.admin.workspaceId}:`,
    )
  ).json();

interface Mail {
  subject: string;
  body: string;
  status: string;
}
interface Chat {
  template: string;
  params: Record<string, string>;
  status: string;
  last_error: string | null;
}
const alertsTo = (who: Member) =>
  query<Mail>(
    `SELECT subject, body, status::text AS status FROM outbound_emails
     WHERE workspace_id = $1 AND "to" = $2
       AND (subject LIKE '%] Overdue: %' OR subject LIKE '%] Still overdue after %')
     ORDER BY created_at`,
    [who.workspaceId, who.email],
  );
const chatsTo = (who: Member, template: string) =>
  query<Chat>(
    `SELECT template, params, status::text AS status, last_error FROM outbound_whatsapp
     WHERE workspace_id = $1 AND user_id = $2 AND template = $3 ORDER BY created_at`,
    [who.workspaceId, who.userId, template],
  );
const rowsFor = async (who: Member, event: "OVERDUE_OWNER" | "OVERDUE_MANAGER") =>
  Number(
    (
      await query<{ n: string }>(
        `SELECT count(*)::text AS n FROM notifications
         WHERE workspace_id = $1 AND recipient_id = $2 AND event = $3::"NotificationEvent"`,
        [who.workspaceId, who.membershipId, event],
      )
    )[0].n,
  );

async function wantsWhatsApp(who: Member) {
  await query(
    `UPDATE users SET phone = $2, whatsapp_opt_in_at = now() - interval '1 day',
       whatsapp_opt_out_at = NULL WHERE id = $1`,
    [who.userId, PHONE],
  );
}

const setStatus = (a: Agency, key: string, name: string) =>
  query(
    `UPDATE tasks SET status_id = (SELECT id FROM task_statuses WHERE workspace_id = $1 AND name = $3)
     WHERE workspace_id = $1 AND number = $2`,
    [a.admin.workspaceId, Number(key.slice(2)), name],
  );
const redate = (a: Agency, key: string, due: string) =>
  query("UPDATE tasks SET due_date = $3::date WHERE workspace_id = $1 AND number = $2", [
    a.admin.workspaceId,
    Number(key.slice(2)),
    due,
  ]);

/** The mockup's task: owned by Neha, for a client Rahul manages, due on the Thursday. */
async function lateTask(a: Agency, title = TITLE, due = THU) {
  const [key] = await addTasks(a.admin, [
    { title, owner: a.neha, clientId: a.northstar, due, status: "In progress" },
  ]);
  return key;
}

// ---- Locators ----

const bell = (page: Page) => page.getByRole("button", { name: /^Notifications/ });
const panel = (page: Page) => page.getByRole("region", { name: "Notifications" });
const rowsIn = (page: Page) => panel(page).locator("li.nitem");

async function openPanel(page: Page) {
  await bell(page).click();
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).locator(".nphead h2 .sub")).not.toHaveText("Loading...");
}

// ---- Criterion 1: a task that becomes overdue alerts its owner once ----

test("the owner is alerted once, the first morning the task is overdue: email, WhatsApp and the bell", async ({
  page,
}) => {
  const a = await agency();
  await wantsWhatsApp(a.neha);
  const key = await lateTask(a);

  // Thursday itself: due today is not overdue.
  const early = await morning(page, a, "2026-12-10T03:00:00Z");
  expect(early).toMatchObject({ failed: 0 });
  expect(await alertsTo(a.neha)).toEqual([]);

  expect(await morning(page, a, FRI)).toMatchObject({ failed: 0 });
  const [mail, ...rest] = await alertsTo(a.neha);
  expect(rest).toEqual([]);
  expect(mail.subject).toBe(`[#${key}] Overdue: ${TITLE}`);
  expect(mail.body).toContain(`${key} was due on Thu 10 Dec 2026 and is not done yet.`);
  expect(mail.body).toContain("Client: Northstar Clinics");
  expect(mail.body).toContain("Due: Thu 10 Dec 2026 (1 day ago)");
  expect(mail.body).toContain("Status: In progress");
  expect(mail.body).toContain("Owner: You");
  expect(mail.body).toContain(
    "If it is still overdue on Sat 12 Dec, Rahul Verma, the Manager for Northstar Clinics, will be told.",
  );
  expect(mail.body).toContain(`/tasks/${key}`);
  expect(mail.body).toContain("This email has no approval link in it.");
  expect(mail.status).toBe("SENT");

  const [chat] = await chatsTo(a.neha, "overdue_owner");
  expect(chat.params).toMatchObject({
    name: "Neha",
    key,
    title: TITLE,
    client: "Northstar Clinics",
    due: "Thu 10 Dec",
    link: expect.stringContaining(`/tasks/${key}`),
  });
  expect(chat.status).toBe("SENT");

  // Nobody else is told on this morning.
  expect(await alertsTo(a.rahul)).toEqual([]);
  expect(await alertsTo(a.admin)).toEqual([]);

  // The bell: no actor, the text starts with the task.
  await openAs(page, a.neha, "/home");
  await expect(bell(page)).toHaveAccessibleName("Notifications, 1 unread");
  await openPanel(page);
  const row = rowsIn(page).filter({ hasText: key });
  await expect(row).toHaveCount(1);
  await expect(row.locator(".ntext")).toContainText(`${key} ${TITLE} is overdue`);
  await expect(row.locator(".ntext strong")).toHaveCount(0);
  await expect(row.locator(".nmeta")).toContainText("Northstar Clinics · was due Thu 10 Dec · 11 Dec");
  await expect(row.locator(".nico.warn")).toBeVisible();
  await shot(page, "S62", "owner-alert-panel");
});

test("a task due today or later, or finished, is never alerted", async ({ page }) => {
  const a = await agency();
  await addTasks(a.admin, [
    { title: `Today ${randomUUID().slice(0, 12)}`, owner: a.neha, clientId: a.northstar, due: "2026-12-11", status: "In progress" },
    { title: `Later ${randomUUID().slice(0, 12)}`, owner: a.neha, clientId: a.northstar, due: "2026-12-30", status: "In progress" },
    { title: `Done ${randomUUID().slice(0, 12)}`, owner: a.neha, clientId: a.northstar, due: THU, status: "Completed" },
    { title: `Parked ${randomUUID().slice(0, 12)}`, owner: a.neha, clientId: a.northstar, due: THU, status: "Parked" },
  ]);
  // On the Friday only the Thursday tasks are overdue, and they are Done or Parked;
  // the one due on the Friday itself is due today, not overdue.
  await morning(page, a, FRI);
  expect(await alertsTo(a.neha)).toEqual([]);
  expect(await alertsTo(a.rahul)).toEqual([]);
  expect(await rowsFor(a.neha, "OVERDUE_OWNER")).toBe(0);
});

// ---- Criterion 2: still overdue after N days alerts the manager once ----

test("the client's Manager is alerted once, two calendar days after the due date, a Saturday included", async ({
  page,
}) => {
  const a = await agency();
  await wantsWhatsApp(a.rahul);
  const key = await lateTask(a);
  await morning(page, a, FRI);
  expect(await alertsTo(a.rahul)).toEqual([]);

  expect(await morning(page, a, SAT)).toMatchObject({ failed: 0 });
  const [mail, ...rest] = await alertsTo(a.rahul);
  expect(rest).toEqual([]);
  expect(mail.subject).toBe(`[#${key}] Still overdue after 2 days: ${TITLE}`);
  expect(mail.body).toContain(
    "has been overdue for 2 days. Neha Iyer owns it and was alerted on Fri 11 Dec.",
  );
  expect(mail.body).toContain("Owner: Neha Iyer");
  expect(mail.body).toContain("Due: Thu 10 Dec 2026 (2 days overdue)");
  expect(mail.body).toContain("Owner alerted: Fri 11 Dec 2026");
  expect(mail.body).toContain("You get this because you are the Manager assigned to Northstar Clinics.");
  expect(mail.body).toContain("This is the only escalation for this due date");
  expect(mail.status).toBe("SENT");

  const [chat] = await chatsTo(a.rahul, "overdue_manager");
  expect(chat.params).toMatchObject({ name: "Rahul", key, owner: "owned by Neha Iyer", days: "2" });
  expect(chat.status).toBe("SENT");

  // The owner is not alerted again, and the Admin is not told while a Manager exists.
  expect(await alertsTo(a.neha)).toHaveLength(1);
  expect(await alertsTo(a.admin)).toEqual([]);

  // The bell shows the manager's wording with the owner.
  await openAs(page, a.rahul, "/home");
  await expect(bell(page)).toHaveAccessibleName("Notifications, 1 unread");
  await openPanel(page);
  const row = rowsIn(page).filter({ hasText: key });
  await expect(row.locator(".ntext")).toContainText(
    `${key} ${TITLE} is still overdue after 2 days. Owner: Neha Iyer`,
  );
  await expect(row.locator(".nmeta")).toContainText("Northstar Clinics · was due Thu 10 Dec");
  await shot(page, "S62", "manager-alert-panel");

  // The full list words it the same way.
  await page.goto("/notifications");
  await expect(heading(page, "Notifications")).toBeVisible();
  const listed = page.locator("main ul.nlist li.nitem").filter({ hasText: key });
  await expect(listed).toHaveCount(1);
  await expect(listed.locator(".ntext")).toContainText("is still overdue after 2 days. Owner: Neha Iyer");
  await shot(page, "S62", "manager-alert-list");
});

test("when the Manager is not assigned or the task has no client, every Admin is told; an owner who is the Manager is not told twice", async ({
  page,
}) => {
  const a = await agency();
  // Tidal Fitness has no Manager; Rahul owns a task of Northstar, which he manages.
  const [loose, own] = await addTasks(a.admin, [
    { title: `Tidal site ${randomUUID().slice(0, 12)}`, owner: a.neha, clientId: a.tidal, due: THU, status: "In progress" },
    { title: `Rahul's own ${randomUUID().slice(0, 12)}`, owner: a.rahul, clientId: a.northstar, due: THU, status: "In progress" },
  ]);
  await morning(page, a, FRI);
  await morning(page, a, SAT);

  const admin = await alertsTo(a.admin);
  expect(admin.map((mail) => mail.subject.split("]")[0])).toEqual(
    expect.arrayContaining([`[#${loose}`, `[#${own}`]),
  );
  expect(admin).toHaveLength(2);
  expect(admin.find((mail) => mail.subject.includes(loose))!.body).toContain(
    "no Manager is assigned to Tidal Fitness, so every Admin is told instead",
  );
  expect(admin.find((mail) => mail.subject.includes(own))!.body).toContain("so every Admin is told instead");

  // Rahul: only the owner alert for his own task, never the manager one.
  const rahul = await alertsTo(a.rahul);
  expect(rahul).toHaveLength(1);
  expect(rahul[0].subject).toContain(`[#${own}] Overdue:`);
  expect(await rowsFor(a.rahul, "OVERDUE_MANAGER")).toBe(0);
});

test("a task whose owner is deactivated skips the owner alert and tells the Manager that nobody is assigned", async ({
  page,
}) => {
  const a = await agency();
  const key = await lateTask(a);
  await query("UPDATE memberships SET deactivated_at = now() WHERE id = $1", [a.neha.membershipId]);
  await morning(page, a, FRI);
  expect(await alertsTo(a.neha)).toEqual([]);
  expect(await rowsFor(a.neha, "OVERDUE_OWNER")).toBe(0);

  await morning(page, a, SAT);
  const [mail] = await alertsTo(a.rahul);
  expect(mail.subject).toBe(`[#${key}] Still overdue after 2 days: ${TITLE}`);
  expect(mail.body).toContain("Nobody is assigned to it.");
  expect(mail.body).toContain("Owner alerted: Not applicable");
});

// ---- Once only ----

test("a second run, the next minute's tick and later days send nothing more", async ({ page }) => {
  const a = await agency();
  await lateTask(a);
  await morning(page, a, FRI);
  await morning(page, a, SAT);
  expect(await alertsTo(a.neha)).toHaveLength(1);
  expect(await alertsTo(a.rahul)).toHaveLength(1);

  // The same morning again: the day's job is done, nothing is claimed.
  expect(await morning(page, a, SAT)).toMatchObject({ claimed: 0 });
  expect(await morning(page, a, "2026-12-12T03:01:00Z")).toMatchObject({ claimed: 0 });
  // Sunday and later: the day's check runs, finds both sent for this date, sends nothing.
  expect(await morning(page, a, SUN)).toMatchObject({ failed: 0 });
  expect(await morning(page, a, "2026-12-20T03:00:00Z")).toMatchObject({ failed: 0 });

  expect(await alertsTo(a.neha)).toHaveLength(1);
  expect(await alertsTo(a.rahul)).toHaveLength(1);
  expect(await rowsFor(a.neha, "OVERDUE_OWNER")).toBe(1);
  expect(await rowsFor(a.rahul, "OVERDUE_MANAGER")).toBe(1);
});

// ---- Criterion 3: completed or re-dated stops escalation ----

test("completing the task after the owner alert stops the manager alert", async ({ page }) => {
  const a = await agency();
  const key = await lateTask(a);
  await morning(page, a, FRI);
  await setStatus(a, key, "Completed");
  await morning(page, a, SAT);
  expect(await alertsTo(a.neha)).toHaveLength(1);
  expect(await alertsTo(a.rahul)).toEqual([]);
  expect(await rowsFor(a.rahul, "OVERDUE_MANAGER")).toBe(0);
});

test("parking the task stops it too", async ({ page }) => {
  const a = await agency();
  const key = await lateTask(a);
  await morning(page, a, FRI);
  await setStatus(a, key, "Parked");
  await morning(page, a, SAT);
  expect(await alertsTo(a.rahul)).toEqual([]);
});

test("re-dating stops this cycle and starts a new one for the new date, including another past date", async ({
  page,
}) => {
  const a = await agency();
  const key = await lateTask(a);
  await morning(page, a, FRI);

  // Re-dated into the future: the manager is not told on Saturday.
  await redate(a, key, "2026-12-16");
  await morning(page, a, SAT);
  expect(await alertsTo(a.rahul)).toEqual([]);
  // A new cycle: owner when the new date has passed, manager two days after it.
  await morning(page, a, "2026-12-17T03:00:00Z");
  expect(await alertsTo(a.neha)).toHaveLength(2);
  expect(await alertsTo(a.rahul)).toEqual([]);
  await morning(page, a, "2026-12-18T03:00:00Z");
  expect(await alertsTo(a.rahul)).toHaveLength(1);

  // Re-dated to another date that is also past: both are alerted once more.
  await redate(a, key, "2026-12-14");
  await morning(page, a, "2026-12-19T03:00:00Z");
  expect(await alertsTo(a.neha)).toHaveLength(3);
  expect(await alertsTo(a.rahul)).toHaveLength(2);
  await morning(page, a, "2026-12-19T03:01:00Z");
  expect(await alertsTo(a.neha)).toHaveLength(3);
  expect(await alertsTo(a.rahul)).toHaveLength(2);
});

// ---- Who is skipped, and consent ----

test("WhatsApp is sent only with a number and consent; consent withdrawn after queuing ends SKIPPED", async ({
  page,
}) => {
  const a = await agency();
  await wantsWhatsApp(a.neha);
  await lateTask(a);
  // Queue the alert (run the check) without delivering it yet.
  const ws = a.admin.workspaceId;
  await run(page, FRI, `notify.tick:${ws}:`);
  await run(page, FRI, `notify.escalation:${ws}:`);
  expect((await chatsTo(a.neha, "overdue_owner"))[0].status).toBe("PENDING");

  await query("UPDATE users SET whatsapp_opt_out_at = now() WHERE id = $1", [a.neha.userId]);
  await deliver(page, a, FRI);
  expect(await chatsTo(a.neha, "overdue_owner")).toEqual([
    expect.objectContaining({ status: "SKIPPED", last_error: "No consent at delivery" }),
  ]);
  // The email still goes, and Rahul, with no number, has no WhatsApp row at all.
  expect((await alertsTo(a.neha))[0].status).toBe("SENT");
  await morning(page, a, SAT);
  expect(await chatsTo(a.rahul, "overdue_manager")).toEqual([]);
  expect(await alertsTo(a.rahul)).toHaveLength(1);
});

test("a deactivated person is skipped at delivery, and a client user is never told", async ({ page }) => {
  const a = await agency();
  await lateTask(a);
  const ws = a.admin.workspaceId;
  await run(page, FRI, `notify.tick:${ws}:`);
  await run(page, FRI, `notify.escalation:${ws}:`);
  expect((await alertsTo(a.neha))[0].status).toBe("PENDING");
  await query("UPDATE memberships SET deactivated_at = now() WHERE id = $1", [a.neha.membershipId]);
  await deliver(page, a, FRI);
  expect((await alertsTo(a.neha))[0].status).toBe("SKIPPED");

  const clients = await query<{ n: string }>(
    `SELECT count(*)::text AS n FROM notifications n JOIN memberships m ON m.id = n.recipient_id
     WHERE n.workspace_id = $1 AND m.role = 'CLIENT'`,
    [a.admin.workspaceId],
  );
  expect(clients[0].n).toBe("0");
});

test("alerts are for one workspace only: another workspace's late task tells nobody here", async ({ page }) => {
  const a = await agency();
  const other = await agency();
  await lateTask(other);
  await morning(page, a, FRI);
  await morning(page, a, SAT);
  expect(await alertsTo(other.neha)).toEqual([]);
  expect(await alertsTo(other.rahul)).toEqual([]);
  // Its own check, then, tells its own people.
  await morning(page, other, FRI);
  expect(await alertsTo(other.neha)).toHaveLength(1);
  expect(await alertsTo(a.neha)).toEqual([]);
});
