// S42: the approval request by email and WhatsApp, and the staff "what was
// sent" list. Mockup states are named in the comments; every check runs at both
// viewports. The provider is the fake one; its records are the outbox tables.
// A failure is forced with the fake provider's reserved address and number.
// Not drawn here: the no-login page the link opens (S44) and the reminder (S46).
import { expect, test, type Locator, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addApproval,
  addClientUser,
  addComment,
  addMember,
  addTasks,
  addVersion,
  dialog,
  openAs,
  shot,
  signIn,
  studio,
  type Member,
} from "./client-work-db";
import { breakServerCalls, captureCall, holdServerCalls, isNarrow } from "./helpers";

const PHONE = "+919876543210";
const FAILING_NUMBER = "+10000000000";

async function agency() {
  const all = await studio();
  const { admin, acme } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const anita = await addClientUser(admin, "Anita Rao", acme);
  const karan = await addClientUser(admin, "Karan Malhotra", acme);
  const priya = await addClientUser(admin, "Priya Nair", acme);
  return { ...all, neha, anita, karan, priya };
}
type Agency = Awaited<ReturnType<typeof agency>>;

const optIn = (user: Member, phone = PHONE) =>
  query(
    `UPDATE users SET phone = $2, whatsapp_opt_in_at = now() - interval '1 day',
       whatsapp_opt_out_at = NULL WHERE id = $1`,
    [user.userId, phone],
  );

/** T-12 of the mockups, with an internal comment that must never be sent. */
async function homepage(a: Agency) {
  const [key] = await addTasks(a.admin, [
    {
      title: "Homepage design, round 2",
      description: "INTERNAL-DESCRIPTION-DETAIL",
      owner: a.neha,
      clientId: a.acme,
      status: "In progress",
    },
  ]);
  const id = await addVersion(a.admin, key, {
    version: 1,
    of: "homepage-round2-v1.pdf",
    by: a.neha,
    added: "2026-12-08T10:00:00Z",
  });
  await addComment(a.admin, key, a.neha, "INTERNAL-NOTE-ONLY-US", "INTERNAL", "2026-12-09T08:00:00Z");
  return { key, id };
}

const statusPanel = (page: Page) =>
  page
    .locator("main section.panel")
    .filter({ has: page.getByRole("heading", { name: "Status", exact: true }) });
const notice = (page: Page) =>
  statusPanel(page).locator(":scope > div.alert.alert-info[role='status']");
const warning = (page: Page) =>
  statusPanel(page).locator(":scope > div.alert.alert-warning[role='alert']");
const sendButton = (page: Page) =>
  statusPanel(page).getByRole("button", { name: /^(Send to client|Sending…)$/ });
const inDialog = (page: Page, name: string) =>
  dialog(page).getByRole("button", { name, exact: true });
const sentLog = (page: Page) => statusPanel(page).locator("section.req-sent");
const rowOf = (page: Page, name: string) =>
  sentLog(page).locator("li.req-msg").filter({ hasText: name });
const channel = (row: Locator, name: "Email" | "WhatsApp") =>
  row.locator(".req-ch").filter({ hasText: name });
const retryBox = (row: Locator, name: "email" | "WhatsApp", person: string) =>
  row.getByRole("button", { name: `Retry ${name} to ${person}` });

const outbox = (admin: Member) => ({
  emails: () =>
    query<{ id: string; to: string; subject: string; body: string; status: string; attempts: number }>(
      `SELECT id, "to", subject, body, status::text AS status, attempts
       FROM outbound_emails WHERE workspace_id = $1 ORDER BY "to"`,
      [admin.workspaceId],
    ),
  whatsapp: () =>
    query<{ id: string; user_id: string; template: string; params: Record<string, string>; status: string; attempts: number }>(
      `SELECT id, user_id, template, params, status::text AS status, attempts
       FROM outbound_whatsapp WHERE workspace_id = $1 ORDER BY user_id`,
      [admin.workspaceId],
    ),
});

async function openSend(page: Page) {
  await sendButton(page).click();
  await expect(dialog(page)).toBeVisible();
}

// Acceptance criterion 1 and 2; dialog states 1, 5; list state 1.
test("sending emails each client user a personal link, WhatsApp only if opted in, and shows what was sent", async ({
  page,
}) => {
  const a = await agency();
  await optIn(a.anita);
  await optIn(a.priya, "+919812345678");
  const { key } = await homepage(a);
  await openAs(page, a.arjun, `/tasks/${key}`);

  // State 1 (and 5 on a phone): who is messaged on which channel.
  await openSend(page);
  await expect(dialog(page)).toContainText("Email: 3 people.");
  await expect(dialog(page)).toContainText("Each gets a personal link to review and decide.");
  await expect(dialog(page)).toContainText("WhatsApp: 2 of them, because they turned it on in their profile.");
  const people = dialog(page).locator("ul.req-who li");
  await expect(people).toHaveCount(3);
  await expect(people.filter({ hasText: "Anita Rao" })).toContainText("WhatsApp");
  await expect(people.filter({ hasText: "Priya Nair" })).toContainText("WhatsApp");
  await expect(people.filter({ hasText: "Karan Malhotra" })).toContainText("Email only");
  await expect(people.filter({ hasText: "Karan Malhotra" })).not.toContainText("WhatsApp");
  await expect(dialog(page)).toContainText(
    "Links work for 14 days, or until someone decides or you withdraw the request. If nobody decides, one reminder goes out after 2 days.",
  );
  await expect(inDialog(page, "Cancel")).toBeFocused();
  // No phone number on the screen, not even part of one.
  await expect(dialog(page)).not.toContainText("9876543210");
  await expect(dialog(page)).not.toContainText("+91");
  await shot(page, "S42", "dialog");

  await inDialog(page, "Send to client").click();
  await expect(notice(page)).toHaveText(
    "Sent to Acme Retail. 3 emails and 2 WhatsApp messages sent.",
  );

  // List state 1: everything went out; Karan has no WhatsApp and says why.
  await expect(sentLog(page).getByRole("heading", { name: /^Request sent/ })).toBeVisible();
  await expect(sentLog(page).locator("li.req-msg")).toHaveCount(3);
  await expect(channel(rowOf(page, "Anita Rao"), "Email")).toContainText("Sent");
  await expect(channel(rowOf(page, "Anita Rao"), "WhatsApp")).toContainText("Sent");
  await expect(channel(rowOf(page, "Karan Malhotra"), "Email")).toContainText("Sent");
  await expect(channel(rowOf(page, "Karan Malhotra"), "WhatsApp")).toContainText("Not sent");
  await expect(channel(rowOf(page, "Karan Malhotra"), "WhatsApp")).toContainText(
    "Has not turned on WhatsApp.",
  );
  await expect(channel(rowOf(page, "Priya Nair"), "WhatsApp")).toContainText("Sent");
  // S120: a person is one row of three columns on desktop, one column on a phone.
  const row = rowOf(page, "Karan Malhotra");
  const [name, email, whatsapp] = await Promise.all(
    [row.locator(".nm"), channel(row, "Email"), channel(row, "WhatsApp")].map(
      async (cell) => (await cell.boundingBox())!,
    ),
  );
  if (isNarrow(page)) {
    expect(email.y).toBeGreaterThanOrEqual(name.y + name.height);
    expect(whatsapp.y).toBeGreaterThanOrEqual(email.y + email.height);
  } else {
    expect(email.y).toBe(name.y);
    expect(whatsapp.y).toBe(name.y);
    expect(email.x).toBeGreaterThanOrEqual(name.x + name.width);
    expect(whatsapp.x).toBeGreaterThanOrEqual(email.x + email.width);
  }
  await expect(sentLog(page).getByRole("button")).toHaveCount(0);
  await expect(sentLog(page)).toContainText("Links expire");
  await expect(page.locator("main")).not.toContainText("9876543210");
  await expect(page.locator("main")).not.toContainText("9812345678");
  await shot(page, "S42", "sent");

  // The fake provider's records: the outbox.
  const base = test.info().project.use.baseURL!;
  const emails = await outbox(a.admin).emails();
  expect(emails.map((m) => m.to).sort()).toEqual(
    [a.anita.email, a.karan.email, a.priya.email].sort(),
  );
  expect(emails.every((m) => m.status === "SENT" && m.attempts === 1)).toBe(true);
  const tokens = new Set<string>();
  for (const mail of emails) {
    const token = mail.body.match(/\/approve\/([0-9a-f]{64})/)?.[1];
    expect(token, mail.to).toBeDefined();
    expect(mail.body).toContain(`${base}/approve/${token}`);
    expect(mail.body).not.toContain("token=");
    tokens.add(token!);
    expect(mail.subject).toBe("Brightlane Studio needs your approval: Homepage design, round 2");
  }
  expect(tokens.size).toBe(3);
  const links = await query<{ membership_id: string }>(
    `SELECT membership_id FROM approval_link_tokens WHERE workspace_id = $1`,
    [a.admin.workspaceId],
  );
  expect(links.map((l) => l.membership_id).sort()).toEqual(
    [a.anita, a.karan, a.priya].map((p) => p.membershipId).sort(),
  );
  const chats = await outbox(a.admin).whatsapp();
  expect(chats.map((c) => c.user_id).sort()).toEqual([a.anita.userId, a.priya.userId].sort());
  expect(chats.every((c) => c.status === "SENT" && c.template === "approval_request")).toBe(true);

  // Criterion 2: nothing internal, nothing of anyone else, no number.
  const everything = [
    ...emails.flatMap((m) => [m.subject, m.body]),
    ...chats.map((c) => JSON.stringify(c.params)),
  ].join("\n");
  for (const secret of [
    "INTERNAL-DESCRIPTION-DETAIL",
    "INTERNAL-NOTE-ONLY-US",
    "homepage-round2-v1.pdf",
    "Neha",
    "Arjun",
    "Northstar",
    "Tidal",
    "GreenLeaf",
    "In progress",
    "9876543210",
    "9812345678",
    a.neha.email,
    a.arjun.email,
    a.admin.email,
  ]) {
    expect(everything, secret).not.toContain(secret);
  }
  const toKaran = emails.find((m) => m.to === a.karan.email)!;
  expect(toKaran.body).toContain("Hi Karan,");
  expect(toKaran.body).not.toContain("Anita");
  expect(toKaran.body).not.toContain(a.anita.email);

  // The reminder is queued, once, 48 hours on.
  const jobs = await query<{ kind: string; dedupe_key: string; hours: number }>(
    `SELECT kind, dedupe_key, extract(epoch FROM (run_at - now())) / 3600 AS hours
     FROM scheduled_jobs WHERE workspace_id = $1 AND kind = 'approval.reminder'`,
    [a.admin.workspaceId],
  );
  expect(jobs).toHaveLength(1);
  expect(jobs[0].kind).toBe("approval.reminder");
  expect(Number(jobs[0].hours)).toBeGreaterThan(47.5);
  expect(Number(jobs[0].hours)).toBeLessThanOrEqual(48);

  // A reload shows the same list.
  await page.reload();
  await expect(sentLog(page).locator("li.req-msg")).toHaveCount(3);
  await expect(channel(rowOf(page, "Karan Malhotra"), "WhatsApp")).toContainText("Not sent");
});

// Dialog state 2.
test("the dialog says plainly when nobody has turned on WhatsApp", async ({ page }) => {
  const a = await agency();
  const { key } = await homepage(a);
  await openAs(page, a.admin, `/tasks/${key}`);
  await openSend(page);
  await expect(dialog(page)).toContainText("Email: 3 people.");
  await expect(dialog(page)).toContainText(
    "Nobody at Acme Retail has turned on WhatsApp, so no WhatsApp messages are sent.",
  );
  await expect(dialog(page).locator("li", { hasText: "WhatsApp" })).toHaveCount(0);
  await expect(dialog(page).locator("ul.req-who li", { hasText: "Email only" })).toHaveCount(3);
  await shot(page, "S42", "dialog-no-whatsapp");
  await inDialog(page, "Send to client").click();
  await expect(notice(page)).toHaveText("Sent to Acme Retail. 3 emails sent.");
  await expect(channel(rowOf(page, "Priya Nair"), "WhatsApp")).toContainText("Not sent");
  await expect(await outbox(a.admin).whatsapp()).toHaveLength(0);
});

// Dialog state 3 and 4: sending, and a save that failed messages nobody.
test("while sending the buttons are held; if the save fails nobody was messaged", async ({ page }) => {
  const a = await agency();
  await optIn(a.anita);
  const { key } = await homepage(a);
  await openAs(page, a.arjun, `/tasks/${key}`);
  await openSend(page);

  const restore = await breakServerCalls(page);
  await inDialog(page, "Send to client").click();
  await expect(dialog(page).getByRole("alert")).toContainText("Could not send.");
  await expect(dialog(page).getByRole("alert")).toContainText(
    "Nothing was shared and nobody was messaged.",
  );
  await expect(dialog(page)).toBeVisible();
  await shot(page, "S42", "send-failed");
  expect(await outbox(a.admin).emails()).toEqual([]);
  expect(await outbox(a.admin).whatsapp()).toEqual([]);
  await restore();

  const release = await holdServerCalls(page);
  await inDialog(page, "Try again").click();
  await expect(dialog(page).getByRole("button", { name: "Sending…" })).toBeDisabled();
  await expect(inDialog(page, "Cancel")).toBeDisabled();
  await expect(dialog(page)).toContainText("Email: 3 people.");
  await expect(dialog(page)).toContainText("WhatsApp: 1 of them");
  await expect(dialog(page).getByRole("status")).toHaveText("Sending the request. Please wait.");
  await shot(page, "S42", "sending");
  release();
  await expect(notice(page)).toHaveText(
    "Sent to Acme Retail. 3 emails and 1 WhatsApp message sent.",
  );
  expect(await outbox(a.admin).emails()).toHaveLength(3);
});

// List states 2, 3, 4, 5 (and 10 on a phone).
test("failed messages show their reason and a Retry that sends once, and can fail again", async ({
  page,
}) => {
  const a = await agency();
  await optIn(a.anita);
  await optIn(a.priya, FAILING_NUMBER);
  await query("UPDATE users SET email = $2 WHERE id = $1", [
    a.karan.userId,
    `karan-${a.karan.userId.slice(0, 6)}@fail.invalid`,
  ]);
  const { key } = await homepage(a);
  await openAs(page, a.arjun, `/tasks/${key}`);
  await openSend(page);
  await inDialog(page, "Send to client").click();

  // State 2: a warning, and a Retry on each failed message.
  await expect(warning(page)).toContainText("2 messages did not go out.");
  await expect(warning(page)).toContainText(
    "Retry them below. Acme Retail can still see the request in their portal.",
  );
  const karan = rowOf(page, "Karan Malhotra");
  const priya = rowOf(page, "Priya Nair");
  await expect(channel(karan, "Email")).toContainText("Failed");
  await expect(channel(karan, "Email")).toContainText("The email could not be delivered.");
  await expect(channel(karan, "WhatsApp")).toContainText("Has not turned on WhatsApp.");
  await expect(channel(priya, "WhatsApp")).toContainText("Failed");
  await expect(channel(priya, "WhatsApp")).toContainText("The WhatsApp service did not accept it.");
  await expect(channel(priya, "Email")).toContainText("Sent");
  await expect(retryBox(karan, "email", "Karan Malhotra")).toBeVisible();
  await expect(retryBox(priya, "WhatsApp", "Priya Nair")).toBeVisible();
  await expect(sentLog(page).getByRole("button")).toHaveCount(2);
  // The provider's own words and the number stay out of the page.
  await expect(page.locator("main")).not.toContainText("Number rejected");
  await expect(page.locator("main")).not.toContainText("Mailbox not accepting mail");
  await expect(page.locator("main")).not.toContainText("10000000000");
  await shot(page, "S42", "some-failed");

  // State 5: it fails again; the row stays Failed with an inline error.
  await retryBox(priya, "WhatsApp", "Priya Nair").click();
  await expect(channel(priya, "WhatsApp").getByRole("alert")).toHaveText(
    "Still could not send. Try again in a few minutes.",
  );
  await expect(retryBox(priya, "WhatsApp", "Priya Nair")).toBeEnabled();
  await expect(channel(priya, "WhatsApp")).toContainText("Failed");
  await shot(page, "S42", "retry-failed");

  // State 3: only the pressed button is held; the other stays usable.
  await query("UPDATE users SET phone = $2 WHERE id = $1", [a.priya.userId, "+919812345678"]);
  const release = await holdServerCalls(page);
  await retryBox(priya, "WhatsApp", "Priya Nair").click();
  const holding = channel(priya, "WhatsApp").getByRole("button", { name: "Retrying..." });
  await expect(holding).toBeDisabled();
  await expect(channel(priya, "WhatsApp")).toContainText("Retrying...");
  await expect(retryBox(karan, "email", "Karan Malhotra")).toBeEnabled();
  await shot(page, "S42", "retrying");
  release();

  // State 4: it worked; the row flips to Sent and loses its button.
  await expect(sentLog(page).getByRole("status").filter({ hasText: "Sent." })).toContainText(
    "The WhatsApp message to Priya Nair went out.",
  );
  await expect(channel(priya, "WhatsApp")).toContainText("Sent");
  await expect(retryBox(priya, "WhatsApp", "Priya Nair")).toHaveCount(0);
  await expect(sentLog(page).getByRole("heading", { name: /Retried/ })).toBeVisible();
  await shot(page, "S42", "retry-worked");

  // Karan's mailbox is fixed; a double click still sends once.
  await query(`UPDATE outbound_emails SET "to" = $2 WHERE workspace_id = $1 AND "to" LIKE '%@fail.invalid'`, [
    a.admin.workspaceId,
    a.karan.email,
  ]);
  await retryBox(karan, "email", "Karan Malhotra").dblclick();
  await expect(channel(karan, "Email")).toContainText("Sent");
  await expect(retryBox(karan, "email", "Karan Malhotra")).toHaveCount(0);

  const emails = await outbox(a.admin).emails();
  expect(emails.map((m) => [m.status, m.attempts])).toEqual([
    ["SENT", 1],
    ["SENT", 2],
    ["SENT", 1],
  ]);
  const chats = await outbox(a.admin).whatsapp();
  expect(chats.map((c) => [c.status, c.attempts]).sort()).toEqual([
    ["SENT", 1],
    ["SENT", 3],
  ]);
});

// List states 6, 7, 8, 9.
test("the list reads Sending while queued, offers Retry once stuck, and says so when it is loading, failed or empty", async ({
  page,
}) => {
  const a = await agency();
  const { key } = await homepage(a);
  await openAs(page, a.arjun, `/tasks/${key}`);
  await openSend(page);
  await inDialog(page, "Send to client").click();
  await expect(notice(page)).toContainText("Sent to Acme Retail.");

  // State 6: the provider has not answered yet.
  await query(
    `UPDATE outbound_emails SET status = 'PENDING' WHERE workspace_id = $1 AND "to" = $2`,
    [a.admin.workspaceId, a.anita.email],
  );
  await page.reload();
  const anita = rowOf(page, "Anita Rao");
  await expect(channel(anita, "Email")).toContainText("Sending");
  await expect(retryBox(anita, "email", "Anita Rao")).toHaveCount(0);
  await shot(page, "S42", "queued");

  // Left queued for minutes, Retry is offered, and it goes out once.
  await query(`UPDATE approval_messages SET created_at = now() - interval '10 minutes' WHERE workspace_id = $1`, [
    a.admin.workspaceId,
  ]);
  await page.reload();
  await expect(retryBox(rowOf(page, "Anita Rao"), "email", "Anita Rao")).toBeVisible();
  await retryBox(rowOf(page, "Anita Rao"), "email", "Anita Rao").click();
  await expect(channel(rowOf(page, "Anita Rao"), "Email")).toContainText("Sent");

  // State 7: the list is still loading; the panel above is already usable.
  const release = await holdServerCalls(page);
  await page.reload();
  await expect(sentLog(page).getByRole("status")).toHaveText("Loading what was sent...");
  await expect(sentLog(page)).toHaveAttribute("aria-labelledby", /.+/);
  await expect(statusPanel(page).getByRole("button", { name: /Status: Waiting for client/ })).toBeVisible();
  await shot(page, "S42", "loading");
  release();
  await expect(sentLog(page).locator("li.req-msg")).toHaveCount(3);

  // State 8: it cannot be loaded; the request itself is unaffected.
  const restore = await breakServerCalls(page);
  await page.reload();
  await expect(sentLog(page).getByRole("alert")).toContainText("Could not load what was sent.");
  await expect(sentLog(page).getByRole("alert")).toContainText("The request itself is unaffected.");
  await shot(page, "S42", "list-failed");
  await restore();
  await sentLog(page).getByRole("button", { name: "Try again" }).click();
  await expect(sentLog(page).locator("li.req-msg")).toHaveCount(3);
});

test("a request with no messages recorded says so, without implying a failure", async ({ page }) => {
  const a = await agency();
  const { key, id } = await homepage(a);
  await query("UPDATE deliverables SET shared_at = now() WHERE id = $1", [id]);
  await addApproval(a.admin, key, id, {
    status: "PENDING",
    requestedBy: a.arjun,
    requested: "2026-12-08T10:00:00Z",
  });
  await openAs(page, a.arjun, `/tasks/${key}`);
  await expect(sentLog(page).getByRole("heading", { name: /^Request sent/ })).toContainText("8 Dec 2026");
  await expect(sentLog(page)).toContainText("No messages were sent for this request.");
  await expect(sentLog(page)).toContainText(
    "It was sent before email and WhatsApp were switched on. Acme Retail can see it in their portal.",
  );
  await expect(sentLog(page).getByRole("button")).toHaveCount(0);
  await expect(sentLog(page).getByRole("alert")).toHaveCount(0);
  await shot(page, "S42", "empty");
});

// Who may see the list and retry.
test("only an Admin or the client's Manager sees what was sent or can retry; a forged retry is denied", async ({
  page,
}) => {
  const a = await agency();
  await query("UPDATE users SET email = $2 WHERE id = $1", [
    a.karan.userId,
    `karan-${a.karan.userId.slice(0, 6)}@fail.invalid`,
  ]);
  const { key } = await homepage(a);
  await openAs(page, a.arjun, `/tasks/${key}`);
  await openSend(page);
  await inDialog(page, "Send to client").click();
  const retry = retryBox(rowOf(page, "Karan Malhotra"), "email", "Karan Malhotra");
  await expect(retry).toBeVisible();

  // An Admin sees it too.
  await openAs(page, a.admin, `/tasks/${key}`);
  await expect(retryBox(rowOf(page, "Karan Malhotra"), "email", "Karan Malhotra")).toBeVisible();

  // The owner (a Member) sees the request but not what was sent.
  await openAs(page, a.neha, `/tasks/${key}`);
  await expect(page.locator("main section#approval")).toContainText("Waiting for Acme Retail since");
  await expect(sentLog(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Retry / })).toHaveCount(0);

  // A forged retry from another person, and from another workspace's Admin.
  await openAs(page, a.arjun, `/tasks/${key}`);
  const [message] = await query<{ id: string }>(
    `SELECT id FROM approval_messages WHERE workspace_id = $1 AND channel = 'EMAIL' AND membership_id = $2`,
    [a.admin.workspaceId, a.karan.membershipId],
  );
  const forge = await captureCall(
    page,
    retryBox(rowOf(page, "Karan Malhotra"), "email", "Karan Malhotra"),
    message.id,
  );
  const other = await studio();
  for (const person of [a.neha, other.admin]) {
    await signIn(page, person);
    const reply = await forge(page.request, [person.membershipId, key, message.id]);
    expect(await reply.text(), person.name).toContain('"status":"denied"');
  }
  const emails = await outbox(a.admin).emails();
  expect(emails.every((m) => m.attempts === 1)).toBe(true);
});
