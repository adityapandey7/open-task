// E10 S89: a photo sent on WhatsApp is attached to its task, on the production build.
// The photo is posted to POST /api/inbound/whatsapp with the bearer secret (fake
// provider JSON, `media`); what changed is read from the database and the screens
// (screenshots S89-*). Every test runs at both viewports.
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type APIResponse, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addClientUser,
  addMember,
  addTasks,
  addVersion,
  openAs,
  shot,
  studio,
  type Member,
} from "./client-work-db";
import { postInboundWhatsApp } from "./helpers/inbound";

const hex = () => randomBytes(8).toString("hex");
const MORNING = "2026-12-22T03:00:00Z";
const TODAY = "2026-12-22";
const MB = 1024 * 1024;

/** A random Indian mobile number: one per person, so tests never share one. */
const mobile = () => `+9190${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

/** A small JPEG: the right first bytes, then filler. */
const jpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(48)]).toString("base64");
const photo = () => ({ mimeType: "image/jpeg", contentBase64: jpeg() });
const PHOTO_NAME = /^WhatsApp photo 20\d{2}-\d{2}-\d{2} \d{4}\.jpg$/;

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
async function registered(a: Agency, who: Member): Promise<Phoned> {
  const phone = mobile();
  await query(
    `UPDATE users SET phone = $2, whatsapp_opt_in_at = now() - interval '1 day',
       whatsapp_opt_out_at = NULL, whatsapp_replies_reviewed_at = now()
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

interface Task {
  key: string;
  title: string;
  taskId: string;
}

const taskOf = async (a: Agency, key: string, title: string): Promise<Task> => {
  const [row] = await query<{ id: string }>(
    "SELECT id FROM tasks WHERE workspace_id = $1 AND number = $2",
    [a.admin.workspaceId, Number(key.slice(2))],
  );
  return { key, title, taskId: row.id };
};

async function newTask(
  a: Agency,
  owner: Member,
  over: { status?: string; title?: string } = {},
): Promise<Task> {
  const title = over.title ?? `Approve homepage banner copy ${hex()}`;
  const [key] = await addTasks(a.admin, [
    { title, owner, clientId: a.acme, due: TODAY, status: over.status ?? "In progress" },
  ]);
  return taskOf(a, key, title);
}

/** A task due today, owned by `owner`, reminded by WhatsApp; the photo can quote the reminder. */
async function reminded(page: Page, a: Agency, owner: Member): Promise<Task & { messageId: string }> {
  const t = await newTask(a, owner);
  const ws = a.admin.workspaceId;
  await run(page, MORNING, `notify.tick:${ws}:`);
  await run(page, MORNING, `notify.reminder:${ws}:`);
  await run(page, new Date(Date.parse(MORNING) + 60_000).toISOString(), `reminder:${owner.membershipId}:`);
  const [row] = await query<{ provider_message_id: string }>(
    `SELECT provider_message_id FROM outbound_whatsapp
     WHERE workspace_id = $1 AND user_id = $2 AND task_id = $3 AND status = 'SENT'`,
    [ws, owner.userId, t.taskId],
  );
  return { ...t, messageId: row.provider_message_id };
}

const send = async (
  page: Page,
  from: string,
  over: { text?: string; media?: Record<string, unknown>[]; quoted?: string; messageId?: string } = {},
) => {
  const response = await postInboundWhatsApp(page.request, {
    from,
    text: over.text ?? "",
    messageId: over.messageId ?? `wamid.in-${hex()}`,
    media: over.media ?? [photo()],
    ...(over.quoted ? { quotedMessageId: over.quoted } : {}),
  });
  expect(response.status()).toBe(200);
  expect(await response.text()).toBe("");
};

const versions = (t: Task) =>
  query<{
    version: number;
    file_name: string | null;
    shared_at: string | null;
    source_message_id: string | null;
    added_by_id: string;
  }>(
    `SELECT version, file_name, shared_at::text AS shared_at, source_message_id, added_by_id
     FROM deliverables WHERE task_id = $1 ORDER BY version`,
    [t.taskId],
  );

/** Every WhatsApp message sent that is not a reminder (the ask, the file reply). */
const repliesTo = (who: Member) =>
  query<{ template: string; params: Record<string, string> }>(
    `SELECT template, params FROM outbound_whatsapp
     WHERE workspace_id = $1 AND user_id = $2 AND template IN ('task_id_request', 'photo_not_added')
     ORDER BY created_at`,
    [who.workspaceId, who.userId],
  );
const sentCount = async (a: Agency) =>
  Number(
    (
      await query<{ n: string }>(
        "SELECT count(*)::text AS n FROM outbound_whatsapp WHERE workspace_id = $1",
        [a.admin.workspaceId],
      )
    )[0].n,
  );
const messages = (a: Agency) =>
  query<{ outcome: string; reason: string | null; body: string | null; task_id: string | null }>(
    `SELECT outcome::text AS outcome, reason, body, task_id
     FROM inbound_messages WHERE workspace_id = $1 AND channel = 'WHATSAPP' ORDER BY created_at`,
    [a.admin.workspaceId],
  );

const deliverable = (page: Page) => page.locator('main section[aria-label="Deliverable"]');
const history = (page: Page) => page.locator('main section[aria-label="History"]');
const original = (page: Page) => page.getByRole("region", { name: "Original message" });

// ---- Criterion 1: a photo replying to a reminder ----

test("a photo sent as a reply to the reminder is attached as an Internal version with source WhatsApp, and nothing is sent back", async ({
  page,
}) => {
  const a = await agency();
  const neha = await registered(a, a.neha);
  const t = await reminded(page, a, neha);
  // An earlier shared version, so the photo is a new version on top of it.
  await addVersion(a.admin, t.key, {
    version: 1,
    of: "homepage-banner-copy-v1.pdf",
    by: a.admin,
    added: "2026-12-18T15:20:00Z",
    shared: "2026-12-18T15:30:00Z",
  });
  const sentBefore = await sentCount(a);

  // A real picture, so that the panel can draw it.
  await page.setContent(
    '<body style="margin:0;background:linear-gradient(135deg,#1f6b57 55%,#fdf1dc 55%)"></body>',
  );
  const picture = await page.screenshot({ type: "jpeg", quality: 40 });
  await send(page, neha.phone, {
    text: "New dates are live on staging",
    quoted: t.messageId,
    media: [{ mimeType: "image/jpeg", contentBase64: picture.toString("base64") }],
  });
  const rows = await versions(t);
  expect(rows).toHaveLength(2);
  expect(rows[1]).toMatchObject({ version: 2, shared_at: null, added_by_id: neha.membershipId });
  expect(rows[1].file_name).toMatch(PHOTO_NAME);
  expect(rows[1].source_message_id).not.toBeNull();
  // The earlier version is untouched and still the shared one.
  expect(rows[0].shared_at).not.toBeNull();
  expect(await sentCount(a)).toBe(sentBefore);
  expect(await repliesTo(neha)).toEqual([]);

  // The Deliverable panel: newest first, Internal only, with the WhatsApp mark.
  await openAs(page, a.neha, `/tasks/${t.key}`);
  const panel = deliverable(page);
  await expect(panel.getByRole("heading", { name: /Deliverable/ })).toContainText("2 versions");
  const top = panel.locator("li.ver").first();
  await expect(top.getByRole("heading", { name: "Version 2 (current)" })).toBeVisible();
  await expect(top).toContainText("Internal only");
  await expect(top).toContainText("WhatsApp");
  await expect(top.locator(".vfile")).toHaveText(PHOTO_NAME);
  await expect(top).toContainText("Added by Neha Iyer");
  await expect(top).toContainText("Not shared with the client yet.");
  await expect(panel.locator("li.ver").nth(1)).toContainText("Shared with client");
  await expect(panel.locator("li.ver").nth(1)).not.toContainText("WhatsApp");
  // A small picture of the photo itself (S133); the file added in the app has none.
  await expect
    .poll(() => top.locator(".vthumb img").evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await expect(panel.locator(".vthumb")).toHaveCount(1);
  await shot(page, "S89", "photo");

  // The photo downloads like any file, as an image.
  const id = (await query<{ id: string }>("SELECT id FROM deliverables WHERE task_id = $1 AND version = 2", [t.taskId]))[0].id;
  const file = await page.request.get(`/api/tasks/${t.key}/files/${id}`);
  expect(file.status()).toBe(200);
  expect(file.headers()["content-type"]).toContain("image/jpeg");
});

test("View message opens the original message from the version, and Close hands focus back", async ({ page }) => {
  const a = await agency();
  const neha = await registered(a, a.neha);
  const t = await newTask(a, neha);
  await send(page, neha.phone, { text: `${t.key} Looks right on the live banner` });

  await openAs(page, a.neha, `/tasks/${t.key}`);
  const open = deliverable(page).getByRole("button", { name: "View message" });
  await open.click();
  await expect(original(page)).toContainText("Neha Iyer (WhatsApp, number not shown)");
  await expect(original(page).getByLabel("Message text")).toHaveText(`${t.key} Looks right on the live banner`);
  await expect(original(page)).not.toContainText(neha.phone.slice(3));
  await expect(original(page)).toContainText("Attached Version 1, Internal only");
  await expect(original(page)).toContainText("The file stays on the task until someone removes it");
  await shot(page, "S89", "view-message");
  await original(page).getByRole("button", { name: "Close" }).click();
  await expect(original(page)).toHaveCount(0);
  await expect(open).toBeFocused();
});

test("History shows the photo and the caption's words, each with the WhatsApp mark", async ({ page }) => {
  const a = await agency();
  const neha = await registered(a, a.neha);
  const t = await reminded(page, a, neha);
  await send(page, neha.phone, { text: "Done", quoted: t.messageId });
  await send(page, neha.phone, { text: "New dates are live on staging", quoted: t.messageId });
  await send(page, neha.phone, { text: "", quoted: t.messageId });
  expect(await versions(t)).toHaveLength(3);
  const row = (await query<{ reported: string | null }>("SELECT reported_done_at::text AS reported FROM tasks WHERE id = $1", [t.taskId]))[0];
  expect(row.reported).not.toBeNull();
  expect(await repliesTo(neha)).toEqual([]);

  await openAs(page, a.neha, `/tasks/${t.key}?tab=history`);
  const photos = history(page).locator("li").filter({ hasText: "added a photo" });
  await expect(photos).toHaveCount(3);
  await expect(photos.first().locator(".emailmark")).toContainText("WhatsApp");
  await expect(photos.first().getByRole("button", { name: "View message" })).toBeVisible();
  await expect(photos.first().locator(".badge")).toHaveText("Internal only");
  await expect(photos.first()).toContainText(/version 3 · WhatsApp photo 20\d{2}-/);
  await expect(photos.first().locator(".dot.accent svg")).toBeVisible();
  await expect(history(page).locator("li").filter({ hasText: "reported this done" }).locator(".emailmark")).toContainText("WhatsApp");
  const comment = history(page).locator("li").filter({ hasText: "added an internal comment" });
  await expect(comment).toContainText("New dates are live on staging");
  await expect(comment.locator(".emailmark")).toContainText("WhatsApp");
  // The photo with no words wrote no comment.
  await expect(history(page).locator("li").filter({ hasText: "added an internal comment" })).toHaveCount(1);
  await shot(page, "S89", "history");
});

test("a task ID in the caption names the task, and each image is its own version", async ({ page }) => {
  const a = await agency();
  const neha = await registered(a, a.neha);
  const t = await newTask(a, neha);
  await send(page, neha.phone, { text: t.key, media: [photo(), photo()] });
  const rows = await versions(t);
  expect(rows.map((r) => r.version)).toEqual([1, 2]);
  expect(rows[0].file_name).toMatch(PHOTO_NAME);
  expect(rows[1].file_name).toMatch(/^WhatsApp photo 20\d{2}-\d{2}-\d{2} \d{4} \(2\)\.jpg$/);
  expect(await repliesTo(neha)).toEqual([]);
});

// ---- Criterion 2: no identifiable task ----

test("a photo with no identifiable task is not stored, the sender is asked for the ID once, and the list says so", async ({
  page,
}) => {
  const a = await agency();
  const neha = await registered(a, a.neha);
  await send(page, neha.phone, {});
  await send(page, neha.phone, { text: "T-99999" });
  expect(await query("SELECT 1 FROM deliverables WHERE workspace_id = $1", [a.admin.workspaceId])).toEqual([]);
  const asks = await repliesTo(neha);
  expect(asks).toHaveLength(1);
  expect(asks[0].template).toBe("task_id_request");
  expect((await messages(a)).map((m) => [m.outcome, m.reason, m.body, m.task_id])).toEqual([
    ["UNMATCHED", "wa_photo_no_task", null, null],
    ["UNMATCHED", "wa_photo_no_task", null, null],
  ]);

  await openAs(page, a.admin, "/settings/email-capture");
  const rows = page
    .locator("main .ec section", { has: page.getByRole("heading", { name: "Messages not turned into work" }) })
    .locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("WhatsApp");
  await expect(rows.first()).toContainText("Photo not stored: no task identified");
  await expect(page.locator("main")).not.toContainText(neha.phone.slice(3));
  await shot(page, "S89", "notask");
});

// ---- Files that break the upload rules ----

test("a too-large or disallowed file on a matched task is not stored: one short reply, a History note and a list row", async ({
  page,
}) => {
  const a = await agency();
  const neha = await registered(a, a.neha);
  const t = await newTask(a, neha);
  const before = await sentCount(a);
  // The provider announced 31 MB and gave no content.
  await send(page, neha.phone, { text: t.key, media: [{ name: "site-walkthrough.mp4", size: 31 * MB }] });
  expect(await versions(t)).toEqual([]);
  const [reply] = await repliesTo(neha);
  expect(reply).toMatchObject({ template: "photo_not_added", params: { key: t.key, problem: "too_large", size: String(31 * MB) } });
  expect(await sentCount(a)).toBe(before + 1);

  // A second refusal within the hour is noted but not answered again.
  const exe = { name: "scan-0042.exe", mimeType: "application/octet-stream", contentBase64: Buffer.from("MZ-not-allowed-0123456789").toString("base64") };
  await send(page, neha.phone, { text: t.key, media: [exe] });
  expect(await versions(t)).toEqual([]);
  expect(await repliesTo(neha)).toHaveLength(1);

  expect((await messages(a)).map((m) => [m.outcome, m.reason, m.task_id])).toEqual([
    ["UNMATCHED", "wa_photo_too_large", t.taskId],
    ["UNMATCHED", "wa_photo_type", t.taskId],
  ]);

  // The owner and the Admin see the notes in History.
  await openAs(page, a.neha, `/tasks/${t.key}?tab=history`);
  const notes = history(page).locator("li.viamail");
  await expect(notes).toHaveCount(2);
  await expect(notes.nth(0)).toContainText("WhatsApp file not added: file type not allowed");
  await expect(notes.nth(0)).toContainText("scan-0042.exe");
  await expect(notes.nth(1)).toContainText("WhatsApp file not added: too large");
  await expect(notes.nth(1)).toContainText("site-walkthrough.mp4 (31 MB, limit 25 MB)");
  await expect(notes.nth(1).locator(".emailmark")).toContainText("WhatsApp");
  await shot(page, "S89", "rejected");

  // The Admin's list.
  await openAs(page, a.admin, "/settings/email-capture");
  const rows = page
    .locator("main .ec section", { has: page.getByRole("heading", { name: "Messages not turned into work" }) })
    .locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Photo not stored: file type not allowed");
  await expect(rows.nth(1)).toContainText("Photo not stored: too large (limit 25 MB)");
  await expect(rows.nth(1)).toContainText(t.key);
  await shot(page, "S89", "s80");
});

// ---- Silent cases ----

test("an unknown number, a colleague who may not edit, and a finished task: nothing stored and nobody answered", async ({
  page,
}) => {
  const a = await agency();
  const neha = await registered(a, a.neha);
  const dev = await registered(a, a.dev);
  const open = await newTask(a, neha);
  const done = await newTask(a, neha, { status: "Completed" });
  // Dev follows the open task but may not edit it.
  await query(
    `INSERT INTO task_watchers (id, workspace_id, task_id, membership_id) VALUES ($1, $2, $3, $4)`,
    [randomUUID(), a.admin.workspaceId, open.taskId, dev.membershipId],
  );
  const before = await sentCount(a);

  await send(page, mobile(), { text: open.key });
  await send(page, dev.phone, { text: open.key });
  await send(page, neha.phone, { text: done.key });
  expect(await versions(open)).toEqual([]);
  expect(await versions(done)).toEqual([]);
  expect(await sentCount(a)).toBe(before);
  expect((await messages(a)).map((m) => [m.reason, m.body])).toEqual([
    ["wa_photo_no_rights", null],
    ["wa_photo_closed", null],
  ]);

  await openAs(page, a.neha, `/tasks/${open.key}?tab=history`);
  await expect(history(page)).toContainText("WhatsApp photo not added: sender cannot edit this task");
  // One note: the unknown number left none.
  await expect(history(page).locator("li.viamail.warn")).toHaveCount(1);
  await shot(page, "S133", "silent-no-right");
  await openAs(page, a.admin, `/tasks/${done.key}?tab=history`);
  await expect(history(page)).toContainText("WhatsApp photo not added: task already completed");
  await shot(page, "S89", "silent");
});

test("staff who have not reviewed the new text and client users are treated as unknown: nothing read or stored", async ({
  page,
}) => {
  const a = await agency();
  const t = await newTask(a, a.neha);
  const dev = await registered(a, a.dev);
  await query("UPDATE users SET whatsapp_replies_reviewed_at = NULL WHERE id = $1", [dev.userId]);
  const meera = await registered(a, a.meera);
  await send(page, dev.phone, { text: t.key });
  await send(page, meera.phone, { text: t.key });
  expect(await versions(t)).toEqual([]);
  expect((await messages(a)).map((m) => [m.outcome, m.reason, m.body, m.task_id])).toEqual([
    ["REJECTED_SENDER", "wa_not_registered", null, null],
    ["REJECTED_SENDER", "wa_not_registered", null, null],
  ]);
  expect(await repliesTo(dev)).toEqual([]);
  expect(await repliesTo(meera)).toEqual([]);
  // All that is seen of them: two rows on the Admin's list.
  await openAs(page, a.admin, "/settings/email-capture");
  const rows = page
    .locator("main .ec section", { has: page.getByRole("heading", { name: "Messages not turned into work" }) })
    .locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("Number not registered");
  await expect(rows.first().locator(".emailmark svg")).toBeVisible();
  await shot(page, "S133", "silent-unknown");
});

test("the same photo delivered twice is attached once; another workspace's task cannot be reached", async ({ page }) => {
  const a = await agency();
  const neha = await registered(a, a.neha);
  const t = await newTask(a, neha);
  const id = `wamid.in-${hex()}`;
  const media = [photo()];
  await send(page, neha.phone, { text: t.key, media, messageId: id });
  await send(page, neha.phone, { text: t.key, media, messageId: id });
  expect(await versions(t)).toHaveLength(1);

  const other = await agency();
  const mine = await registered(other, other.neha);
  await send(page, mine.phone, { text: t.key });
  expect(await versions(t)).toHaveLength(1);
  expect(await query("SELECT 1 FROM deliverables WHERE workspace_id = $1", [other.admin.workspaceId])).toEqual([]);
});

test("the route's 5 MB body cap is enforced first: a bigger body stores nothing", async ({ page }) => {
  const a = await agency();
  const neha = await registered(a, a.neha);
  const t = await newTask(a, neha);
  const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(4 * MB, 7)]).toString("base64");
  const response = await postInboundWhatsApp(page.request, {
    from: neha.phone,
    text: t.key,
    messageId: `wamid.in-${hex()}`,
    media: [{ mimeType: "image/jpeg", contentBase64: big }],
  });
  expect(response.status()).toBe(400);
  expect(await versions(t)).toEqual([]);
  expect(await messages(a)).toEqual([]);
  expect(await repliesTo(neha)).toEqual([]);
});

// ---- The consent text ----

test("the consent text says photos are added to the task, Internal, and a photo with no match is not kept", async ({
  page,
}) => {
  const a = await agency();
  await query(
    `UPDATE users SET phone = $2, whatsapp_opt_in_at = now() - interval '3 days',
       whatsapp_replies_reviewed_at = NULL WHERE id = $1`,
    [a.neha.userId, mobile()],
  );
  await openAs(page, a.neha, "/profile");
  const form = page.locator("main form#phone-whatsapp");
  await expect(form).toContainText("Replies from this number are read.");
  await expect(form).toContainText("Photos and files you send as a reply are added to that task as an Internal version");
  await expect(form).toContainText("up to 25 MB and the allowed file types");
  await expect(form).toContainText("They are not shared with the client unless someone chooses to.");
  await expect(form).toContainText("A photo we cannot match to a task is not kept.");
  await form.getByText("Photos and files you send as a reply").scrollIntoViewIfNeeded();
  await shot(page, "S89", "consent");
});

// ---- Client users ----

test("a client user sees only the shared version: no photo, no WhatsApp, no message", async ({ page }) => {
  const a = await agency();
  const neha = await registered(a, a.neha);
  const t = await newTask(a, neha);
  await query("UPDATE tasks SET visibility = 'SHARED' WHERE id = $1", [t.taskId]);
  await addVersion(a.admin, t.key, {
    version: 1,
    of: "homepage-banner-copy-v1.pdf",
    by: a.admin,
    added: "2026-12-18T15:20:00Z",
    shared: "2026-12-18T15:30:00Z",
  });
  await send(page, neha.phone, { text: t.key });
  expect(await versions(t)).toHaveLength(2);

  await openAs(page, a.meera, `/portal/tasks/${t.key}`);
  const main = page.locator("main");
  await expect(main).toContainText("homepage-banner-copy-v1.pdf");
  await expect(main.locator(".vhead .badge").first()).toHaveText("Shared with you");
  for (const word of ["WhatsApp", "Internal only", "View message", "Original message"]) {
    await expect(main).not.toContainText(word);
  }
  await expect(main.getByText(/photo/i)).toHaveCount(0);
  await shot(page, "S89", "client");
});

// ---- S134: the warning before Send to client ----

test("Send to client warns when the newest version came by WhatsApp, names the sender and links the file", async ({
  page,
}) => {
  const a = await agency();
  const neha = await registered(a, a.neha);
  const t = await newTask(a, neha);
  await send(page, neha.phone, { text: t.key });
  const [row] = await query<{ id: string }>("SELECT id FROM deliverables WHERE task_id = $1", [t.taskId]);

  await openAs(page, a.admin, `/tasks/${t.key}`);
  await page.getByRole("button", { name: "Send to client" }).click();
  const dialog = page.getByRole("dialog");
  const warning = dialog.locator(".alert-warning");
  await expect(warning).toContainText("Version 1 arrived by WhatsApp.");
  await expect(warning).toContainText("Neha Iyer sent it");
  await expect(warning.getByRole("link", { name: "Open version 1" })).toHaveAttribute(
    "href",
    `/api/tasks/${t.key}/files/${row.id}`,
  );
  await expect(dialog.getByRole("button", { name: "Send to client" })).toBeEnabled();
  await shot(page, "S134", "warning");
});

test("Send to client does not warn for a version added in the app", async ({ page }) => {
  const a = await agency();
  const t = await newTask(a, a.neha);
  await addVersion(a.admin, t.key, {
    version: 1,
    of: "homepage-banner-copy-v1.pdf",
    by: a.admin,
    added: "2026-12-18T15:20:00Z",
  });

  await openAs(page, a.admin, `/tasks/${t.key}`);
  await page.getByRole("button", { name: "Send to client" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("version 1");
  await expect(dialog).not.toContainText("WhatsApp.");
  await expect(dialog.locator(".alert-warning")).toHaveCount(0);
});
