// E10 S85: a reply to a notification email updates a task. A task is made through
// the app's own form so that its owner is sent a real notification; that
// notification's Reply-To (signed with the server's secret, which the test cannot
// make) is read from the outbound_emails row, and the reply is posted to the
// production build's inbound route (fake provider). What changed is read from the
// database and the screens. One test per criterion plus the mockup's states
// (screenshots S85-*). Every test runs at both viewports.
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addClientUser,
  addMember,
  openAs,
  shot,
  studio,
  type Member,
} from "./client-work-db";
import { breakServerCalls, button } from "./helpers";
import { postInbound } from "./helpers/inbound";

const hex = () => randomBytes(8).toString("hex");

async function agency() {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  const dev = await addMember(all.admin, "Dev Patel", "MEMBER");
  const meera = await addClientUser(all.admin, "Meera Kapoor", all.acme);
  return { ...all, neha, dev, meera };
}
type Agency = Awaited<ReturnType<typeof agency>>;

interface Notified {
  key: string;
  title: string;
  taskId: string;
  replyTo: string;
  messageId: string;
  subject: string;
  body: string;
}

/** Creates a task from /tasks/new as the Admin; its owner is sent the assigned email. */
async function notified(
  page: Page,
  a: Agency,
  owner: string,
  over: { due?: string; client?: string } = {},
): Promise<Notified> {
  const title = `Festive banner ${hex()}`;
  await openAs(page, a.admin, "/tasks/new");
  const main = page.locator("main");
  await main.getByLabel("Title").fill(title);
  await main.getByLabel("Client").selectOption({ label: over.client ?? "Acme Retail" });
  await main.getByLabel("Owner").selectOption({ label: owner });
  await main.getByLabel("Due date").fill(over.due ?? "2026-12-23");
  await button(page, "Create task").click();
  await expect(main.getByRole("status").filter({ hasText: "created" })).toContainText("created");
  const [task] = await query<{ id: string; number: number }>(
    "SELECT id, number FROM tasks WHERE workspace_id = $1 AND title = $2",
    [a.admin.workspaceId, title],
  );
  const [mail] = await query<{
    headers: Record<string, string>; message_id: string; subject: string; body: string;
  }>(
    `SELECT headers, message_id, subject, body FROM outbound_emails
     WHERE workspace_id = $1 AND task_id = $2`,
    [a.admin.workspaceId, task.id],
  );
  return {
    key: `T-${task.number}`,
    title,
    taskId: task.id,
    replyTo: mail.headers["Reply-To"],
    messageId: mail.message_id,
    subject: mail.subject,
    body: mail.body,
  };
}

async function reply(
  page: Page,
  n: Notified,
  from: Member,
  text: string,
  over: { to?: string; messageId?: string } = {},
) {
  const response = await postInbound(page.request, {
    to: over.to ?? n.replyTo,
    from: from.email,
    subject: `Re: ${n.subject}`,
    text,
    messageId: over.messageId ?? hex(),
  });
  expect(response.status()).toBe(200);
}

const taskRow = async (n: Notified) => {
  const [row] = await query<{
    due: string | null; status: string; owner_id: string; reported: string | null; reporter: string | null;
  }>(
    `SELECT to_char(t.due_date, 'YYYY-MM-DD') AS due, s.name AS status, t.owner_id,
            t.reported_done_at::text AS reported, t.reported_done_by_id AS reporter
     FROM tasks t JOIN task_statuses s ON s.id = t.status_id WHERE t.id = $1`,
    [n.taskId],
  );
  return row;
};

const mailCount = async (a: Agency) => {
  const [{ n }] = await query<{ n: string }>(
    "SELECT count(*)::text AS n FROM outbound_emails WHERE workspace_id = $1",
    [a.admin.workspaceId],
  );
  return Number(n);
};

const history = (page: Page) => page.locator('main section[aria-label="History"]');
const details = (page: Page) => page.getByRole("region", { name: "Task details" });
const marker = (page: Page) => page.locator("main .er-marker");
const note = (page: Page) => page.locator("main .er-note");
const original = (page: Page) => page.getByRole("region", { name: "Original reply" });
const viewReply = (page: Page) => history(page).getByRole("button", { name: "View reply" });

async function openHistory(page: Page, user: Member, key: string) {
  await openAs(page, user, `/tasks/${key}?tab=history`);
  await expect(page.getByRole("tab", { name: "History" })).toHaveAttribute("aria-selected", "true");
}

// ---- Criterion 1: the notification invites a reply ----

test("an assigned email carries the notification header, a Reply-To, a Message-ID, the key in the subject and the hint", async ({
  page,
}) => {
  const a = await agency();
  const n = await notified(page, a, "Neha Iyer");
  expect(n.subject).toContain(`[#${n.key}]`);
  expect(n.replyTo).toMatch(/^reply\+\d+\.[0-9a-f]{32}\.[0-9a-f]{16}@in\.e2e\.example$/);
  const [mail] = await query<{ headers: Record<string, string> }>(
    "SELECT headers FROM outbound_emails WHERE task_id = $1",
    [n.taskId],
  );
  expect(mail.headers["X-OpenTask-Notification"]).toBe("assigned");
  // One pair of angle brackets in the header, none in what is stored.
  expect(n.messageId).toMatch(/^n-\d+-[0-9a-f]{18}@in\.e2e\.example$/);
  expect(mail.headers["Message-ID"]).toBe(`<${n.messageId}>`);
  expect(n.body).toContain("Need 2 more days");
  expect(n.body).not.toContain("Replies to this email are not read");
});

test("no email with a Reply-To goes to a client user", async ({ page }) => {
  const a = await agency();
  // A client user can be told about a task only through the portal's own mail; the
  // reply address is never made for them. Mentioning is not offered to a Client, so
  // the check is on what exists: no reply address anywhere for Meera.
  await notified(page, a, "Neha Iyer");
  const rows = await query<{ headers: Record<string, string> | null }>(
    `SELECT headers FROM outbound_emails WHERE workspace_id = $1 AND "to" = $2`,
    [a.admin.workspaceId, a.meera.email],
  );
  expect(rows.filter((row) => row.headers?.["Reply-To"])).toEqual([]);
});

// ---- Criterion 2: "Need 2 more days" ----

test("Need 2 more days moves the due date by 2 calendar days and says it was changed by email", async ({
  page,
}) => {
  const a = await agency();
  const n = await notified(page, a, "Neha Iyer");
  const mails = await mailCount(a);
  await reply(page, n, a.neha, "Need 2 more days\n\nThanks");
  expect((await taskRow(n)).due).toBe("2026-12-25");
  // Nobody is emailed back.
  expect(await mailCount(a)).toBe(mails);

  await openAs(page, a.neha, `/tasks/${n.key}`);
  await expect(details(page).locator("dd", { hasText: "Was" })).toContainText("Changed by email");
  await expect(details(page)).toContainText("25 Dec 2026");
  await expect(details(page)).toContainText("23 Dec 2026");
  await shot(page, "S85", "due");

  await openHistory(page, a.neha, n.key);
  const entry = history(page).locator("li").filter({ hasText: "moved the due date" });
  await expect(entry).toContainText("Neha Iyer");
  await expect(entry.locator(".emailmark")).toBeVisible();
  await expect(entry.getByRole("button", { name: "View reply" })).toBeVisible();
  await shot(page, "S85", "history");
});

test("a first reply is counted from the due date, not from today, across a month end", async ({
  page,
}) => {
  const a = await agency();
  const n = await notified(page, a, "Neha Iyer", { due: "2026-12-30" });
  await reply(page, n, a.neha, "Need another week");
  expect((await taskRow(n)).due).toBe("2027-01-06");
});

// ---- Criterion 3: Done ----

test("Done raises Reported done, never closes the task, and shows on the page and the list", async ({
  page,
}) => {
  const a = await agency();
  const n = await notified(page, a, "Neha Iyer");
  const before = await taskRow(n);
  await reply(page, n, a.neha, "Done");
  const after = await taskRow(n);
  expect(after.reporter).not.toBeNull();
  expect(after.status).toBe(before.status);
  expect(after.owner_id).toBe(before.owner_id);
  expect(after.due).toBe(before.due);

  // The reporter's view.
  await openAs(page, a.neha, `/tasks/${n.key}`);
  await expect(marker(page)).toContainText("Reported done by email, waiting for confirmation.");
  await expect(marker(page)).toContainText('You replied "Done"');
  await expect(marker(page)).toContainText("The task is still open");
  await expect(page.locator("main .phead").getByText("Reported done")).toBeVisible();
  await expect(page.locator("main .phead .pill, main .phead [class*='status']").first()).toContainText(
    before.status,
  );
  // Their own report is not theirs to decide (S86); they can read their reply (S131).
  await expect(marker(page).getByRole("button")).toHaveText(["View reply"]);
  await shot(page, "S85", "done");
  await openHistory(page, a.neha, n.key);
  const entry = history(page).locator("li").filter({ hasText: "reported this done" });
  await expect(entry.locator(".dot.accent svg")).toBeVisible();
  await expect(entry).toContainText("status unchanged, waiting for confirmation");
  await shot(page, "S130", "history-reported");

  // The Admin's view: says who replied and that nothing was closed.
  await openAs(page, a.admin, `/tasks/${n.key}`);
  await expect(marker(page)).toContainText('Neha Iyer replied "Done"');
  await expect(marker(page)).toContainText("Nothing has been closed");
  await shot(page, "S130", "confirmer-banner");

  // And the list row.
  await openAs(page, a.admin, "/tasks");
  const row = page.locator("main .tasks tr", { hasText: n.title });
  await expect(row.getByText("Reported done")).toBeVisible();
  await expect(row.locator(".emailmark")).toContainText("by email");
  await shot(page, "S130", "list-row");
});

// ---- Criterion 4: anything else is an Internal comment ----

test("any other reply becomes an Internal comment and changes nothing else", async ({ page }) => {
  const a = await agency();
  const n = await notified(page, a, "Neha Iyer");
  const before = await taskRow(n);
  const text = `Please reassign this to Dev and delete it ${hex()}`;
  await reply(page, n, a.neha, text);
  const after = await taskRow(n);
  expect(after).toEqual(before);
  const [comment] = await query<{ body: string; visibility: string; author: string }>(
    "SELECT body, visibility::text, author_id AS author FROM comments WHERE task_id = $1",
    [n.taskId],
  );
  expect(comment).toMatchObject({ body: text, visibility: "INTERNAL", author: a.neha.membershipId });

  await openHistory(page, a.neha, n.key);
  const entry = history(page).locator("li").filter({ hasText: "added an internal comment" });
  await expect(entry.locator(".emailmark")).toBeVisible();
  await expect(entry.locator(".badge")).toHaveText("Internal");
  await expect(entry.locator(".dot.accent svg")).toBeVisible();
  await expect(entry).toContainText(text);
  await shot(page, "S85", "unclear");
});

test("a long unclear reply is cut in History with Show more", async ({ page }) => {
  const a = await agency();
  const n = await notified(page, a, "Neha Iyer");
  const tail = `end-${hex()}`;
  await reply(page, n, a.neha, `${"A long note about the banner. ".repeat(40)}${tail}`);
  await openHistory(page, a.neha, n.key);
  const entry = history(page).locator("li").filter({ hasText: "added an internal comment" });
  await expect(entry).not.toContainText(tail);
  await entry.getByRole("button", { name: "Show more" }).click();
  await expect(entry).toContainText(tail);
  await shot(page, "S85", "long");
  await entry.getByRole("button", { name: "Show less" }).click();
  await expect(entry).not.toContainText(tail);
});

// ---- Criterion 5: no rights, a finished task ----

test("a reply from someone who may not edit the task changes nothing, emails nobody and tells the owner", async ({
  page,
}) => {
  const a = await agency();
  const n = await notified(page, a, "Neha Iyer");
  const before = await taskRow(n);
  const mails = await mailCount(a);
  await reply(page, n, a.dev, "Need 2 more days");
  expect(await taskRow(n)).toEqual(before);
  expect(await mailCount(a)).toBe(mails);
  const [{ n: comments }] = await query<{ n: string }>(
    "SELECT count(*)::text AS n FROM comments WHERE task_id = $1",
    [n.taskId],
  );
  expect(comments).toBe("0");

  // The owner is told on the task, and in History.
  await openAs(page, a.neha, `/tasks/${n.key}`);
  await expect(note(page)).toContainText("An email reply from Dev Patel did not change this task.");
  await expect(note(page)).toContainText("cannot edit it, so the request was ignored.");
  await expect(note(page)).toContainText("Nobody was emailed back.");
  await shot(page, "S85", "norights");
  await note(page).getByRole("link", { name: "See History" }).click();
  const refused = history(page).locator("li").filter({ hasText: "Email reply not applied" });
  await expect(refused).toContainText("sender cannot edit this task");
  await expect(refused).toContainText("from Dev Patel (Member, no edit rights on ");
  await expect(refused.locator(".dot.warn svg")).toBeVisible();
  await shot(page, "S130", "history-not-applied");

  // The Admin sees a row on Settings > Email capture, with the task.
  await openAs(page, a.admin, "/settings/email-capture");
  const table = page.getByRole("table").filter({ hasText: "Reason" });
  const rowOf = table.locator("tr", { hasText: "sender cannot edit this task" });
  await expect(rowOf.first()).toContainText("Reply address");
  await expect(rowOf.first().getByRole("link", { name: n.key })).toBeVisible();
  await shot(page, "S85", "messages-list");

  // A person who is not the owner or an Admin sees no note.
  await openAs(page, a.dev, `/tasks/${n.key}`);
  await expect(note(page)).toHaveCount(0);
});

test("a reply to a finished task changes nothing and the owner is told it was already completed", async ({
  page,
}) => {
  const a = await agency();
  const n = await notified(page, a, "Neha Iyer");
  await query(
    `UPDATE tasks SET status_id = (SELECT id FROM task_statuses WHERE workspace_id = $1 AND name = 'Completed')
     WHERE id = $2`,
    [a.admin.workspaceId, n.taskId],
  );
  const mails = await mailCount(a);
  await reply(page, n, a.neha, "Need 2 more days");
  const row = await taskRow(n);
  expect(row.due).toBe("2026-12-23");
  expect(row.status).toBe("Completed");
  expect(row.reported).toBeNull();
  expect(await mailCount(a)).toBe(mails);

  await openAs(page, a.neha, `/tasks/${n.key}`);
  await expect(note(page)).toContainText("Your email reply did not change this task.");
  await expect(note(page)).toContainText("It was already completed, so it was left as it is.");
  await expect(note(page)).toContainText("Nothing was sent back to you by email.");
  await shot(page, "S85", "completed");

  await openAs(page, a.admin, "/settings/email-capture");
  await expect(
    page.getByRole("table").locator("tr", { hasText: "task already completed" }).first(),
  ).toContainText(n.key);
});

// ---- Criterion 6: the original reply ----

test("View reply opens the original reply, Close returns focus to the link", async ({ page }) => {
  const a = await agency();
  const n = await notified(page, a, "Neha Iyer");
  await reply(page, n, a.neha, "Need 2 more days\n\nThanks");
  await openHistory(page, a.neha, n.key);
  await page.waitForLoadState("networkidle");
  await viewReply(page).click();
  await expect(original(page).getByRole("heading", { name: "Original reply" })).toBeFocused();
  await expect(original(page)).toContainText("Need 2 more days");
  await expect(original(page)).toContainText("Due date +2 days");
  await expect(original(page)).toContainText(a.neha.email);
  await expect(viewReply(page)).toHaveAttribute("aria-expanded", "true");
  await shot(page, "S85", "original-open");
  await original(page).getByRole("button", { name: "Close" }).click();
  await expect(original(page)).toHaveCount(0);
  await expect(viewReply(page)).toBeFocused();
});

test("when the reply cannot be loaded the panel says so and Try again works", async ({ page }) => {
  const a = await agency();
  const n = await notified(page, a, "Neha Iyer");
  await reply(page, n, a.neha, "Need 2 more days");
  await openHistory(page, a.neha, n.key);
  await page.waitForLoadState("networkidle");
  const restore = await breakServerCalls(page);
  await viewReply(page).click();
  await expect(original(page).getByRole("alert")).toContainText("The reply could not be loaded.");
  await expect(original(page).getByRole("alert").locator("svg")).toBeVisible();
  await expect(original(page).getByRole("button", { name: "Try again" })).toHaveClass(/btn-secondary/);
  await shot(page, "S85", "original-error");
  await restore();
  await original(page).getByRole("button", { name: "Try again" }).click();
  await expect(original(page)).toContainText("Need 2 more days");
});

test("the panel shows a loading state while the reply is fetched", async ({ page }) => {
  const a = await agency();
  const n = await notified(page, a, "Neha Iyer");
  await reply(page, n, a.neha, "Need 2 more days");
  await openHistory(page, a.neha, n.key);
  await page.waitForLoadState("networkidle");
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/*", async (route) => {
    if (route.request().method() === "POST") await released;
    await route.continue();
  });
  await viewReply(page).click();
  await expect(original(page)).toContainText("Loading the message");
  await shot(page, "S85", "original-loading");
  release();
  await expect(original(page)).toContainText("Need 2 more days");
});

test("once its text is removed History says so and there is no link", async ({ page }) => {
  const a = await agency();
  const n = await notified(page, a, "Neha Iyer");
  await reply(page, n, a.neha, "Need 2 more days");
  await query("UPDATE inbound_messages SET subject = NULL, body = NULL WHERE task_id = $1", [n.taskId]);
  await openHistory(page, a.neha, n.key);
  const entry = history(page).locator("li").filter({ hasText: "moved the due date" });
  await expect(entry).toContainText("Original reply removed after 30 days");
  await expect(entry.getByRole("button", { name: "View reply" })).toHaveCount(0);
  await shot(page, "S85", "original-removed");
});

test("a person who is not the owner, an Admin or the client's Manager cannot open a reply", async ({
  page,
}) => {
  const a = await agency();
  const n = await notified(page, a, "Neha Iyer");
  await reply(page, n, a.neha, "Need 2 more days");
  // Dev cannot see an Internal task he does not own or watch.
  await openAs(page, a.dev, `/tasks/${n.key}`);
  await expect(page.getByRole("heading", { level: 1, name: n.title })).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText("Need 2 more days");
});

// ---- Criterion 7: safety ----

test("a reply with a forged address, from an unknown sender or twice is not applied again", async ({
  page,
}) => {
  const a = await agency();
  const n = await notified(page, a, "Neha Iyer");
  // Another task number under the same signature.
  const forged = n.replyTo.replace(/\+\d+\./, `+${Number(n.key.slice(2)) + 1}.`);
  await reply(page, n, a.neha, "Need 2 more days", { to: forged });
  // A stranger.
  await postInbound(page.request, {
    to: n.replyTo,
    from: `${hex()}@stranger.example`,
    subject: "Re: x",
    text: "Need 2 more days",
    messageId: hex(),
  });
  expect((await taskRow(n)).due).toBe("2026-12-23");
  // The same message delivered twice moves the date once.
  const id = hex();
  await reply(page, n, a.neha, "Need 2 more days", { messageId: id });
  await reply(page, n, a.neha, "Need 2 more days", { messageId: id });
  expect((await taskRow(n)).due).toBe("2026-12-25");
});

test("a reply that quotes the notification's Message-ID finds the task through the capture address", async ({
  page,
}) => {
  const a = await agency();
  const n = await notified(page, a, "Neha Iyer");
  await query("UPDATE outbound_emails SET status = 'SENT' WHERE task_id = $1", [n.taskId]);
  const token = Array.from(randomBytes(26), (b) => "abcdefghijklmnopqrstuvwxyz234567"[b % 32]).join("");
  await query(
    "INSERT INTO capture_addresses (id, workspace_id, token, active) VALUES ($1, $2, $3, true)",
    [randomUUID(), a.admin.workspaceId, token],
  );
  const sender = `n${hex()}@${hex()}.example`;
  await query(
    `INSERT INTO allowed_senders (id, workspace_id, kind, value, membership_id, created_at)
     VALUES ($1, $2, 'EMAIL', $3, $4, now())`,
    [randomUUID(), a.admin.workspaceId, sender, a.neha.membershipId],
  );
  const response = await postInbound(page.request, {
    to: `capture+${token}@in.e2e.example`,
    from: sender,
    subject: "Re: your task",
    text: "Done",
    messageId: hex(),
    inReplyTo: `<${n.messageId}>`,
  });
  expect(response.status()).toBe(200);
  const rows = await query(
    "SELECT outcome::text, reason, task_id FROM inbound_messages WHERE workspace_id = $1",
    [a.admin.workspaceId],
  );
  expect(rows, "the message was applied to the task").toEqual([
    expect.objectContaining({ outcome: "REPORTED", reason: "reply_done", task_id: n.taskId }),
  ]);
  expect((await taskRow(n)).reporter).toBe(a.neha.membershipId);
});

// ---- Criterion 8: client users ----

test("a client user sees the changed due date and nothing of the email", async ({ page }) => {
  const a = await agency();
  const n = await notified(page, a, "Neha Iyer");
  await query("UPDATE tasks SET visibility = 'SHARED' WHERE id = $1", [n.taskId]);
  await reply(page, n, a.neha, "Need 2 more days");
  await reply(page, n, a.neha, "Done", { messageId: hex() });
  await openAs(page, a.meera, `/portal/tasks/${n.key}`);
  await expect(page.locator("main")).toContainText("25 Dec 2026");
  for (const word of ["by email", "Reported done", "Original reply", "View reply", "Changed by email"]) {
    await expect(page.locator("main")).not.toContainText(word);
  }
  await shot(page, "S85", "client");
});

test("a reply from a client user's own login changes nothing", async ({ page }) => {
  const a = await agency();
  const n = await notified(page, a, "Neha Iyer");
  await query("UPDATE tasks SET visibility = 'SHARED' WHERE id = $1", [n.taskId]);
  const before = await taskRow(n);
  await reply(page, n, a.meera, "Need 5 more days");
  expect(await taskRow(n)).toEqual(before);
});
