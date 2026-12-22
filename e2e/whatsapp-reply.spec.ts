// E10 S88: a WhatsApp reply updates a task, on the production build. A reminder
// is made and delivered through the job route (fake provider), its provider id is
// read from outbound_whatsapp, and the reply is posted to POST /api/inbound/whatsapp
// with the bearer secret. What changed is read from the database and the screens
// (screenshots S88-*). Every test runs at both viewports.
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type APIResponse, type Page } from "@playwright/test";
import { query } from "./auth-db";
import { addClientUser, addMember, addTasks, openAs, shot, studio, type Member } from "./client-work-db";
import { postInboundWhatsApp } from "./helpers/inbound";

const hex = () => randomBytes(8).toString("hex");
const MORNING = "2026-12-22T03:00:00Z";
const TODAY = "2026-12-22";

/** A random Indian mobile number: one per person, so tests never share one. */
const mobile = () => `+9190${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

async function agency() {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  const dev = await addMember(all.admin, "Dev Nair", "MEMBER");
  const meera = await addClientUser(all.admin, "Meera Kapoor", all.acme);
  return { ...all, neha, dev, meera };
}
type Agency = Awaited<ReturnType<typeof agency>>;
type Phoned = Member & { phone: string };

const run = (page: Page, now: string, prefix: string): Promise<APIResponse> =>
  page.request.post("/api/jobs/run", {
    headers: {
      authorization: `Bearer ${process.env.E2E_CRON_SECRET}`,
      "x-test-now": now,
      "x-test-job-prefix": prefix,
    },
  });

/** Opts in (and has reviewed the replies text), ticks the reminder. */
async function registered(a: Agency, who: Member, reviewed = true): Promise<Phoned> {
  const phone = mobile();
  await query(
    `UPDATE users SET phone = $2, whatsapp_opt_in_at = now() - interval '1 day',
       whatsapp_opt_out_at = NULL, whatsapp_replies_reviewed_at = ${reviewed ? "now()" : "NULL"}
     WHERE id = $1`,
    [who.userId, phone],
  );
  await query(
    `INSERT INTO notification_preferences (id, workspace_id, membership_id, event, channel, enabled)
     VALUES ($1, $2, $3, 'DUE_REMINDER', 'WHATSAPP', true)`,
    [randomUUID(), a.admin.workspaceId, who.membershipId],
  );
  return { ...who, phone };
}

interface Reminded {
  key: string;
  title: string;
  taskId: string;
  messageId: string;
}

/** A task due today, owned by `owner`, reminded by WhatsApp; the reply can quote it. */
async function reminded(page: Page, a: Agency, owner: Member, due = TODAY): Promise<Reminded> {
  const title = `Send revised quote ${hex()}`;
  const [key] = await addTasks(a.admin, [
    { title, owner, clientId: a.northstar, due, status: "In progress" },
  ]);
  const ws = a.admin.workspaceId;
  await run(page, MORNING, `notify.tick:${ws}:`);
  await run(page, MORNING, `notify.reminder:${ws}:`);
  await run(page, new Date(Date.parse(MORNING) + 60_000).toISOString(), `reminder:${owner.membershipId}:`);
  const [row] = await query<{ task_id: string; provider_message_id: string }>(
    `SELECT w.task_id, w.provider_message_id FROM outbound_whatsapp w
     JOIN tasks t ON t.id = w.task_id
     WHERE w.workspace_id = $1 AND w.user_id = $2 AND t.number = $3 AND w.status = 'SENT'`,
    [ws, owner.userId, Number(key.slice(2))],
  );
  return { key, title, taskId: row.task_id, messageId: row.provider_message_id };
}

const say = async (
  page: Page,
  from: string,
  text: string,
  over: { quoted?: string; messageId?: string } = {},
) => {
  const response = await postInboundWhatsApp(page.request, {
    from,
    text,
    messageId: over.messageId ?? `wamid.in-${hex()}`,
    ...(over.quoted ? { quotedMessageId: over.quoted } : {}),
  });
  expect(response.status()).toBe(200);
  expect(await response.text()).toBe("");
};

const taskRow = async (r: Reminded) => {
  const [row] = await query<{
    due: string | null; status: string; owner_id: string; reported: string | null; via: string | null;
  }>(
    `SELECT to_char(t.due_date, 'YYYY-MM-DD') AS due, s.name AS status, t.owner_id,
            t.reported_done_at::text AS reported, t.reported_done_via::text AS via
     FROM tasks t JOIN task_statuses s ON s.id = t.status_id WHERE t.id = $1`,
    [r.taskId],
  );
  return row;
};

/** Every WhatsApp message sent that is not a reminder (the ask for the task ID). */
const asksTo = (who: Member) =>
  query<{ params: Record<string, string> }>(
    `SELECT params FROM outbound_whatsapp
     WHERE workspace_id = $1 AND user_id = $2 AND template = 'task_id_request'`,
    [who.workspaceId, who.userId],
  );
const storedMessages = (a: Agency) =>
  query<{ channel: string; outcome: string; reason: string | null; body: string | null; task_id: string | null }>(
    `SELECT channel::text AS channel, outcome::text AS outcome, reason, body, task_id
     FROM inbound_messages WHERE workspace_id = $1 AND channel = 'WHATSAPP' ORDER BY created_at`,
    [a.admin.workspaceId],
  );

const history = (page: Page) => page.locator('main section[aria-label="History"]');
const marker = (page: Page) => page.locator("main .er-marker");
const original = (page: Page) => page.getByRole("region", { name: "Original message" });

// ---- Done ----

test("a reply 'Done' to the reminder raises Reported done by WhatsApp, never closes the task, and sends nothing back", async ({
  page,
}) => {
  const a = await agency();
  const neha = await registered(a, a.neha);
  const r = await reminded(page, a, neha);
  const before = await taskRow(r);
  const sentBefore = await query<{ n: string }>(
    "SELECT count(*)::text AS n FROM outbound_whatsapp WHERE workspace_id = $1",
    [a.admin.workspaceId],
  );

  await say(page, neha.phone, "Done", { quoted: r.messageId });
  const after = await taskRow(r);
  expect(after.via).toBe("WHATSAPP");
  expect(after.reported).not.toBeNull();
  expect(after).toMatchObject({ status: before.status, owner_id: before.owner_id, due: before.due });
  // No confirmation, no ask.
  const sentAfter = await query<{ n: string }>(
    "SELECT count(*)::text AS n FROM outbound_whatsapp WHERE workspace_id = $1",
    [a.admin.workspaceId],
  );
  expect(sentAfter[0].n).toBe(sentBefore[0].n);

  // The reporter's page and the banner say WhatsApp.
  await openAs(page, a.neha, `/tasks/${r.key}`);
  await expect(marker(page)).toContainText("Reported done by WhatsApp, waiting for confirmation.");
  await expect(marker(page)).toContainText("The task is still open");
  await shot(page, "S88", "banner");
  // View message is in the banner itself (S132).
  await marker(page).getByRole("button", { name: "View message" }).click();
  await expect(original(page).getByLabel("Message text")).toHaveText("Done");
  await expect(original(page)).toContainText(`In reply to reminder for ${r.key}`);

  // History has the WhatsApp mark and the message, by name, with no number.
  await openAs(page, a.neha, `/tasks/${r.key}?tab=history`);
  const entry = history(page).locator("li").filter({ hasText: "reported this done" });
  await expect(entry.locator(".emailmark")).toContainText("WhatsApp");
  await entry.getByRole("button", { name: "View message" }).click();
  await expect(original(page)).toContainText("Neha Iyer (WhatsApp, number not shown)");
  await expect(original(page).getByLabel("Message text")).toHaveText("Done");
  await expect(original(page)).not.toContainText(neha.phone.slice(3));
  await shot(page, "S88", "history-message");

  // The Admin's page: the same banner with the two decisions.
  await openAs(page, a.admin, `/tasks/${r.key}`);
  await expect(marker(page)).toContainText('Neha Iyer replied "Done"');
  await expect(marker(page).getByRole("button", { name: "Confirm and complete" })).toBeVisible();
  await expect(marker(page).getByRole("button", { name: "View message" })).toBeVisible();
  await shot(page, "S132", "confirmer");

  // And the list row.
  await openAs(page, a.admin, "/tasks");
  const row = page.locator("main .tasks tr", { hasText: r.title });
  await expect(row.getByText("Reported done")).toBeVisible();
  await expect(row.locator(".emailmark")).toContainText("by WhatsApp");
});

test("a task ID in the text names the task when nothing is quoted: 'T-322 Done'", async ({ page }) => {
  const a = await agency();
  const neha = await registered(a, a.neha);
  const [key] = await addTasks(a.admin, [
    { title: `By ID ${hex()}`, owner: neha, due: TODAY, status: "In progress" },
  ]);
  await say(page, neha.phone, `${key} Done`);
  const [row] = await query<{ via: string | null }>(
    "SELECT reported_done_via::text AS via FROM tasks WHERE workspace_id = $1 AND number = $2",
    [a.admin.workspaceId, Number(key.slice(2))],
  );
  expect(row.via).toBe("WHATSAPP");
});

// ---- Need N more days ----

test("'Need 2 more days' moves the due date at once, as the owner, and History says WhatsApp", async ({
  page,
}) => {
  const a = await agency();
  const neha = await registered(a, a.neha);
  const r = await reminded(page, a, neha);
  await say(page, neha.phone, "Need 2 more days", { quoted: r.messageId });
  expect((await taskRow(r)).due).toBe("2026-12-24");
  expect(await asksTo(neha)).toEqual([]);

  await openAs(page, a.neha, `/tasks/${r.key}`);
  await expect(page.getByRole("region", { name: "Task details" })).toContainText("Changed by WhatsApp");
  await openAs(page, a.neha, `/tasks/${r.key}?tab=history`);
  const entry = history(page).locator("li").filter({ hasText: "moved the due date" });
  await expect(entry).toContainText("Neha Iyer");
  // With the weekday, and its icon (S132).
  await expect(entry).toContainText("Tue 22 Dec 2026 to Thu 24 Dec 2026");
  await expect(entry.locator(".dot.accent svg")).toBeVisible();
  await expect(entry.locator(".emailmark")).toContainText("WhatsApp");
  await shot(page, "S88", "history-extend");
});

test("a client sees the new date, and nothing of the message, the comment or the report", async ({ page }) => {
  const a = await agency();
  const neha = await registered(a, a.neha);
  const title = `Send revised quote ${hex()}`;
  const [key] = await addTasks(a.admin, [
    { title, owner: neha, clientId: a.acme, due: TODAY, status: "In progress", visibility: "SHARED" },
  ]);
  const words = `Printer called back ${hex()}`;
  await say(page, neha.phone, `${key} Need 2 more days`);
  await say(page, neha.phone, `${key} ${words}`);
  await say(page, neha.phone, `${key} Done`);
  await openAs(page, a.meera, `/portal/tasks/${key}`);
  const main = page.locator("main#content");
  await expect(main).toContainText(title);
  await expect(main).toContainText("24 Dec 2026");
  await shot(page, "S132", "client");
  // Not on the page, and not in what it was sent.
  const sent = await (await page.request.get(`/portal/tasks/${key}`)).text();
  for (const word of ["WhatsApp", "Reported done", "View message", words, neha.phone.slice(3)]) {
    await expect(main).not.toContainText(word);
    expect(sent).not.toContain(word);
  }
});

// ---- Anything else ----

test("anything else on a known task becomes an Internal comment and changes nothing else", async ({
  page,
}) => {
  const a = await agency();
  const neha = await registered(a, a.neha);
  const r = await reminded(page, a, neha);
  const before = await taskRow(r);
  const text = `Please reassign this to Dev and delete it ${hex()}`;
  await say(page, neha.phone, text, { quoted: r.messageId });
  expect(await taskRow(r)).toEqual(before);
  const [comment] = await query<{ body: string; visibility: string; author: string }>(
    "SELECT body, visibility::text, author_id AS author FROM comments WHERE task_id = $1",
    [r.taskId],
  );
  expect(comment).toMatchObject({ body: text, visibility: "INTERNAL", author: a.neha.membershipId });
  const [{ n }] = await query<{ n: string }>("SELECT count(*)::text AS n FROM tasks WHERE id = $1", [r.taskId]);
  expect(n).toBe("1");

  await openAs(page, a.neha, `/tasks/${r.key}?tab=history`);
  const entry = history(page).locator("li").filter({ hasText: "added an internal comment" });
  await expect(entry.locator(".emailmark")).toContainText("WhatsApp");
  await expect(entry.locator(".badge")).toHaveText("Internal");
  await shot(page, "S88", "history-comment");
});

// ---- Silent cases ----

test("a number that is not registered is not read: no task change, nothing stored, no reply", async ({ page }) => {
  const a = await agency();
  const neha = await registered(a, a.neha);
  const r = await reminded(page, a, neha);
  const before = await taskRow(r);
  await say(page, mobile(), `${r.key} Done`);
  expect(await taskRow(r)).toEqual(before);
  expect(await storedMessages(a)).toEqual([]);
  expect(await asksTo(neha)).toEqual([]);
});

test("staff who have not reviewed the new text, and client users, are treated as unknown", async ({ page }) => {
  const a = await agency();
  const dev = await registered(a, a.dev, false);
  const meera = await registered(a, a.meera);
  const [key] = await addTasks(a.admin, [
    { title: `Unreviewed ${hex()}`, owner: dev, due: TODAY, status: "In progress" },
  ]);
  const number = Number(key.slice(2));
  await say(page, dev.phone, `${key} Done`);
  await say(page, meera.phone, `${key} Done`);
  const [task] = await query<{ reported: string | null }>(
    "SELECT reported_done_at::text AS reported FROM tasks WHERE workspace_id = $1 AND number = $2",
    [a.admin.workspaceId, number],
  );
  expect(task.reported).toBeNull();
  expect((await storedMessages(a)).map((m) => [m.outcome, m.reason, m.body])).toEqual([
    ["REJECTED_SENDER", "wa_not_registered", null],
    ["REJECTED_SENDER", "wa_not_registered", null],
  ]);
  expect(await asksTo(dev)).toEqual([]);
  expect(await asksTo(meera)).toEqual([]);

  // The S80 list shows both, by channel and a hash, never the number; the
  // unreviewed number is flagged in the allowed numbers.
  await openAs(page, a.admin, "/settings/email-capture");
  const rows = page
    .locator("main .ec section", { has: page.getByRole("heading", { name: "Messages not turned into work" }) })
    .locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("WhatsApp");
  await expect(rows.first()).toContainText("Number not registered");
  await expect(rows.first()).toContainText("Business number");
  await expect(page.locator("main")).not.toContainText(dev.phone.slice(3));
  const phone = page.locator("main .ec-tbl tbody tr").filter({ hasText: "Person: Dev Nair" });
  await expect(phone).toContainText("Not reviewed");
  await expect(phone).toContainText("Replies not read yet");
  await expect(phone.getByRole("button", { name: /^Remove/ })).toHaveCount(0);
  await shot(page, "S88", "s80-rows");
});

test("a registered number with no identifiable task gets one 'send the task ID' reply an hour, with the same words", async ({
  page,
}) => {
  const a = await agency();
  const neha = await registered(a, a.neha);
  await say(page, neha.phone, "Done");
  await say(page, neha.phone, "T-99999 Done");
  const asks = await asksTo(neha);
  expect(asks).toHaveLength(1);
  expect(asks[0].params).toEqual({});
  expect((await storedMessages(a)).map((m) => [m.reason, m.body, m.task_id])).toEqual([
    ["wa_id_requested", null, null],
    ["wa_id_no_reply", null, null],
  ]);

  // The Admin's page: the ask is a row in the list, the number is in the allowed
  // senders as its owner's, and it cannot be removed here (S132).
  await openAs(page, a.admin, "/settings/email-capture");
  const rows = page
    .locator("main .ec section", { has: page.getByRole("heading", { name: "Messages not turned into work" }) })
    .locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.first().locator(".emailmark")).toHaveText("WhatsApp");
  const mine = page.locator("main .ec-tbl tbody tr").filter({ hasText: "Person: Neha Iyer" });
  await expect(mine).toContainText("Phone");
  await expect(mine).not.toContainText("Not reviewed");
  await expect(mine.getByRole("button", { name: /^Remove/ })).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText(neha.phone.slice(3));
  await shot(page, "S132", "ask-and-number");
});

test("a number kept while WhatsApp is off: the profile says so and the Admin's list does not have it", async ({ page }) => {
  const a = await agency();
  await query("UPDATE users SET phone = $2 WHERE id = $1", [a.neha.userId, mobile()]);
  await openAs(page, a.neha, "/profile");
  const form = page.locator("main form#phone-whatsapp");
  await expect(form).toContainText("WhatsApp is off. We have your number but will not send WhatsApp messages to it");
  await expect(form.locator(".pfstatus.on")).toHaveCount(0);
  await shot(page, "S132", "number-off");
  await openAs(page, a.admin, "/settings/email-capture");
  await expect(page.getByRole("heading", { name: "Allowed senders" })).toBeVisible();
  await expect(
    page.locator("main .ec-tbl tbody tr").filter({ hasText: "Person: Neha Iyer" }),
  ).toHaveCount(0);
});

test("someone who may not edit the task changes nothing and gets no reply; the owner sees a History note", async ({
  page,
}) => {
  const a = await agency();
  const neha = await registered(a, a.neha);
  const dev = await registered(a, a.dev);
  const r = await reminded(page, a, neha);
  // Dev follows the task but may not edit it.
  await query(
    `INSERT INTO task_watchers (id, workspace_id, task_id, membership_id) VALUES ($1, $2, $3, $4)`,
    [randomUUID(), a.admin.workspaceId, r.taskId, dev.membershipId],
  );
  const before = await taskRow(r);
  await say(page, dev.phone, `${r.key} Need 2 more days`);
  expect(await taskRow(r)).toEqual(before);
  expect(await asksTo(dev)).toEqual([]);

  await openAs(page, a.neha, `/tasks/${r.key}?tab=history`);
  await expect(history(page)).toContainText("WhatsApp message not applied: sender cannot edit this task");

  // A finished task: the note says what was asked for (S132).
  await query(
    `UPDATE tasks SET status_id = (SELECT id FROM task_statuses WHERE workspace_id = $1 AND name = 'Completed')
     WHERE id = $2`,
    [a.admin.workspaceId, r.taskId],
  );
  await say(page, neha.phone, "Need 2 more days", { quoted: r.messageId });
  await openAs(page, a.admin, `/tasks/${r.key}?tab=history`);
  const notes = history(page).locator("li.viamail.warn");
  await expect(notes).toHaveCount(2);
  await expect(notes.nth(0)).toContainText("WhatsApp message not applied: task already completed");
  await expect(notes.nth(0)).toContainText('"Need 2 more days" ignored · no change made, no reply sent');
  await expect(notes.nth(1)).toContainText("from Dev Nair (Member, no edit rights on ");
  await expect(notes.locator(".dot.warn svg")).toHaveCount(2);
  await shot(page, "S132", "silent");
});

test("the same message delivered twice is applied once", async ({ page }) => {
  const a = await agency();
  const neha = await registered(a, a.neha);
  const r = await reminded(page, a, neha);
  const id = `wamid.in-${hex()}`;
  await say(page, neha.phone, "Need 2 more days", { quoted: r.messageId, messageId: id });
  await say(page, neha.phone, "Need 2 more days", { quoted: r.messageId, messageId: id });
  expect((await taskRow(r)).due).toBe("2026-12-24");
});

// ---- The route ----

test("the route needs the bearer secret and refuses a body of the wrong shape or size", async ({ page }) => {
  const body = { from: mobile(), text: "Done" };
  expect((await postInboundWhatsApp(page.request, body, null)).status()).toBe(401);
  expect((await postInboundWhatsApp(page.request, body, "wrong-secret")).status()).toBe(401);
  expect((await postInboundWhatsApp(page.request, { text: "Done" })).status()).toBe(400);
  expect((await postInboundWhatsApp(page.request, { from: body.from, text: "x".repeat(6 * 1024 * 1024) })).status()).toBe(400);
});

// ---- Consent text and the review banner ----

test("the consent text says replies are read, and Save on the profile is the review", async ({ page }) => {
  const a = await agency();
  const phone = mobile();
  // Opted in under the old text: no review time yet.
  await query(
    `UPDATE users SET phone = $2, whatsapp_opt_in_at = now() - interval '3 days',
       whatsapp_replies_reviewed_at = NULL WHERE id = $1`,
    [a.neha.userId, phone],
  );
  await openAs(page, a.neha, "/profile");
  const form = page.locator("main form#phone-whatsapp");
  await expect(form).toContainText("Replies from this number are read.");
  await expect(form).toContainText("Messages from other numbers are ignored and not stored.");
  await expect(form).not.toContainText("Replies are not read");
  await expect(form).not.toContainText("no chat");
  await expect(form.getByRole("status").filter({ hasText: "Replies are now read" })).toBeVisible();
  await expect(form.getByRole("status").locator("svg")).toBeVisible();
  await expect(form.locator(".pfstatus.on")).toContainText("WhatsApp is on");
  await shot(page, "S88", "consent-review");

  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form.getByRole("status").filter({ hasText: "your replies can update your tasks" })).toBeVisible();
  const [{ reviewed }] = await query<{ reviewed: string | null }>(
    "SELECT whatsapp_replies_reviewed_at::text AS reviewed FROM users WHERE id = $1",
    [a.neha.userId],
  );
  expect(reviewed).not.toBeNull();
  await shot(page, "S88", "consent-saved");
});
