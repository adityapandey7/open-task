// S60: instant email and WhatsApp alerts, on the production build. Assigned,
// mentioned and an approval decision are performed through the app's own
// forms; the messages are the rows of the fake providers' outboxes
// (outbound_emails, outbound_whatsapp), read through the e2e database helper.
// A delivery job is queued with each change and is run through POST
// /api/jobs/run, limited to this workspace's delivery jobs (x-test-job-prefix)
// so that parallel tests and --repeat-each never run each other's. The mockup's
// message states are named in the comments; the sheet's "no screen" states are
// asserted on the outbox. Every test runs at both viewports.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addApproval,
  addClientUser,
  addMember,
  addTasks,
  addVersion,
  openAs,
  shot,
  studio,
  type Member,
} from "./client-work-db";
import { button } from "./helpers";

const route = "/api/jobs/run";
const PHONE = "+919876543210";
const MINUTE = 60_000;

async function agency() {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  const dev = await addMember(all.admin, "Dev Patel", "MEMBER");
  const meera = await addClientUser(all.admin, "Meera Kapoor", all.acme);
  return { ...all, neha, dev, meera };
}
type Agency = Awaited<ReturnType<typeof agency>>;

type EventName = "ASSIGNED" | "MENTIONED" | "APPROVAL_DECIDED";

/** The person opted in to WhatsApp and ticked it for these events. */
async function wantsWhatsApp(
  a: Agency,
  who: Member,
  events: EventName[] = ["ASSIGNED", "MENTIONED", "APPROVAL_DECIDED"],
) {
  await query(
    `UPDATE users SET phone = $2, whatsapp_opt_in_at = now() - interval '1 day',
       whatsapp_opt_out_at = NULL WHERE id = $1`,
    [who.userId, PHONE],
  );
  for (const event of events) {
    await query(
      `INSERT INTO notification_preferences (id, workspace_id, membership_id, event, channel, enabled)
       VALUES ($1, $2, $3, $4::"NotificationPreferenceEvent", 'WHATSAPP', true)`,
      [randomUUID(), a.admin.workspaceId, who.membershipId, event],
    );
  }
}

/** The person turned a channel off for an event. */
const turnedOff = (a: Agency, who: Member, event: EventName, channel: "EMAIL" | "IN_APP") =>
  query(
    `INSERT INTO notification_preferences (id, workspace_id, membership_id, event, channel, enabled)
     VALUES ($1, $2, $3, $4::"NotificationPreferenceEvent", $5::"NotificationChannel", false)`,
    [randomUUID(), a.admin.workspaceId, who.membershipId, event, channel],
  );

interface Mail {
  subject: string;
  body: string;
  status: string;
  attempts: number;
}
interface Chat {
  template: string;
  params: Record<string, string>;
  status: string;
  last_error: string | null;
}

const emailsTo = (a: Agency, who: Member) =>
  query<Mail>(
    `SELECT subject, body, status::text AS status, attempts FROM outbound_emails
     WHERE workspace_id = $1 AND "to" = $2 ORDER BY created_at, subject`,
    [a.admin.workspaceId, who.email],
  );
const chatsTo = (a: Agency, who: Member) =>
  query<Chat>(
    `SELECT template, params, status::text AS status, last_error FROM outbound_whatsapp
     WHERE workspace_id = $1 AND user_id = $2 ORDER BY created_at, template`,
    [a.admin.workspaceId, who.userId],
  );
const outboxCount = async (a: Agency) => {
  const [{ emails, chats, jobs }] = await query<{ emails: string; chats: string; jobs: string }>(
    `SELECT (SELECT count(*) FROM outbound_emails WHERE workspace_id = $1)::text AS emails,
            (SELECT count(*) FROM outbound_whatsapp WHERE workspace_id = $1)::text AS chats,
            (SELECT count(*) FROM scheduled_jobs
              WHERE workspace_id = $1 AND kind = 'notify.deliver')::text AS jobs`,
    [a.admin.workspaceId],
  );
  return { emails: Number(emails), chats: Number(chats), jobs: Number(jobs) };
};

/** Delivers what this workspace queued, as the every-minute scheduler would. */
const deliver = (page: Page, a: Agency) =>
  page.request.post(route, {
    headers: {
      authorization: `Bearer ${process.env.E2E_CRON_SECRET}`,
      "x-test-now": new Date(Date.now() + MINUTE).toISOString(),
      "x-test-job-prefix": `notify.deliver:${a.admin.workspaceId}:`,
    },
  });

/** A task seeded straight into the database: it tells nobody. */
async function seedTask(
  a: Agency,
  title: string,
  owner: Member,
  clientId: string = a.acme,
  visibility: "INTERNAL" | "SHARED" = "INTERNAL",
) {
  const [key] = await addTasks(a.admin, [
    { title, owner, clientId, status: "In progress", visibility, due: "2026-12-20" },
  ]);
  return key;
}

/** From /tasks/new: fills the form and creates, as the signed-in person. */
async function createTaskFor(page: Page, a: Agency, title: string, owner: string) {
  await page.goto("/tasks/new");
  const main = page.locator("main");
  await main.getByLabel("Title").fill(title);
  await main.getByLabel("Client").selectOption({ label: "Acme Retail" });
  await main.getByLabel("Owner").selectOption({ label: owner });
  await button(page, "Create task").click();
  await expect(main.getByRole("status").filter({ hasText: "created" })).toContainText("created");
  const [{ number }] = await query<{ number: number }>(
    "SELECT number FROM tasks WHERE workspace_id = $1 AND title = $2",
    [a.admin.workspaceId, title],
  );
  return `T-${number}`;
}

async function mention(page: Page, key: string, text: string) {
  await page.goto(`/tasks/${key}`);
  await page.waitForLoadState("networkidle");
  const box = page.getByLabel("Add a comment");
  await box.pressSequentially(`${text} @ne`);
  await expect(
    page.getByRole("listbox", { name: "People to mention" }).getByRole("option"),
  ).toHaveText(["Neha Iyer (owner)"]);
  await box.press("Enter");
  await expect(box).toHaveValue(`${text} @Neha Iyer `);
  await button(page, "Post comment").click();
  await expect(
    page.locator('main section[aria-label="Comments"]').getByText("Comment posted."),
  ).toBeVisible();
}

async function approveAsClient(page: Page, a: Agency, key: string) {
  const version = await addVersion(a.admin, key, {
    version: 1,
    of: "https://example.com/posters",
    by: a.neha,
    added: "2026-12-09T09:00:00Z",
    shared: "2026-12-09T09:58:00Z",
  });
  await addApproval(a.admin, key, version, {
    status: "PENDING",
    requestedBy: a.neha,
    requested: "2026-12-09T09:58:00Z",
  });
  await openAs(page, a.meera, `/portal/tasks/${key}`);
  await button(page, "Approve").click();
  await page.getByRole("dialog").getByRole("button", { name: "Approve" }).click();
  await expect(page.locator("main .decide .alert-info")).toContainText("Approved. Thank you.");
}

// ---- Criterion 1: assigned, mentioned, an approval decision ----
// States 1 (assigned), 2 (mentioned), 3 (approved), plus the "Normal" row of state 6.

test("assigned, mentioned and an approval decision send an email and, for someone who opted in and ticked it, a WhatsApp message", async ({
  page,
}) => {
  const a = await agency();
  await wantsWhatsApp(a, a.neha);

  // The three events, each from the app's own screen.
  await openAs(page, a.admin, "/tasks/new");
  const assigned = `Review the festive banner ${randomUUID().slice(0, 12)}`;
  const assignedKey = await createTaskFor(page, a, assigned, "Neha Iyer");
  const proof = await seedTask(a, "Clinic brochure print proof", a.neha, a.northstar);
  const comment = `Please check the bleed ${randomUUID().slice(0, 12)}`;
  await mention(page, proof, comment);
  const posters = await seedTask(a, "Approve menu posters for the Pune launch", a.neha, a.acme, "SHARED");
  await approveAsClient(page, a, posters);

  // Queued with each change and not yet sent: three emails, three WhatsApp.
  const queued = await emailsTo(a, a.neha);
  expect(queued.map((m) => m.status)).toEqual(["PENDING", "PENDING", "PENDING"]);
  expect((await chatsTo(a, a.neha)).map((m) => m.status)).toEqual(["PENDING", "PENDING", "PENDING"]);
  expect(await outboxCount(a)).toEqual({ emails: 3, chats: 3, jobs: 3 });

  const run = await deliver(page, a);
  expect(run.status()).toBe(200);
  expect(await run.json()).toMatchObject({ claimed: 3, done: 3, failed: 0 });

  const mails = await emailsTo(a, a.neha);
  expect(mails.every((m) => m.status === "SENT" && m.attempts === 1)).toBe(true);
  const bySubject = (needle: string) => mails.find((m) => m.subject.includes(needle))!;

  // State 1: the subject carries the task's own key first, then who and the title.
  const one = bySubject("assigned you");
  expect(one.subject).toBe(`[#${assignedKey}] Priya Sharma assigned you: ${assigned}`);
  expect(one.body).toContain(`Task: ${assignedKey} ${assigned}`);
  expect(one.body).toContain("Client: Acme Retail");
  expect(one.body).toContain("Assigned by: Priya Sharma");
  expect(one.body).toContain(`/tasks/${assignedKey}`);
  expect(one.body).toContain("You must sign in to open the task. This email has no approval link in it.");
  expect(one.body).toContain("/profile#notifications");
  expect(one.body).not.toMatch(/\/approve\//);

  // State 2: the email quotes the comment; WhatsApp carries none of it.
  const two = bySubject("mentioned you");
  expect(two.subject).toBe(`[#${proof}] Priya Sharma mentioned you: Clinic brochure print proof`);
  expect(two.body).toContain(comment);

  // State 3: the client's name and company, the outcome and the file.
  const three = bySubject("approved");
  expect(three.subject).toBe(
    `[#${posters}] Meera Kapoor (Acme Retail) approved: Approve menu posters for the Pune launch`,
  );
  expect(three.body).toContain("Decision: Approved");
  expect(three.body).toContain("File: example.com (version 1)");

  const chats = await chatsTo(a, a.neha);
  expect(chats.every((m) => m.status === "SENT")).toBe(true);
  expect(chats.map((m) => m.template).sort()).toEqual(
    ["approval_decided", "task_assigned", "task_mentioned"].sort(),
  );
  const chat = (template: string) => chats.find((m) => m.template === template)!.params;
  expect(chat("task_assigned")).toMatchObject({
    name: "Neha",
    actor: "Priya Sharma",
    key: assignedKey,
    title: assigned,
    client: "Acme Retail",
    link: expect.stringContaining(`/tasks/${assignedKey}`),
  });
  expect(chat("task_mentioned")).toMatchObject({ key: proof, client: "Northstar Clinics" });
  expect(JSON.stringify(chat("task_mentioned"))).not.toContain(comment);
  expect(chat("approval_decided")).toMatchObject({
    decider: "Meera Kapoor",
    company: "Acme Retail",
    outcome: "approved",
    key: posters,
  });

  // Nobody else got anything: not the sender, not the client user, not a bystander.
  expect(await emailsTo(a, a.admin)).toEqual([]);
  expect(await emailsTo(a, a.meera)).toEqual([]);
  expect(await emailsTo(a, a.dev)).toEqual([]);
  expect(await outboxCount(a)).toEqual({ emails: 3, chats: 3, jobs: 3 });

  // Running the same job again sends nothing more.
  expect(await (await deliver(page, a)).json()).toMatchObject({ claimed: 0 });
  expect(await outboxCount(a)).toEqual({ emails: 3, chats: 3, jobs: 3 });

  // In the app (S58, unchanged): the bell has all three too.
  await openAs(page, a.neha, "/notifications");
  await expect(page.locator("main ul.nlist li.nitem")).toHaveCount(3);
  await shot(page, "S60", "assigned-mentioned-approved-in-app");
});

// ---- Criterion 1, "per preferences and opt-in": states 6 and 8 ----

test("each person's own choice and consent decide what goes: email off, WhatsApp ticked without opting in, WhatsApp opted out", async ({
  page,
}) => {
  const a = await agency();
  const dana = await addMember(a.admin, "Dana Roy", "MEMBER");
  // Neha: email off, WhatsApp on and opted in -> WhatsApp only.
  await wantsWhatsApp(a, a.neha, ["ASSIGNED"]);
  await turnedOff(a, a.neha, "ASSIGNED", "EMAIL");
  // Dev: the starting choice (email, not WhatsApp) -> email only.
  // Dana: ticked WhatsApp but never opted in -> email only, no WhatsApp row at all.
  await query(
    `INSERT INTO notification_preferences (id, workspace_id, membership_id, event, channel, enabled)
     VALUES ($1, $2, $3, 'ASSIGNED', 'WHATSAPP', true)`,
    [randomUUID(), a.admin.workspaceId, dana.membershipId],
  );

  await openAs(page, a.admin, "/tasks/new");
  const titleOf = (name: string) => `${name} task ${randomUUID().slice(0, 12)}`;
  const forNeha = titleOf("Neha");
  const forDev = titleOf("Dev");
  const forDana = titleOf("Dana");
  const neha = await createTaskFor(page, a, forNeha, "Neha Iyer");
  await createTaskFor(page, a, forDev, "Dev Patel");
  await createTaskFor(page, a, forDana, "Dana Roy");

  expect(await emailsTo(a, a.neha)).toEqual([]);
  expect(await emailsTo(a, a.dev)).toHaveLength(1);
  expect(await emailsTo(a, dana)).toHaveLength(1);
  expect(await chatsTo(a, a.dev)).toEqual([]);
  expect(await chatsTo(a, dana)).toEqual([]);
  expect(await chatsTo(a, a.neha)).toHaveLength(1);

  await deliver(page, a);
  expect((await chatsTo(a, a.neha))[0]).toMatchObject({ status: "SENT", template: "task_assigned" });
  expect((await chatsTo(a, a.neha))[0].params).toMatchObject({ key: neha, title: forNeha });
  expect((await emailsTo(a, a.dev))[0].status).toBe("SENT");
  expect((await emailsTo(a, dana))[0].status).toBe("SENT");
});

test("consent withdrawn after the message was queued: WhatsApp ends Skipped, the email still goes (state 6, 'turned off after queued')", async ({
  page,
}) => {
  const a = await agency();
  await wantsWhatsApp(a, a.neha, ["ASSIGNED"]);
  await openAs(page, a.admin, "/tasks/new");
  await createTaskFor(page, a, `Poster ${randomUUID().slice(0, 12)}`, "Neha Iyer");
  expect((await chatsTo(a, a.neha))[0].status).toBe("PENDING");

  // She turns WhatsApp off in My profile before the job runs.
  await query("UPDATE users SET whatsapp_opt_out_at = now() WHERE id = $1", [a.neha.userId]);
  expect(await (await deliver(page, a)).json()).toMatchObject({ claimed: 1, done: 1, failed: 0 });

  expect(await chatsTo(a, a.neha)).toEqual([
    expect.objectContaining({ status: "SKIPPED", last_error: "No consent at delivery" }),
  ]);
  expect((await emailsTo(a, a.neha))[0].status).toBe("SENT");
});

test("someone deactivated after the message was queued is sent nothing", async ({ page }) => {
  const a = await agency();
  await wantsWhatsApp(a, a.dev, ["ASSIGNED"]);
  await openAs(page, a.admin, "/tasks/new");
  await createTaskFor(page, a, `Dev task ${randomUUID().slice(0, 12)}`, "Dev Patel");
  expect(await emailsTo(a, a.dev)).toHaveLength(1);
  expect(await chatsTo(a, a.dev)).toHaveLength(1);

  await query("UPDATE memberships SET deactivated_at = now() WHERE id = $1", [a.dev.membershipId]);
  expect(await (await deliver(page, a)).json()).toMatchObject({ claimed: 1, done: 1, failed: 0 });
  expect((await emailsTo(a, a.dev))[0].status).toBe("SKIPPED");
  expect((await chatsTo(a, a.dev))[0].status).toBe("SKIPPED");
});

// ---- Criterion 3: the subject, state 5 (long title) ----

test("a long title is cut at a word break: 70 characters in the subject, 60 in WhatsApp, in full in the email body", async ({
  page,
}) => {
  const a = await agency();
  await wantsWhatsApp(a, a.neha, ["ASSIGNED"]);
  const tag = randomUUID().slice(0, 12);
  const title = `Acme Retail spring campaign ${tag}: homepage hero, category banners, the three email headers and every size of the festive sale social posts`;
  expect(title.length).toBeGreaterThan(130);
  await openAs(page, a.admin, "/tasks/new");
  const key = await createTaskFor(page, a, title, "Neha Iyer");
  await deliver(page, a);

  const [mail] = await emailsTo(a, a.neha);
  const prefix = `[#${key}] Priya Sharma assigned you: `;
  expect(mail.subject.startsWith(prefix)).toBe(true);
  const shown = mail.subject.slice(prefix.length);
  expect(Array.from(shown).length).toBeLessThanOrEqual(70);
  expect(shown.endsWith("…")).toBe(true);
  expect(title.startsWith(shown.slice(0, -1))).toBe(true);
  expect(title[shown.length - 1]).toBe(" ");
  expect(mail.body).toContain(`Task: ${key} ${title}`);

  const [chat] = await chatsTo(a, a.neha);
  const waTitle = chat.params.title;
  expect(Array.from(waTitle).length).toBeLessThanOrEqual(60);
  expect(waTitle.endsWith("…")).toBe(true);
  expect(title.startsWith(waTitle.slice(0, -1))).toBe(true);
  expect(title[waTitle.length - 1]).toBe(" ");
  expect(chat.params.key).toBe(key);
});

// ---- Criterion 2: states 6 (own action, nobody told) and 7 (other changes) ----

test("any other change sends no instant message: title, priority, a plain comment, and your own assignment", async ({
  page,
}) => {
  const a = await agency();
  await wantsWhatsApp(a, a.neha);
  const key = await seedTask(a, "Acme homepage review", a.neha);
  expect(await outboxCount(a)).toEqual({ emails: 0, chats: 0, jobs: 0 });

  // A title and priority edit by the Admin, through the edit form.
  await openAs(page, a.admin, `/tasks/${key}`);
  await page.getByRole("link", { name: "Edit task" }).click();
  await page.locator("main form.form").getByLabel("Title").fill("Acme homepage review, round 2");
  await page.locator("main form.form").getByLabel("Priority").selectOption({ label: "High" });
  await button(page, "Save changes").click();
  await expect(
    page.locator("main").getByRole("status").filter({ hasText: "Changes saved." }),
  ).toBeVisible();

  // A plain comment, nobody mentioned.
  await page.goto(`/tasks/${key}`);
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Add a comment").fill("Just a note for the team");
  await button(page, "Post comment").click();
  await expect(
    page.locator('main section[aria-label="Comments"]').getByText("Comment posted."),
  ).toBeVisible();
  await shot(page, "S60", "other-changes-send-nothing");

  // The Admin gives a task to themselves: their own action tells nobody, and
  // the screen says nothing about who was or was not told.
  const own = await createTaskFor(page, a, `My own task ${randomUUID().slice(0, 12)}`, "Priya Sharma");
  await expect(page.locator("main").getByRole("status").filter({ hasText: "created" })).not.toContainText(
    /notif|told|WhatsApp|email/i,
  );
  await shot(page, "S60", "own-action-nobody-told");
  expect(own).toMatch(/^T-\d+$/);

  expect(await outboxCount(a)).toEqual({ emails: 0, chats: 0, jobs: 0 });
  expect(await (await deliver(page, a)).json()).toMatchObject({ claimed: 0 });
  expect(await emailsTo(a, a.neha)).toEqual([]);
  expect(await emailsTo(a, a.admin)).toEqual([]);
});

test("asking for changes quotes the note in the email only, and the owner deciding it themselves is told nothing", async ({
  page,
}) => {
  const a = await agency();
  await wantsWhatsApp(a, a.neha, ["APPROVAL_DECIDED"]);
  const flyer = await seedTask(a, "Fix price errors on the store launch flyer", a.neha, a.acme, "SHARED");
  const version = await addVersion(a.admin, flyer, {
    version: 1,
    of: "https://example.com/flyer",
    by: a.neha,
    added: "2026-12-09T09:00:00Z",
    shared: "2026-12-09T09:58:00Z",
  });
  await addApproval(a.admin, flyer, version, {
    status: "PENDING",
    requestedBy: a.neha,
    requested: "2026-12-09T09:58:00Z",
  });
  const note = `The Pune price should be Rs 1,299 ${randomUUID().slice(0, 12)}`;
  await openAs(page, a.meera, `/portal/tasks/${flyer}`);
  await button(page, "Request changes").click();
  await page.getByRole("dialog").locator("textarea").fill(note);
  await page.getByRole("dialog").getByRole("button", { name: "Request changes" }).click();
  await expect(page.locator("main .decide .alert-info")).toContainText("Changes requested.");
  await deliver(page, a);

  const [mail] = await emailsTo(a, a.neha);
  expect(mail.subject).toBe(
    `[#${flyer}] Meera Kapoor (Acme Retail) asked for changes: Fix price errors on the store launch flyer`,
  );
  expect(mail.body).toContain(note);
  const [chat] = await chatsTo(a, a.neha);
  expect(chat.params).toMatchObject({ outcome: "asked for changes", key: flyer });
  expect(JSON.stringify(chat.params)).not.toContain(note);
  expect(mail.status).toBe("SENT");
  expect(chat.status).toBe("SENT");
});

// ---- State 8 and 9: the text on My profile ----

test("My profile lists exactly what staff WhatsApp carries, with the box off and on (states 8 and 9)", async ({
  page,
}) => {
  const a = await agency();
  await openAs(page, a.neha, "/profile");
  const form = page.locator("main form#phone-whatsapp");
  const consent = form.locator(".pfconsent");
  await expect(consent.getByRole("heading", { name: "What you agree to" })).toBeVisible();
  await expect(consent).toContainText(
    "If you turn this on, Brightlane Studio will send WhatsApp messages to this number, and only these:",
  );
  await expect(consent.locator("li")).toHaveCount(4);
  await expect(consent.locator("li").nth(0)).toContainText(
    "Right away, when someone assigns you a task, mentions you in a comment, or a client approves or asks for changes on a task you own.",
  );
  await expect(consent.locator("li").nth(0)).toContainText("Nothing is ticked for WhatsApp until you tick it.");
  await expect(consent.locator("li").nth(1)).toContainText("Once a day at 8:00 am India time");
  await expect(consent.locator("li").nth(2)).toContainText(
    "Overdue alerts: once when a task you own is overdue, and once when a task for a client you manage has been overdue for 2 days.",
  );
  // E10 S87: the fourth bullet, the due-date reminders.
  await expect(consent.locator("li").nth(3)).toContainText("Due-date reminders:");
  await expect(consent).toContainText("Nothing else is sent on WhatsApp: no marketing.");
  await expect(consent).toContainText("never include comments or files, and the link needs you to sign in");
  // E10 S88: replies are read now (under the new text).
  await expect(consent).toContainText("Replies from this number are read.");
  await expect(consent).toContainText("turn this off and select Save");
  await expect(form).not.toContainText("Nothing is sent to staff on WhatsApp yet");
  await shot(page, "S60", "consent-off");

  // The same text with the box on.
  await form.getByLabel("Mobile phone number").fill("98765 43210");
  await form.getByRole("checkbox").check();
  await button(page, "Save").first().click();
  await expect(form.locator(".pfstatus.on")).toContainText("WhatsApp is on since");
  await expect(consent.locator("li")).toHaveCount(4);
  await expect(consent).toContainText("Right away");
  await shot(page, "S60", "consent-on");
});

test("the client portal keeps its own WhatsApp text (approval request and one reminder)", async ({ page }) => {
  const a = await agency();
  await openAs(page, a.meera, "/portal/profile");
  const consent = page.locator("main form#phone-whatsapp .pfconsent");
  await expect(consent).toContainText("When Brightlane Studio asks you to approve something");
  await expect(consent).toContainText("One reminder if that approval is still waiting after 2 days.");
  await expect(consent).not.toContainText("assigns you a task");
});
