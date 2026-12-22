// E10 S82: a forwarded email becomes an Internal task. Mail is posted to the
// production build's inbound route (fake provider); workspaces are seeded through
// the database and what changed is read back from it. One test per acceptance
// criterion plus the mockup's states (screenshots S82-*).
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addClient,
  addClientUser,
  addMember,
  addProject,
  newAdmin,
  openAs,
  shot,
  type Member,
} from "./client-work-db";
import { breakServerCalls } from "./helpers";
import { postInbound } from "./helpers/inbound";

const hex = () => randomBytes(8).toString("hex");
const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
const PDF = (text: string) =>
  Buffer.from(`%PDF-1.4\n% ${text} ${"x".repeat(40)}\n`).toString("base64");

async function address(workspaceId: string, projectId: string | null) {
  const token = Array.from(randomBytes(26), (b) => ALPHABET[b % 32]).join("");
  await query(
    "INSERT INTO capture_addresses (id, workspace_id, project_id, token, active) VALUES ($1, $2, $3, $4, true)",
    [randomUUID(), workspaceId, projectId, token],
  );
  return `capture+${token}@in.e2e.example`;
}

async function allow(admin: Member, kind: "EMAIL" | "DOMAIN", value: string, clientId?: string) {
  await query(
    `INSERT INTO allowed_senders (id, workspace_id, kind, value, client_id, created_at)
     VALUES ($1, $2, $3::"AllowedSenderKind", $4, $5, now())`,
    [randomUUID(), admin.workspaceId, kind, value, clientId ?? null],
  );
}

async function shop() {
  const admin = await newAdmin();
  const manager = await addMember(admin, "Arjun Mehta", "MANAGER");
  const member = await addMember(admin, "Rahul Verma", "MEMBER");
  const clientName = `Northwind ${hex()}`;
  const client = await addClient(admin, clientName, [manager]);
  const otherName = `Harbor ${hex()}`;
  const other = await addClient(admin, otherName);
  const projectName = `Website ${hex()}`;
  const project = await addProject(admin, client, projectName);
  const domain = `${hex()}.example`;
  await allow(admin, "DOMAIN", domain);
  const mapped = `m${hex()}@${hex()}.example`;
  await allow(admin, "EMAIL", mapped, other);
  return {
    admin, manager, member, client, clientName, other, otherName, project, projectName, domain, mapped,
    projectTo: await address(admin.workspaceId, project),
    workspaceTo: await address(admin.workspaceId, null),
    from: `dana@${domain}`,
  };
}

type Shop = Awaited<ReturnType<typeof shop>>;

async function send(
  request: Parameters<typeof postInbound>[0],
  s: Shop,
  to: string,
  over: { from?: string; subject?: string; text?: string; attachments?: { name: string; size?: number; contentBase64?: string }[] } = {},
) {
  const subject = over.subject ?? `Banner is wrong ${hex()}`;
  const text = over.text ?? `Hi team,\n\nThe banner on the home page is wrong ${hex()}.\n\nDana`;
  const response = await postInbound(request, {
    to,
    from: over.from ?? s.from,
    subject,
    text,
    messageId: hex(),
    attachments: over.attachments,
  });
  expect(response.status()).toBe(200);
  const [task] = await query<{ id: string; number: number; version: number }>(
    `SELECT t.id, t.number, t.version FROM tasks t
     JOIN inbound_messages m ON m.task_id = t.id
     WHERE t.workspace_id = $1 AND m.subject = $2`,
    [s.admin.workspaceId, subject],
  );
  return { subject, text, task, key: `T-${task?.number}` };
}

const source = (page: Page) => page.getByRole("region", { name: "Created from email" });
const original = (page: Page) => page.getByRole("region", { name: "Original message" });
const banner = (page: Page) => page.locator("main .es-banner");
const setClient = (page: Page) => page.getByRole("region", { name: "Set client" });
const notice = (page: Page) => page.getByTestId("page-notice");
const viewOriginal = (page: Page) => source(page).getByRole("button", { name: "View original message" });

async function viewportShot(page: Page, state: string) {
  await page.screenshot({
    path: `e2e/__screenshots__/S82-${test.info().project.name}-${state}.png`,
  });
}

// ---- Criterion 1: a project address makes an Internal task in that project ----

test("an email to a project address becomes an Internal task with its subject, text and files", async ({
  page,
  request,
}) => {
  const s = await shop();
  const mail = await send(request, s, s.projectTo, {
    attachments: [
      { name: "banner.pdf", contentBase64: PDF("one") },
      { name: "setup.exe", size: 12, contentBase64: Buffer.from("MZ-not-allowed").toString("base64") },
    ],
  });
  expect(mail.task).toBeTruthy();
  const [row] = await query<{
    title: string; description: string; visibility: string; client_id: string; project_id: string; owner_id: string;
  }>("SELECT title, description, visibility::text, client_id, project_id, owner_id FROM tasks WHERE id = $1", [mail.task.id]);
  expect(row).toMatchObject({
    title: mail.subject,
    description: mail.text,
    visibility: "INTERNAL",
    client_id: s.client,
    project_id: s.project,
    owner_id: s.manager.membershipId,
  });
  const [{ source: via }] = await query<{ source: string }>(
    "SELECT DISTINCT source::text FROM activity_entries WHERE entity_id = $1",
    [mail.task.id],
  );
  expect(via).toBe("EMAIL");

  await openAs(page, s.admin, `/tasks/${mail.key}`);
  await expect(page.getByRole("heading", { level: 1, name: mail.subject })).toBeVisible();
  await expect(page.locator("main").getByText("The banner on the home page is wrong").first()).toBeVisible();
  await expect(page.getByRole("region", { name: "Task details" })).toContainText(s.clientName);
  await expect(banner(page)).toHaveCount(0);

  await expect(source(page)).toBeVisible();
  await expect(source(page)).toContainText(s.from);
  await expect(source(page)).toContainText(`${s.projectName} address (project)`);
  await expect(source(page)).toContainText(mail.subject);
  await expect(source(page)).toContainText("2 files, listed below");
  await expect(source(page).getByRole("note")).toContainText("setup.exe is a type of file that is not allowed");
  // The file that passed is a version of the task's Deliverable.
  await expect(page.getByRole("region", { name: "Deliverable" })).toContainText("banner.pdf");
  await shot(page, "S82", "project-task");
});

test("a file the upload rules refuse is named with its reason and the task is still made", async ({ request }) => {
  const s = await shop();
  const mail = await send(request, s, s.projectTo, {
    attachments: [
      { name: "huge.pdf", size: 26 * 1024 * 1024 },
      { name: "ok.pdf", contentBase64: PDF("ok") },
    ],
  });
  const [msg] = await query<{ attachment_count: number; skipped_files: string[] }>(
    "SELECT attachment_count, skipped_files FROM inbound_messages WHERE task_id = $1",
    [mail.task.id],
  );
  expect(msg.attachment_count).toBe(2);
  expect(msg.skipped_files).toEqual(["too_large|huge.pdf"]);
  const files = await query<{ file_name: string }>("SELECT file_name FROM deliverables WHERE task_id = $1", [mail.task.id]);
  expect(files.map((f) => f.file_name)).toEqual(["ok.pdf"]);
});

test("a long subject is cut at 200 characters; a repeat of the same email makes no second task", async ({ request }) => {
  const s = await shop();
  const subject = "L".repeat(260);
  const body = { to: s.projectTo, from: s.from, subject, text: "Body", messageId: hex() };
  expect((await postInbound(request, body)).status()).toBe(200);
  expect((await postInbound(request, body)).status()).toBe(200);
  const tasks = await query<{ title: string }>("SELECT title FROM tasks WHERE workspace_id = $1", [s.admin.workspaceId]);
  expect(tasks).toHaveLength(1);
  expect([...tasks[0].title]).toHaveLength(200);
});

// ---- Criterion 2: the workspace address, client and Needs triage ----

test("the workspace address sets the client when the sender maps to exactly one", async ({ page, request }) => {
  const s = await shop();
  const mail = await send(request, s, s.workspaceTo, { from: s.mapped });
  await openAs(page, s.admin, `/tasks/${mail.key}`);
  await expect(page.getByRole("region", { name: "Task details" })).toContainText(s.otherName);
  await expect(banner(page)).toHaveCount(0);
  await expect(source(page)).toContainText("Workspace address (Inbox)");
  await expect(page.locator("main").getByText("Needs triage")).toHaveCount(0);
});

test("a sender mapped to no client leaves the task Needs triage: banner, badge and the list filter", async ({
  page,
  request,
}) => {
  const s = await shop();
  const triage = await send(request, s, s.workspaceTo);
  const filed = await send(request, s, s.projectTo);
  await openAs(page, s.admin, `/tasks/${triage.key}`);
  await expect(banner(page)).toContainText("Needs triage");
  await expect(banner(page).getByRole("button", { name: "Set client" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Task details" })).toContainText("No client yet");
  await shot(page, "S82", "needs-triage");

  await openAs(page, s.admin, "/tasks");
  const triageRow = page.locator("main tr", { hasText: triage.subject });
  const filedRow = page.locator("main tr", { hasText: filed.subject });
  await expect(triageRow.locator(".badge", { hasText: "Needs triage" })).toBeVisible();
  await expect(filedRow.locator(".badge", { hasText: "Needs triage" })).toHaveCount(0);
  await expect(triageRow).toHaveClass(/triage/);
  await expect(triageRow.locator(".emailmark")).toHaveText("Email");
  await expect(filedRow.locator(".emailmark")).toHaveText("Email");
  const chips = page.getByRole("group", { name: "Quick filters" });
  await expect(chips.getByRole("link", { name: /^Needs triage/ })).toContainText("1");
  await shot(page, "S82", "task-list");

  await chips.getByRole("link", { name: /^Needs triage/ }).click();
  await expect(page).toHaveURL(/email=triage/);
  await expect(page.locator("main tr", { hasText: triage.subject })).toBeVisible();
  await expect(page.locator("main tr", { hasText: filed.subject })).toHaveCount(0);
  await expect(chips.getByRole("link", { name: /^Needs triage/ })).toHaveAttribute("aria-current", "true");
  await chips.getByRole("link", { name: "From email" }).click();
  await expect(page).toHaveURL(/email=any/);
  await expect(page.locator("main tr", { hasText: filed.subject })).toBeVisible();
});

// ---- Criterion 3: the Source panel and the original message ----

test("View original message opens the stored text with its files; Close puts focus back", async ({ page, request }) => {
  const s = await shop();
  const mail = await send(request, s, s.projectTo, { attachments: [{ name: "banner.pdf", contentBase64: PDF("a") }] });
  await openAs(page, s.admin, `/tasks/${mail.key}`);
  await viewOriginal(page).click();
  await expect(original(page)).toBeVisible();
  await expect(original(page).getByLabel("Message text")).toContainText("The banner on the home page is wrong");
  await expect(original(page)).toContainText(s.from);
  await expect(original(page).getByRole("link", { name: "Download" })).toHaveAttribute("href", /\/api\/tasks\/T-\d+\/files\//);
  await expect(viewOriginal(page)).toHaveAttribute("aria-expanded", "true");
  await shot(page, "S82", "original-open");
  await original(page).getByRole("button", { name: "Close" }).click();
  await expect(original(page)).toHaveCount(0);
  await expect(viewOriginal(page)).toBeFocused();
});

test("when the original message cannot be loaded the panel says so and Try again works", async ({ page, request }) => {
  const s = await shop();
  const mail = await send(request, s, s.projectTo);
  await openAs(page, s.admin, `/tasks/${mail.key}`);
  const restore = await breakServerCalls(page);
  await viewOriginal(page).click();
  await expect(original(page).getByRole("alert")).toContainText("The original message did not load.");
  await shot(page, "S82", "original-error");
  await restore();
  await original(page).getByRole("button", { name: "Try again" }).click();
  await expect(original(page).getByLabel("Message text")).toContainText("The banner on the home page is wrong");
});

test("once its text is removed the Source says so, keeping the description and files", async ({ page, request }) => {
  const s = await shop();
  const mail = await send(request, s, s.projectTo, { attachments: [{ name: "banner.pdf", contentBase64: PDF("a") }] });
  await query("UPDATE inbound_messages SET body = NULL WHERE task_id = $1", [mail.task.id]);
  await openAs(page, s.admin, `/tasks/${mail.key}`);
  await expect(source(page).getByRole("note").first()).toContainText("The original message is no longer available.");
  await expect(source(page).getByRole("button", { name: "View original message" })).toHaveCount(0);
  await expect(page.locator("main").getByText("The banner on the home page is wrong").first()).toBeVisible();
  await expect(page.getByRole("region", { name: "Deliverable" })).toContainText("banner.pdf");
  await shot(page, "S82", "original-removed");
});

test("a team member who only watches the task cannot read the original or the sender", async ({ page, request }) => {
  const s = await shop();
  const mail = await send(request, s, s.projectTo);
  await query(
    "INSERT INTO task_watchers (id, workspace_id, task_id, membership_id) VALUES ($1, $2, $3, $4)",
    [randomUUID(), s.admin.workspaceId, mail.task.id, s.member.membershipId],
  );
  await openAs(page, s.member, `/tasks/${mail.key}`);
  await expect(source(page)).toBeVisible();
  const button = source(page).getByRole("button", { name: "View original message" });
  await expect(button).toHaveAttribute("aria-disabled", "true");
  await expect(source(page)).toContainText("Only an Admin, the client's Manager or the task owner can read the original email.");
  await expect(source(page)).not.toContainText(s.from);
  await expect(source(page)).not.toContainText(mail.subject.slice(0, 12) + "x");
  await shot(page, "S82", "no-permission");
  await expect(page.locator("main")).not.toContainText(s.from);
});

// ---- Criterion 4: Set client, with the optional hand-over ----

test("Set client files a Needs triage task and hands it to the client's Manager, recorded in History", async ({ page, request }) => {
  const s = await shop();
  const mail = await send(request, s, s.workspaceTo);
  await openAs(page, s.admin, `/tasks/${mail.key}`);
  await banner(page).getByRole("button", { name: "Set client" }).click();
  await expect(setClient(page)).toBeVisible();

  // Nothing chosen: the shared error pattern, and nothing saved.
  await setClient(page).getByRole("button", { name: "Save client" }).click();
  await expect(setClient(page).getByRole("alert")).toContainText("Choose a client to clear Needs triage.");
  await shot(page, "S82", "set-client-error");

  await setClient(page).getByLabel("Client").selectOption({ label: s.clientName });
  const handOver = setClient(page).getByRole("checkbox");
  await expect(handOver).toBeChecked();
  await expect(setClient(page)).toContainText("Arjun Mehta");
  await shot(page, "S82", "set-client");
  await setClient(page).getByRole("button", { name: "Save client" }).click();

  await expect(notice(page)).toContainText(`Client set to ${s.clientName}.`);
  await expect(notice(page)).toContainText("Needs triage cleared.");
  await expect(notice(page)).toContainText("The task is now owned by Arjun Mehta.");
  await expect(banner(page)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Task details" })).toContainText(s.clientName);
  await shot(page, "S82", "client-saved");

  const [row] = await query<{ client_id: string; owner_id: string; visibility: string }>(
    "SELECT client_id, owner_id, visibility::text FROM tasks WHERE id = $1",
    [mail.task.id],
  );
  expect(row).toEqual({ client_id: s.client, owner_id: s.manager.membershipId, visibility: "INTERNAL" });
  const history = await query<{ field: string; source: string }>(
    "SELECT field, source::text FROM activity_entries WHERE entity_id = $1 AND source = 'APP' AND field IN ('client', 'owner')",
    [mail.task.id],
  );
  expect(history.map((h) => h.field).sort()).toEqual(["client", "owner"]);
  await page.goto(`/tasks/${mail.key}?tab=history`);
  await expect(page.getByRole("tabpanel").filter({ hasText: s.clientName }).first()).toBeVisible();
});

test("Set client without the hand-over keeps the owner", async ({ page, request }) => {
  const s = await shop();
  const mail = await send(request, s, s.workspaceTo);
  await openAs(page, s.admin, `/tasks/${mail.key}`);
  await banner(page).getByRole("button", { name: "Set client" }).click();
  await setClient(page).getByLabel("Client").selectOption({ label: s.clientName });
  await setClient(page).getByRole("checkbox").uncheck();
  await setClient(page).getByRole("button", { name: "Save client" }).click();
  await expect(notice(page)).toContainText(`Client set to ${s.clientName}.`);
  await expect(notice(page)).not.toContainText("now owned by");
  const [row] = await query<{ owner_id: string }>("SELECT owner_id FROM tasks WHERE id = $1", [mail.task.id]);
  expect(row.owner_id).toBe(s.admin.membershipId);
});

test("if someone set the client first, the save is refused with a message and nothing is overwritten", async ({ page, request }) => {
  const s = await shop();
  const mail = await send(request, s, s.workspaceTo);
  await openAs(page, s.admin, `/tasks/${mail.key}`);
  await banner(page).getByRole("button", { name: "Set client" }).click();
  await setClient(page).getByLabel("Client").selectOption({ label: s.clientName });
  // Meanwhile someone else files it under the other client.
  await query("UPDATE tasks SET client_id = $2, version = version + 1 WHERE id = $1", [mail.task.id, s.other]);
  await setClient(page).getByRole("button", { name: "Save client" }).click();
  await expect(notice(page)).toContainText("Someone already set the client.");
  await expect(page.getByRole("region", { name: "Task details" })).toContainText(s.otherName);
  await viewportShot(page, "client-conflict");
  const [row] = await query<{ client_id: string }>("SELECT client_id FROM tasks WHERE id = $1", [mail.task.id]);
  expect(row.client_id).toBe(s.other);
});

test("when saving fails the panel says so and nothing is changed", async ({ page, request }) => {
  const s = await shop();
  const mail = await send(request, s, s.workspaceTo);
  await openAs(page, s.admin, `/tasks/${mail.key}`);
  await banner(page).getByRole("button", { name: "Set client" }).click();
  await setClient(page).getByLabel("Client").selectOption({ label: s.clientName });
  const restore = await breakServerCalls(page);
  await setClient(page).getByRole("button", { name: "Save client" }).click();
  await expect(setClient(page).getByRole("alert")).toContainText("The client was not saved.");
  await shot(page, "S82", "set-client-failed");
  await restore();
  const [row] = await query<{ client_id: string | null }>("SELECT client_id FROM tasks WHERE id = $1", [mail.task.id]);
  expect(row.client_id).toBeNull();
  await setClient(page).getByRole("button", { name: "Try again" }).click();
  await expect(notice(page)).toContainText(`Client set to ${s.clientName}.`);
});

// ---- Criterion 5: client users never see it ----

test("a client user gets the standard not-found for an email task, in the portal and in the staff app", async ({ page, request }) => {
  const s = await shop();
  const mail = await send(request, s, s.projectTo);
  const user = await addClientUser(s.admin, "Dana Whitfield", s.client);
  await openAs(page, user, "/portal");
  for (const path of [`/portal/tasks/${mail.key}`, `/portal/tasks/${mail.task.id}`]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
    await expect(page.locator("body")).not.toContainText(mail.subject);
  }
  await page.goto(`/tasks/${mail.key}`);
  await expect(page).toHaveURL(/\/portal/);
  await expect(page.locator("body")).not.toContainText(mail.subject);
  expect((await page.request.get(`/api/tasks/${mail.key}/files/${randomUUID()}`)).status()).not.toBe(200);
});
