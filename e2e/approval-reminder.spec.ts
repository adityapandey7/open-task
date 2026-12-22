// S46: the one approval reminder and the alert to the account manager, on the
// production build. "Now" comes from the test clock (x-test-now), so nothing
// waits two days; a run is limited to the one request's job (x-test-job-prefix)
// so that parallel tests and --repeat-each never run each other's. The provider
// is the fake one and its records are the outbox tables; a failure is forced
// with the fake provider's reserved address. Mockup states are named in the
// comments; every check runs at both viewports.
// Not drawn here: the no-login page the link opens (S44).
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addClientUser,
  addComment,
  addMember,
  addTasks,
  addVersion,
  dialog,
  openAs,
  shot,
  studio,
  type Member,
} from "./client-work-db";
import { breakServerCalls, holdServerCalls } from "./helpers";
import { weekdayTime } from "../src/lib/approval-reminder";
import { localWeekdayDay } from "../src/lib/dates";

const PHONE = "+919876543210";
const DAY = 86_400_000;
const MINUTE = 60_000;
const route = "/api/jobs/run";

async function agency() {
  const all = await studio();
  const { admin, acme } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const anita = await addClientUser(admin, "Anita Rao", acme);
  const karan = await addClientUser(admin, "Karan Malhotra", acme);
  const meera = await addClientUser(admin, "Meera Pillai", acme);
  return { ...all, neha, anita, karan, meera };
}
type Agency = Awaited<ReturnType<typeof agency>>;

const optIn = (user: Member) =>
  query(
    `UPDATE users SET phone = $2, whatsapp_opt_in_at = now() - interval '1 day',
       whatsapp_opt_out_at = NULL WHERE id = $1`,
    [user.userId, PHONE],
  );

async function homepage(a: Agency) {
  const [key] = await addTasks(a.admin, [
    {
      title: "Homepage redesign round 2",
      description: "INTERNAL-DESCRIPTION-DETAIL",
      owner: a.neha,
      clientId: a.acme,
      status: "In progress",
    },
  ]);
  await addVersion(a.admin, key, {
    version: 1,
    of: "homepage-round2-v1.pdf",
    by: a.neha,
    added: "2026-12-08T10:00:00Z",
  });
  await addComment(a.admin, key, a.neha, "INTERNAL-NOTE-ONLY-US", "INTERNAL", "2026-12-09T08:00:00Z");
  return key;
}

const statusPanel = (page: Page) =>
  page
    .locator("main section.panel")
    .filter({ has: page.getByRole("heading", { name: "Status", exact: true }) });
const approvalPanel = (page: Page) => page.locator("main section#approval");
const reminder = (page: Page) => approvalPanel(page).locator("div.rem");
const reminderRows = (page: Page) => reminder(page).locator("ul.rl li:not(.grp-row)");
const rowFor = (page: Page, text: string | RegExp) =>
  reminderRows(page).filter({ hasText: text });
const historyRows = (page: Page) => page.locator("main ol.history > li");

/** Sends the task to the client through the screen, as the person would. */
async function send(page: Page, as: Member, key: string) {
  await openAs(page, as, `/tasks/${key}`);
  await statusPanel(page).getByRole("button", { name: "Send to client" }).click();
  await dialog(page).getByRole("button", { name: "Send to client", exact: true }).click();
  await expect(approvalPanel(page)).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
}

async function approvalOf(a: Agency, key: string) {
  const [row] = await query<{ id: string; requested_at: Date; run_at: Date }>(
    `SELECT a.id, a.requested_at, j.run_at
     FROM approvals a
     JOIN tasks t ON t.id = a.task_id
     JOIN scheduled_jobs j ON j.dedupe_key = 'approval-reminder:' || a.id
     WHERE t.workspace_id = $1 AND t.number = $2`,
    [a.admin.workspaceId, Number(key.slice(2))],
  );
  return { id: row.id, requestedAt: row.requested_at, due: row.run_at };
}

/** Runs this request's job as of `at`. */
const runJob = (page: Page, approvalId: string, at: Date) =>
  page.request.post(route, {
    headers: {
      authorization: `Bearer ${process.env.E2E_CRON_SECRET}`,
      "x-test-now": at.toISOString(),
      "x-test-job-prefix": `approval-reminder:${approvalId}`,
    },
  });

const emails = (a: Agency, subject: string) =>
  query<{ to: string; subject: string; body: string; status: string; attempts: number }>(
    `SELECT "to", subject, body, status::text AS status, attempts
     FROM outbound_emails WHERE workspace_id = $1 AND subject LIKE $2 ORDER BY "to"`,
    [a.admin.workspaceId, `${subject}%`],
  );
const reminders = (a: Agency) => emails(a, "Reminder:");
const alerts = (a: Agency) => emails(a, "No reply yet:");
const jobOf = (approvalId: string) =>
  query<{ status: string; attempts: number }>(
    "SELECT status::text AS status, attempts FROM scheduled_jobs WHERE dedupe_key = $1",
    [`approval-reminder:${approvalId}`],
  ).then(([row]) => row);

/** Sends, and returns what the reminder tests need. */
async function sentRequest(page: Page, a: Agency, as: Member = a.arjun) {
  const key = await homepage(a);
  await send(page, as, key);
  const approval = await approvalOf(a, key);
  return { key, ...approval };
}

const text = (page: Page) => page.locator("main").innerText();

// Acceptance criterion 1; states 1 (before), 2 (sent), History rows, messages.
test("two days without a decision: the client users are reminded once, the Manager is alerted, and the panel and History say so", async ({
  page,
}) => {
  const a = await agency();
  await optIn(a.anita);
  const { key, id, due, requestedAt } = await sentRequest(page, a);

  // State 1: planned, nothing in History yet, nothing sent.
  await expect(reminder(page).getByRole("heading", { name: "Reminder" })).toBeVisible();
  await expect(reminder(page)).toContainText("One reminder is planned for");
  await expect(reminder(page)).toContainText(
    "It goes to every active client user at Acme Retail. Arjun Mehta, the assigned Manager, is alerted by email at the same time.",
  );
  await expect(reminder(page).locator("ul.rl")).toHaveCount(0);
  await expect(reminder(page).getByRole("button")).toHaveCount(0);
  // S120: who sent it, and when.
  await expect(approvalPanel(page).locator("dl")).toContainText(
    `Arjun Mehta, ${localWeekdayDay(requestedAt)}`,
  );
  await shot(page, "S46", "planned");
  expect(await reminders(a)).toEqual([]);

  // Not due a minute before.
  const early = await runJob(page, id, new Date(due.getTime() - MINUTE));
  expect(await early.json()).toMatchObject({ claimed: 0 });
  expect(await reminders(a)).toEqual([]);

  // Due: it goes, once.
  const run = await runJob(page, id, due);
  expect(run.status()).toBe(200);
  expect(await run.json()).toMatchObject({ claimed: 1, done: 1 });
  const sent = await reminders(a);
  expect(sent.map((m) => m.to).sort()).toEqual(
    [a.anita, a.karan, a.meera].map((p) => p.email).sort(),
  );
  expect(sent.every((m) => m.status === "SENT" && m.attempts === 1)).toBe(true);
  const tokens = new Set<string>();
  for (const mail of sent) {
    const token = mail.body.match(/\/approve\/([0-9a-f]{64})/)?.[1];
    expect(token, mail.to).toBeDefined();
    expect(mail.body).not.toContain("token=");
    tokens.add(token!);
    expect(mail.subject).toBe(
      'Reminder: version 1 of "Homepage redesign round 2" is waiting for your approval',
    );
    expect(mail.body).toContain("homepage-round2-v1.pdf (version 1)");
    expect(mail.body).toContain("This is the only reminder we will send.");
  }
  expect(tokens.size).toBe(3);
  // The fresh links end 14 days after the original request.
  const links = await query<{ expires_at: Date }>(
    `SELECT expires_at FROM approval_link_tokens WHERE approval_id = $1 ORDER BY created_at`,
    [id],
  );
  expect(links).toHaveLength(6);
  expect(links.slice(3).every((l) => l.expires_at.getTime() === requestedAt.getTime() + 14 * DAY)).toBe(true);

  // Only the opted-in person has WhatsApp; the template is the reminder's.
  const chats = await query<{ user_id: string; template: string; status: string; params: Record<string, string> }>(
    `SELECT user_id, template, status::text AS status, params FROM outbound_whatsapp
     WHERE workspace_id = $1 AND template = 'approval_reminder'`,
    [a.admin.workspaceId],
  );
  expect(chats.map((c) => [c.user_id, c.status])).toEqual([[a.anita.userId, "SENT"]]);
  expect(chats[0].params.link).toMatch(/\/approve\/[0-9a-f]{64}$/);

  // The alert: the Manager only, by email, with no link and no token.
  const alerted = await alerts(a);
  expect(alerted.map((m) => m.to)).toEqual([a.arjun.email]);
  expect(alerted[0].body).toContain(`/tasks/${key}`);
  expect(alerted[0].body).toContain("Anita Rao, Karan Malhotra and Meera Pillai");
  expect(alerted[0].body).not.toContain("/approve/");
  expect(alerted[0].body).not.toMatch(/[0-9a-f]{64}/);
  expect(alerted[0].body).not.toContain("9876543210");

  // Nothing internal reached the client, and no staff address.
  const everything = [...sent, ...chats.map((c) => ({ subject: "", body: JSON.stringify(c.params) }))]
    .flatMap((m) => [m.subject, m.body])
    .join("\n");
  for (const secret of [
    "INTERNAL-DESCRIPTION-DETAIL",
    "INTERNAL-NOTE-ONLY-US",
    "Neha",
    "Arjun",
    "9876543210",
    a.neha.email,
    a.arjun.email,
    a.admin.email,
  ]) {
    expect(everything, secret).not.toContain(secret);
  }

  // State 2: the panel lists every delivery with a word, and says it is the last.
  await page.reload();
  await expect(reminderRows(page)).toHaveCount(5);
  const stamp = weekdayTime(due);
  await expect(rowFor(page, "Anita Rao").nth(0)).toContainText(`Email, ${stamp}`);
  await expect(rowFor(page, "Anita Rao").nth(0)).toContainText("Sent");
  await expect(rowFor(page, "Anita Rao").nth(1)).toContainText(`WhatsApp, ${stamp}`);
  await expect(rowFor(page, "Karan Malhotra")).toContainText("Sent");
  await expect(rowFor(page, "Meera Pillai")).toContainText("Sent");
  await expect(rowFor(page, "Arjun Mehta")).toContainText(`Manager, ${stamp}`);
  await expect(reminder(page).getByText("Account manager (email only)")).toBeVisible();
  await expect(reminder(page)).toContainText("No more reminders will be sent.");
  await expect(reminder(page).getByRole("button")).toHaveCount(0);
  // No number, no address, and nothing about who opted in beyond what was sent.
  expect(await text(page)).not.toContain("9876543210");
  expect(await reminder(page).innerText()).not.toContain(a.anita.email);
  expect(await reminder(page).innerText()).not.toContain("@");
  await shot(page, "S46", "sent");

  // History: two automatic rows, newest first, labelled and sourced.
  await page.goto(`/tasks/${key}?tab=history`);
  await expect(historyRows(page).first()).toBeVisible();
  const [alertRow, sentRow] = [historyRows(page).nth(0), historyRows(page).nth(1)];
  await expect(alertRow).toContainText("Automatic");
  await expect(alertRow).toContainText("Account manager alerted: Arjun Mehta, by email");
  await expect(alertRow).toContainText("via automatic reminder");
  await expect(sentRow).toContainText("Automatic");
  await expect(sentRow).toContainText(
    "Reminder sent to Anita Rao, Karan Malhotra and Meera Pillai by email, and to Anita Rao on WhatsApp",
  );
  await expect(sentRow).toContainText("via automatic reminder");
  await expect(historyRows(page).filter({ hasText: "Automatic" })).toHaveCount(2);
  await shot(page, "S46", "history");

  // Exactly one reminder, ever: later runs and a re-queued job change nothing.
  await runJob(page, id, new Date(due.getTime() + DAY));
  await query("UPDATE scheduled_jobs SET status = 'PENDING', attempts = 0 WHERE dedupe_key = $1", [
    `approval-reminder:${id}`,
  ]);
  await runJob(page, id, new Date(due.getTime() + 2 * DAY));
  expect(await reminders(a)).toHaveLength(3);
  expect(await alerts(a)).toHaveLength(1);
});

// Acceptance criterion 2; state "decided before the reminder".
test("a decided approval: the job sends nothing and the panel says no reminder was sent", async ({
  page,
}) => {
  const a = await agency();
  const { key, id, due } = await sentRequest(page, a);
  await query(
    `UPDATE approvals SET status = 'APPROVED', decided_by_id = $2, decided_at = now(),
       decided_via = 'TOKEN' WHERE id = $1`,
    [id, a.anita.membershipId],
  );

  const run = await runJob(page, id, due);
  expect(await run.json()).toMatchObject({ claimed: 1, done: 1 });
  expect(await reminders(a)).toEqual([]);
  expect(await alerts(a)).toEqual([]);
  expect(
    await query("SELECT 1 FROM outbound_whatsapp WHERE workspace_id = $1 AND template = 'approval_reminder'", [
      a.admin.workspaceId,
    ]),
  ).toEqual([]);

  await page.reload();
  await expect(approvalPanel(page)).toContainText("Approved by Anita Rao");
  await expect(reminder(page)).toContainText(
    "No reminder was sent: the request was decided before it was due.",
  );
  await expect(reminder(page)).toContainText("No more reminders will be sent.");
  await expect(reminder(page).locator("ul.rl")).toHaveCount(0);
  // S120: a settled request has a grey edge (#76837e, --color-border-input).
  await expect(approvalPanel(page)).toHaveCSS("border-left-color", "rgb(118, 131, 126)");
  await shot(page, "S46", "decided");

  // No History row is written for the skipped reminder.
  await page.goto(`/tasks/${key}?tab=history`);
  await expect(historyRows(page).first()).toBeVisible();
  await expect(historyRows(page).filter({ hasText: "Automatic" })).toHaveCount(0);
  await shot(page, "S46", "history-decided");
});

// Mockup state: withdrawn before the reminder.
test("a withdrawn request: nothing is sent, nobody is alerted, and the panel says it was withdrawn", async ({
  page,
}) => {
  const a = await agency();
  const { key, id, due } = await sentRequest(page, a);
  await approvalPanel(page).getByRole("button", { name: "Withdraw request" }).click();
  await dialog(page).getByRole("button", { name: "Withdraw request", exact: true }).click();
  await expect(approvalPanel(page)).toContainText("Withdrawn");

  expect(await (await runJob(page, id, due)).json()).toMatchObject({ claimed: 1, done: 1 });
  expect(await reminders(a)).toEqual([]);
  expect(await alerts(a)).toEqual([]);

  await page.reload();
  await expect(approvalPanel(page).getByRole("heading", { name: /^Client approval/ })).toContainText(
    "Withdrawn",
  );
  await expect(approvalPanel(page)).toContainText(/Withdrawn by .+ on \w{3} \d+ \w{3}/);
  await expect(approvalPanel(page).getByRole("button")).toHaveCount(0);
  await expect(reminder(page)).toContainText("No reminder was sent: the request was withdrawn.");
  await expect(reminder(page)).toContainText("No more reminders will be sent.");
  await shot(page, "S46", "withdrawn");
  await page.goto(`/tasks/${key}?tab=history`);
  await expect(historyRows(page).first()).toBeVisible();
  await expect(historyRows(page).filter({ hasText: "Automatic" })).toHaveCount(0);
  await shot(page, "S46", "history-withdrawn");
});

// Mockup state: superseded by a newer version.
test("a request replaced by a newer version: nothing is sent and the panel says so", async ({ page }) => {
  const a = await agency();
  const { key, id, due } = await sentRequest(page, a);
  await query("UPDATE approvals SET status = 'SUPERSEDED', superseded_by_version = 2 WHERE id = $1", [id]);

  expect(await (await runJob(page, id, due)).json()).toMatchObject({ claimed: 1, done: 1 });
  expect(await reminders(a)).toEqual([]);
  expect(await alerts(a)).toEqual([]);

  await openAs(page, a.arjun, `/tasks/${key}`);
  await expect(approvalPanel(page).getByRole("heading", { name: /^Client approval/ })).toContainText(
    "Replaced",
  );
  await expect(approvalPanel(page)).toContainText(/Replaced by version 2 on \w{3} \d+ \w{3}/);
  await expect(reminder(page)).toContainText(
    "No reminder was sent for version 1: it was replaced by version 2.",
  );
  await shot(page, "S46", "replaced");
  await page.goto(`/tasks/${key}?tab=history`);
  await expect(historyRows(page).first()).toBeVisible();
  await expect(historyRows(page).filter({ hasText: "Automatic" })).toHaveCount(0);
  await shot(page, "S46", "history-replaced");
});

// Mockup state: one recipient deactivated.
test("someone deactivated before the reminder is skipped, and the History says so", async ({ page }) => {
  const a = await agency();
  const { key, id, due } = await sentRequest(page, a);
  await query("UPDATE memberships SET deactivated_at = now() WHERE id = $1", [a.meera.membershipId]);

  await runJob(page, id, due);
  expect((await reminders(a)).map((m) => m.to).sort()).toEqual(
    [a.anita, a.karan].map((p) => p.email).sort(),
  );
  expect((await alerts(a)).map((m) => m.to)).toEqual([a.arjun.email]);
  expect((await alerts(a))[0].body).toContain("Anita Rao and Karan Malhotra");
  expect((await alerts(a))[0].body).not.toContain("Meera");

  await page.reload();
  await expect(rowFor(page, "Meera Pillai")).toContainText("Deactivated before the reminder. Nothing sent.");
  await expect(rowFor(page, "Meera Pillai")).toContainText("Skipped");
  await expect(rowFor(page, "Anita Rao")).toContainText("Sent");
  await shot(page, "S46", "deactivated");

  await page.goto(`/tasks/${key}?tab=history`);
  await expect(historyRows(page).first()).toBeVisible();
  await expect(
    historyRows(page).filter({ hasText: "Reminder not sent to Meera Pillai: their access was deactivated" }),
  ).toHaveCount(1);
  await expect(historyRows(page).filter({ hasText: "Reminder sent to Anita Rao and Karan Malhotra by email" })).toHaveCount(1);
  await shot(page, "S46", "history-deactivated");
});

// Mockup state: every recipient deactivated.
test("nobody active left: nothing is sent, nobody is alerted, and the panel says what to do", async ({ page }) => {
  const a = await agency();
  const { key, id, due } = await sentRequest(page, a);
  await query(
    "UPDATE memberships SET deactivated_at = now() WHERE workspace_id = $1 AND role = 'CLIENT'",
    [a.admin.workspaceId],
  );

  expect(await (await runJob(page, id, due)).json()).toMatchObject({ claimed: 1, done: 1 });
  expect(await reminders(a)).toEqual([]);
  expect(await alerts(a)).toEqual([]);

  await page.reload();
  await expect(reminder(page)).toContainText("No reminder was sent.");
  await expect(reminder(page)).toContainText(
    "Everyone at Acme Retail who could decide has been deactivated.",
  );
  await expect(reminder(page)).toContainText("Withdraw this request, or ask an Admin to invite a client user");
  await shot(page, "S46", "nobody-left");
  await page.goto(`/tasks/${key}?tab=history`);
  await expect(
    historyRows(page).filter({ hasText: "Reminder not sent: no active client user is left at Acme Retail" }),
  ).toHaveCount(1);
  await expect(historyRows(page).filter({ hasText: "Account manager alerted" })).toHaveCount(0);
  await shot(page, "S46", "history-nobody-left");
});

// Mockup state: no assigned Manager, so the Admin.
test("with no Manager assigned the Admin is alerted instead, and the History names the Admin", async ({ page }) => {
  const a = await agency();
  await query("DELETE FROM client_managers WHERE workspace_id = $1 AND client_id = $2", [
    a.admin.workspaceId,
    a.acme,
  ]);
  const key = await homepage(a);
  await send(page, a.admin, key);
  const { id, due } = await approvalOf(a, key);
  await expect(reminder(page)).toContainText(
    "No Manager is assigned to Acme Retail, so the Admin is alerted by email instead.",
  );

  await runJob(page, id, due);
  const alerted = await alerts(a);
  expect(alerted.map((m) => m.to)).toEqual([a.admin.email]);
  expect(alerted[0].body).toContain("no Manager is assigned to Acme Retail, so every Admin is told instead");
  expect(alerted[0].body).not.toContain("/approve/");

  await page.reload();
  await expect(rowFor(page, "Priya Sharma")).toContainText("Admin,");
  await expect(rowFor(page, "Priya Sharma")).toContainText("Sent");
  await expect(reminder(page)).toContainText("No Manager is assigned to Acme Retail, so the Admin was alerted instead.");
  await shot(page, "S46", "admin-alert");
  await page.goto(`/tasks/${key}?tab=history`);
  await expect(
    historyRows(page).filter({
      hasText: "Account manager alerted: Priya Sharma (Admin), by email. No Manager is assigned to Acme Retail.",
    }),
  ).toHaveCount(1);
  await shot(page, "S46", "history-admin-alert");
});

// Mockup states: a delivery failed and is retried; gave up. No manual button.
test("a failed delivery is retried by the system and sent once; a Retry button does not exist", async ({
  page,
}) => {
  const a = await agency();
  const key = await homepage(a);
  // Karan's mailbox bounces from now on (the request already went to him).
  await send(page, a.arjun, key);
  const { id, due } = await approvalOf(a, key);
  await query(`UPDATE users SET email = $2 WHERE id = $1`, [
    a.karan.userId,
    `karan-${a.karan.userId.slice(0, 6)}@fail.invalid`,
  ]);

  const first = await runJob(page, id, due);
  expect(await first.json()).toMatchObject({ claimed: 1, retried: 1, done: 0 });
  await page.reload();
  await expect(rowFor(page, "Karan Malhotra")).toContainText("Failed, retrying");
  await expect(rowFor(page, "Karan Malhotra")).toContainText(
    "the email service did not accept it. Attempt 1 of 5, next try about",
  );
  await expect(rowFor(page, "Anita Rao")).toContainText("Sent");
  await expect(reminder(page)).toContainText("The system retries by itself.");
  await expect(reminder(page)).toContainText(
    "A retry does not send a second reminder to people it already reached.",
  );
  await expect(reminder(page).getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /retry/i })).toHaveCount(0);
  expect(await text(page)).not.toContain("Mailbox not accepting mail");
  await shot(page, "S46", "retrying");
  await page.goto(`/tasks/${key}?tab=history`);
  const failure = historyRows(page).filter({
    hasText: "Reminder email to Karan Malhotra could not be sent (attempt 1 of 5). Trying again.",
  });
  await expect(failure).toHaveCount(1);
  await expect(failure).toContainText("Automatic");
  await expect(failure).toHaveClass(/fail/);
  await shot(page, "S46", "history-failed");

  // His mailbox is fixed; the next try sends only his, once.
  await query(`UPDATE outbound_emails SET "to" = $2 WHERE workspace_id = $1 AND "to" LIKE '%@fail.invalid'`, [
    a.admin.workspaceId,
    a.karan.email,
  ]);
  const second = await runJob(page, id, new Date(due.getTime() + 10 * MINUTE));
  expect(await second.json()).toMatchObject({ claimed: 1, done: 1 });
  const sent = await reminders(a);
  expect(sent.map((m) => [m.to, m.status, m.attempts]).sort()).toEqual(
    [
      [a.anita.email, "SENT", 1],
      [a.karan.email, "SENT", 2],
      [a.meera.email, "SENT", 1],
    ].sort(),
  );
  expect(await alerts(a)).toHaveLength(1);
  expect(await jobOf(id)).toMatchObject({ status: "DONE", attempts: 2 });
  await openAs(page, a.arjun, `/tasks/${key}`);
  await expect(rowFor(page, "Karan Malhotra")).toContainText("Sent");
  await expect(reminder(page)).toContainText("No more reminders will be sent.");
});

test("it gives up after five attempts and says so, for the client email and the alert", async ({ page }) => {
  const a = await agency();
  const key = await homepage(a);
  await send(page, a.arjun, key);
  const { id, due } = await approvalOf(a, key);
  for (const person of [a.karan, a.arjun]) {
    await query(`UPDATE users SET email = $2 WHERE id = $1`, [
      person.userId,
      `bounce-${person.userId.slice(0, 8)}@fail.invalid`,
    ]);
  }

  let at = due;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    await runJob(page, id, at);
    at = new Date(at.getTime() + (2 ** attempt + 1) * MINUTE);
  }
  expect(await jobOf(id)).toMatchObject({ status: "FAILED", attempts: 5 });
  // The ones that worked were sent exactly once.
  const good = (await reminders(a)).filter((m) => m.status === "SENT");
  expect(good.map((m) => m.to).sort()).toEqual([a.anita.email, a.meera.email].sort());
  expect(good.every((m) => m.attempts === 1)).toBe(true);

  await openAs(page, a.arjun, `/tasks/${key}`);
  await expect(rowFor(page, "Karan Malhotra")).toContainText("Not delivered");
  await expect(rowFor(page, "Karan Malhotra")).toContainText("could not be delivered after 5 attempts");
  await expect(rowFor(page, "Arjun Mehta")).toContainText("Manager: could not be delivered after 5 attempts");
  await expect(reminder(page)).toContainText("No more attempts.");
  await expect(reminder(page)).toContainText("Contact Karan Malhotra another way, or ask an Admin to check the address.");
  await expect(reminder(page)).toContainText(
    "If the alert failed too, nobody on the team was told by email: check this task yourself.",
  );
  await expect(reminder(page).getByRole("button")).toHaveCount(0);
  await shot(page, "S46", "gave-up");
  await page.goto(`/tasks/${key}?tab=history`);
  await expect(historyRows(page).first()).toBeVisible();
  await expect(
    historyRows(page).filter({ hasText: "Reminder email to Karan Malhotra could not be delivered after 5 attempts" }),
  ).toHaveCount(1);
  await expect(
    historyRows(page).filter({ hasText: "Account manager alert to Arjun Mehta could not be delivered after 5 attempts" }),
  ).toHaveCount(1);
  await shot(page, "S46", "history-gave-up");
});

// Mockup states: loading and failed to load the block.
test("the Reminder block loads on its own: a skeleton while loading, and a failure leaves the panel usable", async ({
  page,
}) => {
  const a = await agency();
  const { key } = await sentRequest(page, a);

  const release = await holdServerCalls(page);
  await page.reload();
  await expect(reminder(page).getByRole("status")).toHaveText("Loading reminder details...");
  await expect(approvalPanel(page).getByRole("button", { name: "Withdraw request" })).toBeVisible();
  await shot(page, "S46", "loading");
  release();
  await expect(reminder(page)).toContainText("One reminder is planned for");
  await page.unroute("**/*");

  const restore = await breakServerCalls(page);
  await page.reload();
  await expect(reminder(page).getByRole("alert")).toContainText("We could not load the reminder details.");
  await expect(reminder(page).getByRole("alert")).toContainText("The request itself is unaffected.");
  await expect(approvalPanel(page).getByRole("button", { name: "Withdraw request" })).toBeEnabled();
  await shot(page, "S46", "load-failed");
  await restore();
  await reminder(page).getByRole("button", { name: "Try again" }).click();
  await expect(reminder(page)).toContainText("One reminder is planned for");
  void key;
});

// Mockup states: long names; not drawn on purpose (portal, other people).
test("long names wrap, and only an Admin or the client's Manager sees the Reminder block", async ({ page }) => {
  const a = await agency();
  const longName = "Anita Rao-Venkataraghavan Iyer-Subramaniam";
  await query("UPDATE users SET name = $2 WHERE id = $1", [a.anita.userId, longName]);
  const { key, id, due } = await sentRequest(page, a);
  await runJob(page, id, due);
  await page.reload();
  await expect(rowFor(page, longName).first()).toContainText("Sent");
  await shot(page, "S46", "long-names");

  // The owner (a Member) sees the request but not the block, nor who was told.
  await openAs(page, a.neha, `/tasks/${key}`);
  await expect(approvalPanel(page)).toContainText("Waiting for Acme Retail since");
  await expect(approvalPanel(page).locator("div.rem")).toHaveCount(0);

  // The client's own portal shows no reminder row or screen.
  await openAs(page, a.karan, "/portal/approvals");
  await expect(page.locator("main")).not.toContainText("Reminder sent");
  await expect(page.locator("main")).not.toContainText("Account manager alerted");
  await expect(page.locator("main")).not.toContainText("Automatic");
});
