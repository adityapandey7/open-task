// S61: the daily digest, on the production build. The mockup defines message
// content only (an email, a short WhatsApp variant and an in-app entry), so there
// is no app screen to photograph: the messages are the rows of the fake
// providers' outboxes (outbound_emails, outbound_whatsapp), read through the e2e
// database helper. The digest jobs are driven through POST /api/jobs/run with
// x-test-now (a fixed Friday morning in India time) and x-test-job-prefix, so
// that parallel tests and --repeat-each never run each other's jobs. Every test
// runs at both viewports; only the one about the entry in the bell (S140) draws a page.
import { randomUUID } from "node:crypto";
import { expect, test, type APIResponse, type Page } from "@playwright/test";
import { query } from "./auth-db";
import { addMember, addTasks, openAs, shot, studio, type Member } from "./client-work-db";

const route = "/api/jobs/run";
const PHONE = "+919876543210";
/** Friday 18 Dec 2026, 08:30 India time. */
const MORNING = "2026-12-18T03:00:00Z";
const TODAY = "2026-12-18";
const LATE = "2026-12-15";

async function agency() {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  const dev = await addMember(all.admin, "Dev Nair", "GUEST");
  return { ...all, neha, dev };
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

/** What the every-minute scheduler does from 08:00: the tick, then the day's digests. */
async function morning(page: Page, a: Agency, now = MORNING) {
  const ws = a.admin.workspaceId;
  expect((await run(page, now, `notify.tick:${ws}:`)).status()).toBe(200);
  const digests = await run(page, now, `notify.digest:${ws}:`);
  expect(digests.status()).toBe(200);
  return digests.json();
}

/** Delivers one person's queued digest, a minute after it was made. */
async function deliver(page: Page, who: Member, now = MORNING) {
  const later = new Date(Date.parse(now) + 60_000).toISOString();
  return (await run(page, later, `digest:${who.membershipId}:`)).json();
}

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
const digestsTo = (who: Member) =>
  query<Mail>(
    `SELECT subject, body, status::text AS status FROM outbound_emails
     WHERE workspace_id = $1 AND "to" = $2 AND subject LIKE 'Your day on %' ORDER BY created_at`,
    [who.workspaceId, who.email],
  );
const chatsTo = (who: Member) =>
  query<Chat>(
    `SELECT template, params, status::text AS status, last_error FROM outbound_whatsapp
     WHERE workspace_id = $1 AND user_id = $2 AND template = 'daily_digest' ORDER BY created_at`,
    [who.workspaceId, who.userId],
  );
const digestJobs = async (a: Agency) => {
  const [{ n }] = await query<{ n: string }>(
    `SELECT count(*)::text AS n FROM scheduled_jobs
     WHERE workspace_id = $1 AND kind = 'notify.digest'`,
    [a.admin.workspaceId],
  );
  return Number(n);
};

async function wantsWhatsApp(a: Agency, who: Member) {
  await query(
    `UPDATE users SET phone = $2, whatsapp_opt_in_at = now() - interval '1 day',
       whatsapp_opt_out_at = NULL WHERE id = $1`,
    [who.userId, PHONE],
  );
  await query(
    `INSERT INTO notification_preferences (id, workspace_id, membership_id, event, channel, enabled)
     VALUES ($1, $2, $3, 'DAILY_DIGEST', 'WHATSAPP', true)`,
    [randomUUID(), a.admin.workspaceId, who.membershipId],
  );
}

const tag = () => randomUUID().slice(0, 12);

// ---- Criterion 1: due today, overdue or waiting items give one digest ----

test("a digest lists what is due today, overdue and, for a Manager, waiting on them; WhatsApp is counts and a link", async ({
  page,
}) => {
  const a = await agency();
  await wantsWhatsApp(a, a.neha);
  const t = tag();
  const [due, late, review] = await addTasks(a.admin, [
    { title: `Newsletter copy ${t}`, owner: a.neha, clientId: a.northstar, due: TODAY, priority: "HIGH", status: "In progress" },
    { title: `Pune banner sizes ${t}`, owner: a.neha, clientId: a.northstar, due: LATE, status: "In progress" },
    { title: `Brochure layout ${t}`, owner: a.neha, clientId: a.northstar, status: "Under review" },
  ]);

  const made = await morning(page, a);
  expect(made).toMatchObject({ failed: 0 });

  // Neha (Member): due today and overdue, no "waiting on you".
  const [neha, ...extra] = await digestsTo(a.neha);
  expect(extra).toEqual([]);
  expect(neha.subject).toBe("Your day on Fri 18 Dec: 1 due today, 1 overdue");
  expect(neha.body).toContain(`${due} Newsletter copy ${t}`);
  expect(neha.body).toContain("Northstar Clinics · High priority");
  expect(neha.body).toContain(`${late} Pune banner sizes ${t}`);
  expect(neha.body).toContain("was due Tue 15 Dec · 3 days late");
  expect(neha.body).not.toContain(`Brochure layout ${t}`);
  expect(neha.body).not.toContain("Waiting on you");
  expect(neha.body).toMatch(/\/home$/m);
  expect(neha.body).toContain("/profile#notifications");
  expect(neha.body).toContain("Replies to this email are not read and cannot change a task.");

  // Rahul (Manager of Northstar): the review task waits on him; he owns nothing due.
  const [rahul] = await digestsTo(a.rahul);
  expect(rahul.subject).toBe("Your day on Fri 18 Dec: 1 waiting on you");
  expect(rahul.body).toContain("Waiting on you (1)");
  expect(rahul.body).toContain(`${review} Brochure layout ${t}`);
  expect(rahul.body).toContain("Neha Iyer · under review");

  // WhatsApp: the three counts and a link, never a title.
  const [chat] = await chatsTo(a.neha);
  expect(chat.params).toMatchObject({
    name: "Neha",
    date: "Fri 18 Dec",
    due: "1",
    overdue: "1",
    waiting: "0",
    link: expect.stringMatching(/\/home$/),
  });
  expect(JSON.stringify(chat.params)).not.toContain(t);
  expect(await chatsTo(a.rahul)).toEqual([]);

  // Both are queued, then delivered by the digest's own job.
  expect(neha.status).toBe("PENDING");
  expect(await deliver(page, a.neha)).toMatchObject({ claimed: 1, done: 1, failed: 0 });
  expect((await digestsTo(a.neha))[0].status).toBe("SENT");
  expect((await chatsTo(a.neha))[0].status).toBe("SENT");
  await deliver(page, a.rahul);
  expect((await digestsTo(a.rahul))[0].status).toBe("SENT");
});

// ---- S140: the entry in the bell, and the link of the messages ----

test("the summary is in the bell and the list too, and it and the email's link open My Work", async ({
  page,
}) => {
  const a = await agency();
  const t = tag();
  await addTasks(a.admin, [
    { title: `Newsletter copy ${t}`, owner: a.neha, clientId: a.northstar, due: TODAY, status: "In progress" },
    { title: `Pune banner sizes ${t}`, owner: a.neha, clientId: a.northstar, due: LATE, status: "In progress" },
    { title: `Clinic flyer ${t}`, owner: a.neha, clientId: a.northstar, due: LATE, status: "In progress" },
  ]);
  await morning(page, a);

  // The address the email gives is a page of the app.
  const [mail] = await digestsTo(a.neha);
  const link = mail.body.split("\n").map((line) => line.trim()).find((line) => line.endsWith("/home"))!;
  await openAs(page, a.neha, new URL(link.slice(link.indexOf("http"))).pathname);
  await expect(page.locator("main").getByRole("heading", { level: 1, name: "My Work" })).toBeVisible();

  const bell = page.getByRole("button", { name: /^Notifications/ });
  const panel = page.getByRole("region", { name: "Notifications" });
  await expect(bell).toHaveAccessibleName("Notifications, 1 unread");
  await bell.click();
  const entry = panel.locator("li.nitem");
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText("Your daily summary: 1 due today, 2 overdue");
  await expect(entry.locator(".nmeta")).toHaveText("Fri 18 Dec · counts as at 08:30 · opens My Work");
  await expect(entry).not.toContainText(t);
  await shot(page, "S140", "panel");

  await panel.getByRole("link", { name: "See all notifications" }).click();
  const listed = page.locator("main ul.nlist li.nitem");
  await expect(listed).toContainText("Your daily summary: 1 due today, 2 overdue");
  await shot(page, "S140", "list");

  // Opened: My Work, and the entry is read.
  await listed.getByRole("link").click();
  await expect(page).toHaveURL(/\/home$/);
  await expect(bell).toHaveAccessibleName("Notifications");
  await page.goto("/notifications");
  await expect(listed.locator(".nmeta")).toHaveText("Fri 18 Dec · counts as at 08:30");
  await shot(page, "S140", "list-read");
});

test("a second run, and the next minute's tick, send nothing more", async ({ page }) => {
  const a = await agency();
  await addTasks(a.admin, [
    { title: `Invoices ${tag()}`, owner: a.neha, clientId: a.northstar, due: TODAY, status: "In progress" },
  ]);
  await morning(page, a);
  await deliver(page, a.neha);
  expect(await digestsTo(a.neha)).toHaveLength(1);

  const jobsBefore = await digestJobs(a);
  const again = await morning(page, a);
  expect(again).toMatchObject({ claimed: 0 });
  await morning(page, a, "2026-12-18T03:01:00Z");
  expect(await deliver(page, a.neha)).toMatchObject({ claimed: 0 });
  expect(await digestJobs(a)).toBe(jobsBefore);
  expect(await digestsTo(a.neha)).toHaveLength(1);
});

// ---- Criterion 2: nothing to report, nothing sent ----

test("a person with nothing due, overdue or waiting gets no email, no WhatsApp and no record", async ({
  page,
}) => {
  const a = await agency();
  await wantsWhatsApp(a, a.neha);
  // Her only tasks are in the future, or finished.
  await addTasks(a.admin, [
    { title: `Next week ${tag()}`, owner: a.neha, clientId: a.northstar, due: "2026-12-24", status: "In progress" },
    { title: `Finished ${tag()}`, owner: a.neha, clientId: a.northstar, due: LATE, status: "Completed" },
  ]);
  await morning(page, a);
  expect(await digestsTo(a.neha)).toEqual([]);
  expect(await chatsTo(a.neha)).toEqual([]);
  const sendJobs = await query(
    `SELECT 1 FROM scheduled_jobs WHERE kind = 'notify.digest-send' AND dedupe_key LIKE $1`,
    [`digest:${a.neha.membershipId}:%`],
  );
  expect(sendJobs).toEqual([]);
  // The job itself ran and ended; there was just nothing to say.
  const [job] = await query<{ status: string }>(
    `SELECT status::text AS status FROM scheduled_jobs
     WHERE workspace_id = $1 AND kind = 'notify.digest' AND dedupe_key LIKE $2`,
    [a.admin.workspaceId, `%:${a.neha.membershipId}:%`],
  );
  expect(job.status).toBe("DONE");
});

// ---- Criterion 3: only tasks that user may see ----

test("the digest holds only tasks the person may see: a Manager's own client, a Guest's own tasks", async ({
  page,
}) => {
  const a = await agency();
  const t = tag();
  await addTasks(a.admin, [
    // Rahul manages Northstar, not Acme: this review task is not his to see.
    { title: `Acme review ${t}`, owner: a.neha, clientId: a.acme, status: "Under review" },
    { title: `Northstar review ${t}`, owner: a.neha, clientId: a.northstar, status: "Under review" },
    { title: `Dev own ${t}`, owner: a.dev, clientId: a.acme, due: TODAY, status: "In progress" },
    { title: `Neha own ${t}`, owner: a.neha, clientId: a.acme, due: TODAY, status: "In progress" },
  ]);
  await morning(page, a);

  const [rahul] = await digestsTo(a.rahul);
  expect(rahul.body).toContain(`Northstar review ${t}`);
  expect(rahul.body).not.toContain(`Acme review ${t}`);

  const [dev] = await digestsTo(a.dev);
  expect(dev.body).toContain(`Dev own ${t}`);
  expect(dev.body).not.toContain(`Neha own ${t}`);
  // A Guest is not shown client names.
  expect(dev.body).not.toContain("Acme Retail");

  // No hint of what is hidden.
  expect(rahul.body).not.toMatch(/hidden|not shown|cannot see/i);
  expect(dev.body).not.toMatch(/hidden|not shown|cannot see/i);

  // Another workspace's people are in none of this one's digests.
  const other = await agency();
  expect(await digestsTo(other.neha)).toEqual([]);
});

test("a deactivated person, or one whose consent is withdrawn after queuing, is sent nothing", async ({
  page,
}) => {
  const a = await agency();
  await wantsWhatsApp(a, a.neha);
  await addTasks(a.admin, [
    { title: `Late ${tag()}`, owner: a.neha, clientId: a.northstar, due: LATE, status: "In progress" },
    { title: `Dev late ${tag()}`, owner: a.dev, clientId: a.northstar, due: LATE, status: "In progress" },
  ]);
  await morning(page, a);

  // Neha turns WhatsApp off before delivery; Dev is deactivated.
  await query("UPDATE users SET whatsapp_opt_out_at = now() WHERE id = $1", [a.neha.userId]);
  await query("UPDATE memberships SET deactivated_at = now() WHERE id = $1", [a.dev.membershipId]);
  await deliver(page, a.neha);
  await deliver(page, a.dev);

  expect(await chatsTo(a.neha)).toEqual([
    expect.objectContaining({ status: "SKIPPED", last_error: "No consent at delivery" }),
  ]);
  expect((await digestsTo(a.neha))[0].status).toBe("SENT");
  expect((await digestsTo(a.dev))[0].status).toBe("SKIPPED");
});

// ---- The 08:00 India time boundary, and Clients ----

test("nothing is scheduled at 07:59 India time and the digests are made at 08:00; a Client never gets one", async ({
  page,
}) => {
  const a = await agency();
  await addTasks(a.admin, [
    { title: `Late ${tag()}`, owner: a.neha, clientId: a.northstar, due: LATE, status: "In progress" },
  ]);
  await morning(page, a, "2026-12-18T02:29:59Z");
  expect(await digestJobs(a)).toBe(0);
  expect(await digestsTo(a.neha)).toEqual([]);

  await morning(page, a, "2026-12-18T02:30:00Z");
  expect(await digestJobs(a)).toBeGreaterThan(0);
  expect(await digestsTo(a.neha)).toHaveLength(1);

  // A client user of the workspace is not scheduled a digest at all.
  const clientUser = await addMember(a.admin, "Meera Kapoor", "CLIENT", a.acme);
  await morning(page, a, "2026-12-18T02:31:00Z");
  const jobs = await query(
    `SELECT 1 FROM scheduled_jobs WHERE workspace_id = $1 AND kind = 'notify.digest' AND dedupe_key LIKE $2`,
    [a.admin.workspaceId, `%:${clientUser.membershipId}:%`],
  );
  expect(jobs).toEqual([]);
  expect(await digestsTo(clientUser)).toEqual([]);
});
