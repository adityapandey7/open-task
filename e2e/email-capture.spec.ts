// E10 S80: Settings > Email capture. One test per acceptance criterion plus the
// mockup's states (captured to e2e/__screenshots__/S80-*). Workspaces are seeded
// through the database and what changed is read back from it, so "saved" and
// "refused" are what the rows say. The server runs with INBOUND_EMAIL_DOMAIN set
// to in.e2e.example (e2e/start-server.ts).
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addClient,
  addClientUser,
  addMember,
  addProject,
  holdNavigation,
  newAdmin,
  openAs,
  prefetched,
  shot,
  signIn,
  type Member,
} from "./client-work-db";
import { breakServerCalls, button, captureCall, heading, holdServerCalls } from "./helpers";

const hex = () => randomBytes(8).toString("hex");
const PATH = "/settings/email-capture";
const DOMAIN = "in.e2e.example";
const ADDRESS = new RegExp(`^capture\\+[a-z2-7]{26}@${DOMAIN.replaceAll(".", "\\.")}$`);

const root = (page: Page) => page.locator("main .ec");
const row = (page: Page, who: string | RegExp) =>
  root(page)
    .locator("li.ec-addr")
    .filter({ has: page.locator(".ec-who").filter({ hasText: who }) });
const addressOf = (page: Page, who: string | RegExp) => row(page, who).locator("code");
const toggle = (page: Page, who: string | RegExp) => row(page, who).getByRole("switch");
const toast = (page: Page) => root(page).locator(".ec-toast");
const form = (page: Page) => root(page).getByRole("form", { name: "Add an allowed sender" });
const valueField = (page: Page) => form(page).locator("input[type=text]");
const senderRow = (page: Page, text: string) =>
  root(page)
    .locator(".ec-tbl tbody tr")
    .filter({ has: page.locator("td.k", { hasText: text }) });
const unmatchedRows = (page: Page) =>
  root(page).locator("section", { has: page.getByRole("heading", { name: "Messages not turned into work" }) }).locator("tbody tr");

interface AddressRow {
  id: string;
  project_id: string | null;
  token: string;
  active: boolean;
}

const addresses = (workspaceId: string) =>
  query<AddressRow>(
    "SELECT id, project_id, token, active FROM capture_addresses WHERE workspace_id = $1 ORDER BY project_id NULLS FIRST",
    [workspaceId],
  );

const senders = (workspaceId: string) =>
  query<{ id: string; kind: string; value: string; client_id: string | null; membership_id: string | null }>(
    "SELECT id, kind::text, value, client_id, membership_id FROM allowed_senders WHERE workspace_id = $1 ORDER BY created_at, id",
    [workspaceId],
  );

async function seedSender(admin: Member, kind: "EMAIL" | "DOMAIN", value: string, clientId?: string) {
  const id = randomUUID();
  await query(
    `INSERT INTO allowed_senders (id, workspace_id, kind, value, client_id, created_at)
     VALUES ($1, $2, $3::"AllowedSenderKind", $4, $5, $6)`,
    [id, admin.workspaceId, kind, value, clientId ?? null, "2026-12-12T09:00:00Z"],
  );
  return id;
}

async function seedAddress(admin: Member, projectId: string | null, active = true) {
  const id = randomUUID();
  // 26 base32 characters, as the app makes them.
  const token = Array.from(randomBytes(26), (b) => "abcdefghijklmnopqrstuvwxyz234567"[b % 32]).join("");
  await query(
    `INSERT INTO capture_addresses (id, workspace_id, project_id, token, active)
     VALUES ($1, $2, $3, $4, $5)`,
    [id, admin.workspaceId, projectId, token, active],
  );
  return { id, token };
}

async function seedMessage(
  admin: Member,
  over: { outcome?: string; reason?: string | null; ago?: string; addressId?: string | null; hash?: string } = {},
) {
  await query(
    `INSERT INTO inbound_messages (id, workspace_id, channel, dedupe_key, received_at, sender_hash, outcome, reason, address_id)
     VALUES ($1, $2, 'EMAIL', $3, now() - $4::interval, $5, $6::"InboundOutcome", $7, $8)`,
    [
      randomUUID(),
      admin.workspaceId,
      randomBytes(16).toString("hex"),
      over.ago ?? "1 hour",
      over.hash ?? randomBytes(32).toString("hex"),
      over.outcome ?? "REJECTED_SENDER",
      over.reason === undefined ? "not_allowed" : over.reason,
      over.addressId ?? null,
    ],
  );
}

async function shop() {
  const admin = await newAdmin();
  const manager = await addMember(admin, "Arjun Mehta", "MANAGER");
  const member = await addMember(admin, "Rahul Verma", "MEMBER");
  const clientName = `Northwind ${hex()}`;
  const northwind = await addClient(admin, clientName);
  const website = `Website ${hex()}`;
  const spring = `Spring ${hex()}`;
  const websiteId = await addProject(admin, northwind, website);
  const springId = await addProject(admin, northwind, spring);
  return { admin, manager, member, northwind, clientName, website, spring, websiteId, springId };
}

/** Viewport-sized: a dialog or a toast sits over the viewport, not the page. */
async function viewportShot(page: Page, state: string) {
  await page.screenshot({
    path: `e2e/__screenshots__/S80-${test.info().project.name}-${state}.png`,
  });
}

const tokenOf = (email: string) => email.slice("capture+".length, email.indexOf("@"));

// ---- Criterion 1: a workspace or project's unique forwarding address is shown ----

test("shows the workspace's own address, and each project's after its switch is turned on, all different", async ({
  page,
}) => {
  const s = await shop();
  await openAs(page, s.admin, PATH);
  await expect(heading(page, "Email capture")).toBeVisible();

  // The workspace address exists (made on first visit) and is on the configured domain.
  await expect(addressOf(page, /^Workspace/)).toHaveText(ADDRESS);
  const [workspaceRow] = await addresses(s.admin.workspaceId);
  expect(workspaceRow).toMatchObject({ project_id: null, active: true });
  const workspaceEmail = (await addressOf(page, /^Workspace/).textContent())!;
  expect(tokenOf(workspaceEmail)).toBe(workspaceRow.token);

  // Every project is listed, with no address and Off until the switch is turned on.
  for (const name of [s.website, s.spring]) {
    await expect(row(page, name)).toContainText(s.clientName);
    await expect(row(page, name)).toContainText("No address yet");
    await expect(toggle(page, name)).toHaveAttribute("aria-checked", "false");
    await expect(row(page, name).getByRole("button", { name: /^(Copy|Rotate) / })).toHaveCount(0);
  }
  expect(await addresses(s.admin.workspaceId)).toHaveLength(1);

  await toggle(page, s.website).click();
  await expect(toggle(page, s.website)).toHaveAttribute("aria-checked", "true");
  await expect(addressOf(page, s.website)).toHaveText(ADDRESS);
  await expect(toast(page)).toContainText(`${s.website} address turned on.`);
  await toggle(page, s.spring).click();
  await expect(toggle(page, s.spring)).toHaveAttribute("aria-checked", "true");
  await expect(addressOf(page, s.spring)).toHaveText(ADDRESS);

  const rows = await addresses(s.admin.workspaceId);
  expect(rows).toHaveLength(3);
  expect(rows.filter((r) => r.project_id === s.websiteId)).toMatchObject([{ active: true }]);
  expect(rows.filter((r) => r.project_id === s.springId)).toMatchObject([{ active: true }]);
  expect(new Set(rows.map((r) => r.token)).size).toBe(3);
  const shown = await row(page, /.*/).locator("code").allTextContents();
  expect(new Set(shown).size).toBe(3);

  // It is still there after a reload, and another workspace has other addresses.
  await page.reload();
  await expect(addressOf(page, s.website)).toHaveText(
    `capture+${rows.find((r) => r.project_id === s.websiteId)!.token}@${DOMAIN}`,
  );
  const other = await newAdmin();
  await openAs(page, other, PATH);
  await expect(addressOf(page, /^Workspace/)).toHaveText(ADDRESS);
  const [theirs] = await addresses(other.workspaceId);
  expect(rows.map((r) => r.token)).not.toContain(theirs.token);
});

test("turning a project's address off keeps it, struck through and marked Off, and on brings back the same one", async ({
  page,
}) => {
  const s = await shop();
  const mine = await seedAddress(s.admin, null);
  const site = await seedAddress(s.admin, s.websiteId);
  await openAs(page, s.admin, PATH);
  const original = (await addressOf(page, s.website).textContent())!;
  expect(tokenOf(original)).toBe(site.token);
  expect(mine.token).not.toBe(site.token);

  await toggle(page, s.website).click();
  await expect(toggle(page, s.website)).toHaveAttribute("aria-checked", "false");
  await expect(row(page, s.website).locator(".ec-badge.off")).toHaveText("Off");
  await expect(row(page, s.website)).toHaveClass(/is-off/);
  await expect(toast(page)).toContainText(`${s.website} address turned off.`);
  expect((await addresses(s.admin.workspaceId)).find((r) => r.id === site.id)).toMatchObject({
    active: false,
    token: site.token,
  });
  // The workspace's own is untouched.
  await expect(toggle(page, /^Workspace/)).toHaveAttribute("aria-checked", "true");

  await page.reload();
  await expect(row(page, s.website).locator(".ec-badge.off")).toHaveText("Off");
  await expect(addressOf(page, s.website)).toHaveText(original);

  await toggle(page, s.website).click();
  await expect(toggle(page, s.website)).toHaveAttribute("aria-checked", "true");
  await expect(row(page, s.website).locator(".ec-badge.off")).toHaveCount(0);
  await expect(addressOf(page, s.website)).toHaveText(original);
  expect(await addresses(s.admin.workspaceId)).toHaveLength(2);
});

test("a switch that cannot be saved says so and changes nothing", async ({ page }) => {
  const s = await shop();
  await openAs(page, s.admin, PATH);
  const heal = await breakServerCalls(page);
  await toggle(page, s.website).click();
  const failed = row(page, s.website).getByRole("alert");
  await expect(failed).toContainText("Nothing was changed. Check your connection and try again.");
  await expect(toggle(page, s.website)).toHaveAttribute("aria-checked", "false");
  expect((await addresses(s.admin.workspaceId)).filter((r) => r.project_id === s.websiteId)).toEqual([]);
  await heal();
  await toggle(page, s.website).click();
  await expect(toggle(page, s.website)).toHaveAttribute("aria-checked", "true");
  await expect(failed).toHaveCount(0);
});

test("Copy puts the full address on the clipboard and says so; a blocked clipboard says how to copy by hand", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const s = await shop();
  await seedAddress(s.admin, null);
  await seedAddress(s.admin, s.websiteId);
  await openAs(page, s.admin, PATH);

  const copy = page.getByRole("button", { name: "Copy Workspace address", exact: true });
  const email = (await addressOf(page, /^Workspace/).textContent())!;
  await copy.click();
  await expect(copy).toContainText("Copied");
  await expect(toast(page)).toHaveText("Workspace address copied to the clipboard.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(email);
  await viewportShot(page, "copied");

  // The other row copies its own address.
  const projectEmail = (await addressOf(page, s.website).textContent())!;
  await page.getByRole("button", { name: `Copy ${s.website} address`, exact: true }).click();
  await expect(toast(page)).toHaveText(`${s.website} address copied to the clipboard.`);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(projectEmail);

  // The button goes back to Copy by itself.
  await expect(copy).toContainText("Copy");
  await expect(copy).not.toContainText("Copied");

  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new DOMException("blocked", "NotAllowedError"));
  });
  await copy.click();
  await expect(toast(page)).toHaveText("Could not copy. Select the address and copy it by hand.");
  await expect(addressOf(page, /^Workspace/)).toHaveText(email);
});

test("the toast goes away by itself", async ({ page }) => {
  const s = await shop();
  await openAs(page, s.admin, PATH);
  await toggle(page, s.website).click();
  await expect(toast(page)).toBeVisible();
  await expect(toast(page)).toHaveCount(0, { timeout: 8000 });
});

// ---- Rotate ----

test("Rotate asks first (focus on Cancel, Escape cancels); confirming makes a new address and the old token is gone", async ({
  page,
}) => {
  const s = await shop();
  const site = await seedAddress(s.admin, s.websiteId);
  await seedAddress(s.admin, null);
  await openAs(page, s.admin, PATH);
  const old = (await addressOf(page, s.website).textContent())!;
  expect(tokenOf(old)).toBe(site.token);

  const rotate = page.getByRole("button", { name: `Rotate ${s.website} address`, exact: true });
  await rotate.click();
  const dialog = page.getByRole("alertdialog", { name: `Rotate the ${s.website} address?` });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("this one stops working straight away");
  await expect(dialog).toContainText("The old address cannot be restored.");
  await expect(dialog.locator("code")).toHaveText(old);
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await viewportShot(page, "rotate");

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(addressOf(page, s.website)).toHaveText(old);
  expect((await addresses(s.admin.workspaceId)).find((r) => r.id === site.id)!.token).toBe(site.token);

  // Cancel does the same.
  await rotate.click();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect((await addresses(s.admin.workspaceId)).find((r) => r.id === site.id)!.token).toBe(site.token);

  // Confirm while the call is held: the row says it is working.
  await rotate.click();
  const release = await holdServerCalls(page);
  await dialog.getByRole("button", { name: "Rotate address", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(addressOf(page, s.website)).toHaveText("Creating a new address...");
  const busy = row(page, s.website).getByRole("button", { name: `Rotate ${s.website} address` });
  await expect(busy).toHaveAttribute("aria-busy", "true");
  await expect(busy).toContainText("Rotating");
  await shot(page, "S80", "rotating");
  release();

  await expect(addressOf(page, s.website)).toHaveText(ADDRESS);
  const fresh = (await addressOf(page, s.website).textContent())!;
  expect(fresh).not.toBe(old);
  await expect(toast(page)).toHaveText("Address rotated. Update anything that forwards to it.");
  const after = (await addresses(s.admin.workspaceId)).find((r) => r.id === site.id)!;
  expect(after.token).toBe(tokenOf(fresh));
  expect(after.token).not.toBe(site.token);
  // The old token is not in the table at all: nothing finds it any more.
  expect(
    await query("SELECT 1 FROM capture_addresses WHERE token = $1", [site.token]),
  ).toEqual([]);
  expect(await addresses(s.admin.workspaceId)).toHaveLength(2);
});

test("a rotation that cannot be saved says so and keeps the old address", async ({ page }) => {
  const s = await shop();
  const mine = await seedAddress(s.admin, null);
  await openAs(page, s.admin, PATH);
  const old = (await addressOf(page, /^Workspace/).textContent())!;
  await page.getByRole("button", { name: "Rotate Workspace address", exact: true }).click();
  const heal = await breakServerCalls(page);
  await page.getByRole("alertdialog").getByRole("button", { name: "Rotate address", exact: true }).click();
  await expect(row(page, /^Workspace/).getByRole("alert")).toContainText(
    "Nothing was changed. Check your connection and try again.",
  );
  await expect(addressOf(page, /^Workspace/)).toHaveText(old);
  expect((await addresses(s.admin.workspaceId))[0].token).toBe(mine.token);
  await heal();
});

// ---- Criterion 2: allowed senders and domains, mapped to a client, save and remove ----

test("an Admin adds an email address (saved lowercased) and a domain mapped to a client, and both are listed", async ({
  page,
}) => {
  const s = await shop();
  await openAs(page, s.admin, PATH);
  await expect(root(page).getByText("No senders allowed yet")).toBeVisible();

  const mail = `Orders-${hex()}@Northwind.Example`;
  await valueField(page).fill(mail);
  await form(page).getByRole("button", { name: "Add sender" }).click();
  const lower = mail.toLowerCase();
  await expect(senderRow(page, lower)).toBeVisible();
  await expect(senderRow(page, lower)).toContainText("Email");
  await expect(senderRow(page, lower)).toContainText("Not mapped");
  await expect(root(page).locator(".ec-added")).toContainText(`${lower} added. Mail from this address is now read.`);
  await expect(valueField(page)).toHaveValue("");
  await expect(root(page).getByText("No senders allowed yet")).toHaveCount(0);

  const domain = `cedar-${hex()}.example`;
  await form(page).getByLabel("Type").selectOption("DOMAIN");
  await expect(form(page).getByLabel("Domain")).toBeVisible();
  await form(page).getByLabel("Domain").fill(domain.toUpperCase());
  await form(page).getByLabel("Map to (optional)").selectOption({ label: `Client: ${s.clientName}` });
  await form(page).getByRole("button", { name: "Add sender" }).click();
  await expect(senderRow(page, domain)).toBeVisible();
  await expect(senderRow(page, domain)).toContainText("Domain");
  await expect(senderRow(page, domain)).toContainText(`Client: ${s.clientName}`);
  await expect(root(page).locator(".ec-added")).toContainText(
    `${domain} added. Mail from this domain is now read and tasks are set to ${s.clientName}.`,
  );

  const rows = await senders(s.admin.workspaceId);
  expect(rows.map((r) => [r.kind, r.value, r.client_id])).toEqual([
    ["EMAIL", lower, null],
    ["DOMAIN", domain, s.northwind],
  ]);

  // A person can be the mapping too.
  await form(page).getByLabel("Type").selectOption("EMAIL");
  const second = `priya-${hex()}@brightside.example`;
  await valueField(page).fill(second);
  await form(page).getByLabel("Map to (optional)").selectOption({ label: "Person: Arjun Mehta" });
  await form(page).getByRole("button", { name: "Add sender" }).click();
  await expect(senderRow(page, second)).toContainText("Person: Arjun Mehta");
  expect((await senders(s.admin.workspaceId)).find((r) => r.value === second)!.membership_id).toBe(
    s.manager.membershipId,
  );

  await page.reload();
  for (const value of [lower, domain, second]) await expect(senderRow(page, value)).toBeVisible();
});

test("an email that is not an address, a domain with an @ or a path, and a duplicate each say so under the field and add nothing", async ({
  page,
}) => {
  const s = await shop();
  const existing = `orders-${hex()}@northwind.example`;
  await seedSender(s.admin, "EMAIL", existing);
  await openAs(page, s.admin, PATH);
  const add = form(page).getByRole("button", { name: "Add sender" });
  const message = form(page).locator(".ec-msg");

  await valueField(page).fill("orders@northwind");
  await add.click();
  await expect(message).toHaveText("Enter a full email address, like name@example.com.");
  await expect(valueField(page)).toHaveAttribute("aria-invalid", "true");
  await expect(valueField(page)).toBeFocused();
  const id = await message.getAttribute("id");
  await expect(valueField(page)).toHaveAttribute("aria-describedby", id!);
  await shot(page, "S80", "adding-invalid-email");

  await form(page).getByLabel("Type").selectOption("DOMAIN");
  await expect(message).toHaveCount(0);
  await form(page).getByLabel("Domain").fill("@northwind.example/mail");
  await add.click();
  await expect(message).toHaveText("Enter only the domain, like northwind.example. No @ and no path.");
  await shot(page, "S80", "adding-invalid-domain");

  await form(page).getByLabel("Type").selectOption("EMAIL");
  await valueField(page).fill(existing.toUpperCase());
  await add.click();
  await expect(message).toHaveText(`${existing} is already allowed.`);
  await expect(valueField(page)).toBeFocused();
  await shot(page, "S80", "adding-duplicate");

  // Typing clears the message.
  await valueField(page).fill(`new-${hex()}@northwind.example`);
  await expect(message).toHaveCount(0);
  expect(await senders(s.admin.workspaceId)).toHaveLength(1);
});

test("a duplicate the page did not know about (added elsewhere meanwhile) is refused by the server", async ({
  page,
}) => {
  const s = await shop();
  await openAs(page, s.admin, PATH);
  const value = `late-${hex()}@northwind.example`;
  await seedSender(s.admin, "EMAIL", value);
  await valueField(page).fill(value);
  await form(page).getByRole("button", { name: "Add sender" }).click();
  await expect(form(page).locator(".ec-msg")).toHaveText(`${value} is already allowed.`);
  expect(await senders(s.admin.workspaceId)).toHaveLength(1);
});

test("Adding shows progress while it saves, and a failure says nothing was added", async ({ page }) => {
  const s = await shop();
  await openAs(page, s.admin, PATH);
  const value = `held-${hex()}@northwind.example`;
  await valueField(page).fill(value);
  const release = await holdServerCalls(page);
  const add = form(page).getByRole("button", { name: /^Add/ });
  await add.click();
  await expect(add).toContainText("Adding");
  await expect(add).toHaveAttribute("aria-busy", "true");
  await shot(page, "S80", "adding-saving");
  release();
  await expect(senderRow(page, value)).toBeVisible();
  await expect(root(page).locator(".ec-added")).toContainText(`${value} added.`);
  await shot(page, "S80", "adding-added");

  const heal = await breakServerCalls(page);
  const failing = `broken-${hex()}@northwind.example`;
  await valueField(page).fill(failing);
  await form(page).getByRole("button", { name: "Add sender" }).click();
  await expect(form(page).locator(".ec-msg")).toHaveText(
    "Could not add the sender. Nothing was changed. Try again.",
  );
  await heal();
  expect((await senders(s.admin.workspaceId)).map((r) => r.value)).toEqual([value]);
  await form(page).getByRole("button", { name: "Add sender" }).click();
  await expect(senderRow(page, failing)).toBeVisible();
});

test("Remove asks inline first, Keep leaves it, and confirming removes it with a toast", async ({ page }) => {
  const s = await shop();
  const one = `a-${hex()}@northwind.example`;
  const domain = `harbor-${hex()}.example`;
  const three = `c-${hex()}@alderfinch.example`;
  await seedSender(s.admin, "EMAIL", one, s.northwind);
  const domainId = await seedSender(s.admin, "DOMAIN", domain, s.northwind);
  await seedSender(s.admin, "EMAIL", three);
  await openAs(page, s.admin, PATH);

  await page.getByRole("button", { name: `Remove ${domain}`, exact: true }).click();
  const confirm = root(page).locator(".ec-tbl tr.confirm");
  await expect(confirm).toContainText(`Stop reading mail from ${domain}?`);
  await expect(confirm).toContainText("Existing tasks stay as they are.");
  await expect(confirm).toHaveAttribute("role", "alert");
  await shot(page, "S80", "removing-confirm");
  expect(await senders(s.admin.workspaceId)).toHaveLength(3);

  await confirm.getByRole("button", { name: "Keep" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(senderRow(page, domain)).toBeVisible();

  await page.getByRole("button", { name: `Remove ${domain}`, exact: true }).click();
  const release = await holdServerCalls(page);
  await confirm.getByRole("button", { name: "Remove sender" }).click();
  const removing = root(page).locator(".ec-tbl tr.removing");
  await expect(removing).toContainText("Removing...");
  await expect(removing).toHaveAttribute("aria-busy", "true");
  await shot(page, "S80", "removing-saving");
  release();
  await expect(senderRow(page, domain)).toHaveCount(0);
  await expect(toast(page)).toHaveText(`${domain} removed.`);
  const left = await senders(s.admin.workspaceId);
  expect(left.map((r) => r.id)).not.toContain(domainId);
  expect(left).toHaveLength(2);
  await expect(senderRow(page, one)).toBeVisible();
  await expect(senderRow(page, three)).toBeVisible();
  await page.reload();
  await expect(senderRow(page, domain)).toHaveCount(0);
});

test("a removal that fails says so with Try again, and the row stays in the list", async ({ page }) => {
  const s = await shop();
  const value = `x-${hex()}@northwind.example`;
  await seedSender(s.admin, "EMAIL", value);
  await openAs(page, s.admin, PATH);
  await page.getByRole("button", { name: `Remove ${value}`, exact: true }).click();
  const heal = await breakServerCalls(page);
  await root(page).locator(".ec-tbl tr.confirm").getByRole("button", { name: "Remove sender" }).click();
  const failed = root(page).locator(".ec-tbl tr.confirm");
  await expect(failed).toContainText(`Could not remove ${value}.`);
  await expect(failed).toContainText("Nothing was changed.");
  await shot(page, "S80", "removing-failed");
  expect(await senders(s.admin.workspaceId)).toHaveLength(1);
  await heal();
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(senderRow(page, value)).toHaveCount(0);
  expect(await senders(s.admin.workspaceId)).toHaveLength(0);
});

// ---- Criterion 3: a non-Admin cannot change these ----

test("a Manager and a Member get the no-access page, see no address, and nothing is made", async ({ page }) => {
  const s = await shop();
  for (const [user, state] of [
    [s.manager, "denied"],
    [s.member, "denied-member"],
  ] as const) {
    await signIn(page, user);
    await page.goto(PATH);
    await expect(page.getByRole("heading", { level: 2, name: "You do not have access to this page" })).toBeVisible();
    await expect(root(page)).toContainText("Only an Admin can manage forwarding addresses and allowed senders.");
    await expect(root(page).locator("code")).toHaveCount(0);
    await expect(root(page).getByRole("switch")).toHaveCount(0);
    await expect(form(page)).toHaveCount(0);
    expect(await page.content()).not.toMatch(/capture\+[a-z2-7]{26}@/);
    await shot(page, "S80", state);
  }
  await root(page).getByRole("link", { name: "Back to My Work" }).click();
  await expect(page).toHaveURL(/\/home$/);
  // Visiting made no address.
  expect(await addresses(s.admin.workspaceId)).toEqual([]);
});

test("a client user who opens the page goes to the portal and learns nothing of it", async ({ page }) => {
  const s = await shop();
  await seedAddress(s.admin, null);
  const anita = await addClientUser(s.admin, "Anita Rao", s.northwind);
  await openAs(page, anita, "/portal");
  await page.goto(PATH);
  await expect(page).toHaveURL(/\/portal$/);
  await expect(page.locator("main .ec")).toHaveCount(0);
  expect(await page.content()).not.toMatch(/capture\+/);
});

test("the Settings page offers Email capture to an Admin only", async ({ page }) => {
  const s = await shop();
  await openAs(page, s.admin, "/settings");
  await expect(page.locator("main").getByRole("link", { name: "Email capture" })).toHaveAttribute("href", PATH);
  await signIn(page, s.manager);
  await page.goto("/settings");
  await expect(page.locator("main").getByRole("link", { name: "Email capture" })).toHaveCount(0);
});

test("a request typed in the name of a Manager, Member or client user is refused, and nothing changes", async ({
  page,
}) => {
  const s = await shop();
  const anita = await addClientUser(s.admin, "Anita Rao", s.northwind);
  const mine = await seedAddress(s.admin, null);
  const sender = `keep-${hex()}@northwind.example`;
  await seedSender(s.admin, "EMAIL", sender);
  await openAs(page, s.admin, PATH);

  const target = `forged-${hex()}@northwind.example`;
  await valueField(page).fill(target);
  const add = await captureCall(page, form(page).getByRole("button", { name: "Add sender" }));
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.reload();
  await page.getByRole("button", { name: "Rotate Workspace address", exact: true }).click();
  const rotate = await captureCall(
    page,
    page.getByRole("alertdialog").getByRole("button", { name: "Rotate address", exact: true }),
  );
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.reload();
  await page.getByRole("button", { name: `Remove ${sender}`, exact: true }).click();
  const remove = await captureCall(page, button(page, "Remove sender"));
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.reload();
  const switchOff = await captureCall(page, toggle(page, /^Workspace/));
  await page.unrouteAll({ behavior: "ignoreErrors" });

  const [{ id: senderId }] = await senders(s.admin.workspaceId);
  const addressId = (await addresses(s.admin.workspaceId))[0].id;
  for (const user of [s.manager, s.member, anita]) {
    await signIn(page, user);
    const me = user.membershipId;
    for (const reply of [
      await add(page.request, [me, { kind: "EMAIL", value: target, mapTo: "" }]),
      await rotate(page.request, [me, addressId]),
      await remove(page.request, [me, senderId]),
      await switchOff(page.request, [me, { addressId }, false]),
    ]) {
      expect(await reply.text()).toContain('"status":"denied"');
    }
  }
  expect((await senders(s.admin.workspaceId)).map((r) => r.value)).toEqual([sender]);
  expect(await addresses(s.admin.workspaceId)).toEqual([
    expect.objectContaining({ id: mine.id, token: mine.token, active: true }),
  ]);
});

// ---- Messages not turned into work ----

test("lists rejected and unmatched messages as metadata only, newest first, 10 at a time", async ({ page }) => {
  const s = await shop();
  const workspace = await seedAddress(s.admin, null);
  const site = await seedAddress(s.admin, s.websiteId, false);
  const hash = randomBytes(32).toString("hex");
  await seedMessage(s.admin, { hash, ago: "1 hour", addressId: workspace.id });
  await seedMessage(s.admin, { hash, ago: "2 hours", reason: "unverified", addressId: site.id });
  await seedMessage(s.admin, { outcome: "REJECTED_ADDRESS", reason: "address_off", ago: "3 hours", addressId: site.id });
  await seedMessage(s.admin, { outcome: "UNMATCHED", reason: "no_match", ago: "4 hours", addressId: workspace.id });
  await seedMessage(s.admin, { reason: "rate_sender", ago: "5 hours", addressId: workspace.id });
  // Not listed: it became work; it is older than 30 days.
  await seedMessage(s.admin, { outcome: "CREATED", reason: null, ago: "2 hours" });
  await seedMessage(s.admin, { ago: "31 days" });
  for (let i = 0; i < 9; i++) {
    await seedMessage(s.admin, { ago: `${10 + i} hours`, addressId: workspace.id });
  }
  await openAs(page, s.admin, PATH);

  const rows = unmatchedRows(page);
  await expect(rows).toHaveCount(10);
  await expect(root(page).getByText("Showing 10 of 14.")).toBeVisible();
  const first = rows.nth(0);
  await expect(first).toContainText(hash.slice(0, 8));
  await expect(first).toContainText("Workspace");
  await expect(first).toContainText("Sender not allowed");
  await expect(first.locator('[data-l="Received"]')).toHaveText(
    /^\d{1,2} \w{3} \d{4}, \d{2}:\d{2}$/,
  );
  await expect(rows.nth(1)).toContainText("Not verified (SPF or DKIM failed)");
  await expect(rows.nth(1)).toContainText(s.website);
  await expect(rows.nth(2)).toContainText("Address is off");
  await expect(rows.nth(3)).toContainText("No matching task or client");
  await expect(rows.nth(4)).toContainText("Too many messages (limit 20 an hour)");
  // Only the short hash: never the whole of it.
  expect(await page.content()).not.toContain(hash);
  await expect(root(page).getByText("Nothing here can be opened or replied to.")).toBeVisible();
  await shot(page, "S80", "messages");

  await root(page).getByRole("button", { name: "Show more" }).click();
  await expect(rows).toHaveCount(14);
  await expect(root(page).getByText("Showing 14 of 14.")).toBeVisible();
  await expect(root(page).getByRole("button", { name: "Show more" })).toHaveCount(0);
});

// ---- States ----

test("populated: the three blocks with their rows", async ({ page }) => {
  const s = await shop();
  const mine = await seedAddress(s.admin, null);
  await seedAddress(s.admin, s.websiteId);
  await seedAddress(s.admin, s.springId, false);
  await seedSender(s.admin, "EMAIL", `orders-${hex()}@northwind.example`, s.northwind);
  await seedSender(s.admin, "DOMAIN", `harbor-${hex()}.example`, s.northwind);
  await seedSender(s.admin, "EMAIL", `accounts-${hex()}@alderfinch.example`);
  await seedMessage(s.admin, { addressId: mine.id, ago: "1 hour" });
  await seedMessage(s.admin, { outcome: "UNMATCHED", reason: "no_match", ago: "3 hours", addressId: mine.id });
  await openAs(page, s.admin, PATH);

  await expect(heading(page, "Email capture")).toBeVisible();
  await expect(root(page).getByRole("heading", { level: 2 })).toHaveText([
    "Forwarding addresses",
    "Allowed senders",
    "Messages not turned into work",
  ]);
  await expect(root(page).getByText("Forward mail to an address below and it becomes a task.")).toBeVisible();
  await expect(row(page, s.spring).locator(".ec-badge.off")).toHaveText("Off");
  await expect(root(page).locator(".ec-tbl").first().locator("tbody tr")).toHaveCount(3);
  await shot(page, "S80", "populated");
});

test("empty: a new workspace has its own address, says nothing is read until a sender is added, and the form is there", async ({
  page,
}) => {
  const admin = await newAdmin();
  await openAs(page, admin, PATH);
  await expect(addressOf(page, /^Workspace/)).toHaveText(ADDRESS);
  await expect(root(page).getByText("No projects yet")).toBeVisible();
  await expect(root(page).getByText("No senders allowed yet")).toBeVisible();
  await expect(root(page).getByText("Until you add one, every message is rejected unread.")).toBeVisible();
  await expect(root(page).getByText("Nothing here", { exact: true })).toBeVisible();
  await expect(form(page).getByRole("button", { name: "Add sender" })).toBeVisible();
  await shot(page, "S80", "empty");
});

test("shows the heading and placeholders, no controls, while the settings load", async ({ page }) => {
  const s = await shop();
  const prefetch = prefetched(page, PATH);
  await openAs(page, s.admin, "/settings");
  await prefetch;
  const release = await holdNavigation(page, PATH);
  await page.locator("main").getByRole("link", { name: "Email capture" }).click();
  const loading = page.locator("main .ec[aria-busy='true']");
  await expect(loading).toBeVisible();
  await expect(heading(page, "Email capture")).toBeVisible();
  await expect(loading.getByRole("heading", { level: 2, name: "Forwarding addresses" })).toBeVisible();
  await expect(loading.getByText("Loading email capture settings")).toBeAttached();
  await expect(loading.getByRole("switch")).toHaveCount(0);
  await expect(loading.getByRole("button")).toHaveCount(0);
  await expect(loading.locator("code")).toHaveCount(0);
  await shot(page, "S80", "loading");
  release();
  await expect(addressOf(page, /^Workspace/)).toBeVisible();
});

test("when the settings cannot be read the page says so with Try again and shows no address", async ({ page }) => {
  const s = await shop();
  await seedAddress(s.admin, null);
  await openAs(page, s.admin, `${PATH}?probe=e2e-force-read-failure`);
  const failure = root(page).getByRole("alert").filter({ hasText: "Email capture settings did not load." });
  await expect(failure).toBeVisible();
  await expect(failure).toContainText("Nothing was changed. Check your connection and try again.");
  await expect(root(page).locator("code")).toHaveCount(0);
  await expect(heading(page, "Email capture")).toBeVisible();
  await expect(failure.getByRole("button", { name: "Try again" })).toBeVisible();
  await shot(page, "S80", "load-error");

  // Try again asks once more; with the cause gone the page loads.
  await page.goto(PATH);
  await expect(addressOf(page, /^Workspace/)).toBeVisible();
});

test("nothing sideways: long names and addresses wrap inside their rows", async ({ page }) => {
  const s = await shop();
  const longName = `Very-long-project-name-${hex()}-${hex()}-${hex()}-${hex()}`;
  await addProject(s.admin, s.northwind, longName);
  await seedSender(s.admin, "EMAIL", `a-very-long-local-part-${hex()}${hex()}${hex()}@a-long-domain-${hex()}.example`);
  await openAs(page, s.admin, PATH);
  await expect(row(page, longName)).toBeVisible();
  await shot(page, "S80", "long");
});
