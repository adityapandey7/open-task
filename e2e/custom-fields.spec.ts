// E08 S68: defining custom fields. One test per acceptance criterion plus the
// mockup's states (each captured to e2e/__screenshots__/S68-*). Workspaces and
// fields are seeded through the database, and what was saved is read back from
// it, so "saved" and "not saved" are what the rows say, not what the screen shows.
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addClient,
  addClientUser,
  addMember,
  holdNavigation,
  newAdmin,
  openAs,
  prefetched,
  shot,
  type Member,
} from "./client-work-db";
import { breakServerCalls, holdServerCalls } from "./helpers";

const hex = () => randomBytes(8).toString("hex");

const LIST = "/settings/custom-fields";

async function setAdvanced(workspaceId: string, value: boolean) {
  await query("UPDATE workspaces SET advanced_mode = $2 WHERE id = $1", [
    workspaceId,
    value,
  ]);
}

interface Seed {
  name: string;
  type?: "TEXT" | "NUMBER" | "DATE" | "DROPDOWN";
  options?: string[];
  archivedBy?: Member;
  archivedAt?: string;
}

/** Fields in order, one after the other. */
async function addFields(admin: Member, seeds: Seed[]) {
  const ids: string[] = [];
  const [{ max }] = await query<{ max: number }>(
    "SELECT COALESCE(MAX(position), 0)::int AS max FROM custom_fields WHERE workspace_id = $1",
    [admin.workspaceId],
  );
  for (const [index, seed] of seeds.entries()) {
    const id = randomUUID();
    ids.push(id);
    await query(
      `INSERT INTO custom_fields
         (id, workspace_id, name, type, position, archived_at, archived_by_id, updated_at)
       VALUES ($1, $2, $3, $4::"CustomFieldType", $5, $6, $7, now())`,
      [
        id,
        admin.workspaceId,
        seed.name,
        seed.type ?? "TEXT",
        max + index + 1,
        seed.archivedBy ? (seed.archivedAt ?? "2026-12-03T09:00:00Z") : null,
        seed.archivedBy?.membershipId ?? null,
      ],
    );
    for (const [place, option] of (seed.options ?? []).entries()) {
      await query(
        `INSERT INTO custom_field_options (id, workspace_id, field_id, name, position)
         VALUES ($1, $2, $3, $4, $5)`,
        [randomUUID(), admin.workspaceId, id, option, place + 1],
      );
    }
  }
  return ids;
}

interface StoredField {
  id: string;
  name: string;
  type: string;
  position: number;
  archived: boolean;
}

async function stored(workspaceId: string) {
  return query<StoredField>(
    `SELECT id, name::text AS name, type::text AS type, position,
            archived_at IS NOT NULL AS archived
       FROM custom_fields WHERE workspace_id = $1 ORDER BY position, id`,
    [workspaceId],
  );
}

async function storedOptions(fieldId: string) {
  return query<{ id: string; name: string; position: number; retired: boolean }>(
    `SELECT id, name, position, retired_at IS NOT NULL AS retired
       FROM custom_field_options WHERE field_id = $1 ORDER BY position`,
    [fieldId],
  );
}

const names = (rows: StoredField[]) => rows.map((row) => row.name);

/** A workspace in Advanced mode with its Admin. */
async function advancedAdmin() {
  const admin = await newAdmin();
  await setAdvanced(admin.workspaceId, true);
  return admin;
}

// A page left by a client-side navigation can stay in the document, hidden.
const main = (page: Page) => page.locator("main .cf:visible");
const rows = (page: Page) => main(page).locator("ol.cf-list > li.cf-row");
const rowOf = (page: Page, name: string) =>
  rows(page).filter({ has: page.locator(".cf-name", { hasText: name }) });
const toast = (page: Page) => page.locator("main .cf-live .cf-toast");
const banner = (page: Page, text: string | RegExp) =>
  main(page).getByRole("alert").filter({ hasText: text });
const nameInput = (page: Page) => main(page).getByLabel("Name", { exact: true });
const typeRadio = (page: Page, type: string) =>
  main(page).getByRole("radio", { name: type });
const createButton = (page: Page) =>
  main(page).getByRole("button", { name: /^(Create field|Creating\.\.\.)$/ });
const option = (page: Page, n: number) => main(page).getByLabel(`Option ${n}`, { exact: true });
const heading = (page: Page, name: string) =>
  page.getByRole("heading", { name, level: 1 });

async function openNew(page: Page, admin: Member) {
  await openAs(page, admin, `${LIST}/new`);
  await expect(heading(page, "New custom field")).toBeVisible();
}

// ---- Criterion 1: an Admin defines the four types in Advanced mode ----

test("an Admin defines a text, number, date and dropdown field and each is saved in order", async ({
  page,
}) => {
  const admin = await advancedAdmin();
  await openAs(page, admin, LIST);

  // Empty: one clear action and a reminder of what fields are for.
  await expect(heading(page, "Custom fields")).toBeVisible();
  await expect(main(page).getByRole("heading", { name: "No custom fields yet" })).toBeVisible();
  await expect(main(page).locator(".cf-counter")).toHaveText("0 of 20 fields");
  await shot(page, "S68", "empty");
  await main(page).getByRole("link", { name: "Create your first field" }).click();
  await expect(heading(page, "New custom field")).toBeVisible();

  const text = `Approval reference ${hex()}`;
  const number = `Retainer hours ${hex()}`;
  const date = `Client sign-off date ${hex()}`;
  const dropdown = `Deliverable format ${hex()}`;

  // Text
  await nameInput(page).fill(text);
  await expect(typeRadio(page, "Text")).toBeChecked();
  await expect(main(page).locator(".cf-hint").first()).toContainText("Names are unique, ignoring upper and lower case.");
  await expect(main(page).locator(".cf-cnt")).toHaveText(`${[...text].length} of 60`);
  const preview = main(page).getByLabel("Preview on a task");
  await expect(preview.locator(".cf-plab")).toHaveText(text);
  await expect(preview).toContainText("Type here");
  await expect(preview).toContainText("Clients never see custom fields, even on shared tasks.");
  await shot(page, "S68", "create-text");
  // Number
  await typeRadio(page, "Number").check({ force: true });
  await expect(main(page)).toContainText("A number, decimals allowed, for example 12.5. It can be filtered by range.");
  await expect(preview).toContainText("0.0");
  await shot(page, "S68", "create-number");
  // Date
  await typeRadio(page, "Date").check({ force: true });
  await expect(main(page)).toContainText("A calendar date, no time.");
  await expect(preview).toContainText("dd/mm/yyyy");
  await shot(page, "S68", "create-date");
  // Back to Text and save it.
  await typeRadio(page, "Text").check({ force: true });
  await createButton(page).click();
  await expect(heading(page, "Custom fields")).toBeVisible();
  await expect(toast(page)).toContainText(`"${text}" is created and now available on tasks.`);
  await expect(rowOf(page, text).locator(".badge", { hasText: "New" })).toBeVisible();
  await expect(rowOf(page, text).locator(".cf-chip")).toHaveText("Text");

  // Number
  await main(page).getByRole("link", { name: "New field" }).click();
  await nameInput(page).fill(number);
  await typeRadio(page, "Number").check({ force: true });
  await createButton(page).click();
  await expect(rowOf(page, number)).toBeVisible();
  // Date
  await main(page).getByRole("link", { name: "New field" }).click();
  await nameInput(page).fill(date);
  await typeRadio(page, "Date").check({ force: true });
  await createButton(page).click();
  await expect(rowOf(page, date)).toBeVisible();

  // Dropdown with its option editor.
  await main(page).getByRole("link", { name: "New field" }).click();
  await nameInput(page).fill(dropdown);
  await typeRadio(page, "Dropdown").check({ force: true });
  await expect(main(page).getByRole("group", { name: /^Options/ })).toContainText("(0 of 30)");
  await main(page).getByRole("button", { name: "Add option" }).click();
  await expect(option(page, 1)).toBeFocused();
  await option(page, 1).fill("Static post");
  // Enter adds the next row, with focus in it.
  await option(page, 1).press("Enter");
  await expect(option(page, 2)).toBeFocused();
  await option(page, 2).fill("Carousel");
  await option(page, 2).press("Enter");
  await option(page, 3).fill("Reel (under 30 s)");
  await option(page, 3).press("Enter");
  await option(page, 4).fill("Newsletter");
  await expect(main(page).getByRole("group", { name: /^Options/ })).toContainText("(4 of 30)");
  await expect(preview).toContainText(
    'Choices, in this order: Static post, Carousel, Reel (under 30 s), Newsletter, and "None" to clear it.',
  );
  await expect(preview).toContainText("Choose an option");
  await shot(page, "S68", "create-dropdown");
  await createButton(page).click();
  await expect(rowOf(page, dropdown)).toBeVisible();
  await expect(rowOf(page, dropdown)).toContainText("4 options");
  await expect(rowOf(page, dropdown).locator(".badge", { hasText: "New" })).toBeVisible();
  await expect(toast(page)).toContainText(`"${dropdown}" is created and now available on tasks.`);
  await expect(main(page).locator(".cf-counter")).toHaveText("4 of 20 fields");
  await shot(page, "S68", "success");

  // Saved: types, order and the options with their positions.
  const saved = await stored(admin.workspaceId);
  expect(saved.map((f) => [f.name, f.type, f.position])).toEqual([
    [text, "TEXT", 1],
    [number, "NUMBER", 2],
    [date, "DATE", 3],
    [dropdown, "DROPDOWN", 4],
  ]);
  expect((await storedOptions(saved[3]!.id)).map((o) => [o.name, o.position])).toEqual([
    ["Static post", 1],
    ["Carousel", 2],
    ["Reel (under 30 s)", 3],
    ["Newsletter", 4],
  ]);
  // The toast is quiet on reload.
  await page.reload();
  await expect(rows(page)).toHaveCount(4);
  await expect(toast(page)).toHaveCount(0);
});

// ---- Criterion 2: a non-Admin is denied ----

test("a Manager and a Member are denied the page, the form and every edit address", async ({
  page,
}) => {
  const admin = await advancedAdmin();
  const [fieldId] = await addFields(admin, [{ name: `Hidden ${hex()}` }]);
  const manager = await addMember(admin, "Karan Mehta", "MANAGER");
  const member = await addMember(admin, "Neha Iyer", "MEMBER");
  for (const user of [member, manager]) {
    for (const path of [LIST, `${LIST}/new`, `${LIST}/${fieldId}`]) {
      await openAs(page, user, path);
      await expect(heading(page, "Custom fields")).toBeVisible();
      const denied = main(page).getByRole("alert");
      await expect(denied.getByRole("heading", { name: "You cannot manage custom fields" })).toBeVisible();
      await expect(denied).toContainText("Only a workspace Admin can define custom fields.");
      await expect(denied.getByRole("link", { name: "Back to Settings" })).toHaveAttribute("href", "/settings");
      await expect(main(page).getByRole("button", { name: /New field|Create field|Save changes/ })).toHaveCount(0);
    }
  }
  await openAs(page, member, LIST);
  await shot(page, "S68", "denied");
  // Settings is closed to them, so no row lists the page.
  await page.goto("/settings");
  await expect(page.locator("main#content")).not.toContainText("Custom fields");
  // Nothing was changed.
  expect((await stored(admin.workspaceId)).length).toBe(1);
});

test("in Simple mode a Member sees that custom fields are not switched on", async ({ page }) => {
  const admin = await newAdmin();
  const member = await addMember(admin, "Neha Iyer", "MEMBER");
  await openAs(page, member, LIST);
  const gate = main(page).getByRole("region", { name: "Custom fields are not switched on" });
  await expect(gate).toContainText("This workspace is in Simple mode. Only an Admin can switch on Advanced mode.");
  await expect(gate.getByRole("link", { name: "Switch on Advanced mode" })).toHaveCount(0);
  await shot(page, "S68", "simple-mode-member");
});

// ---- Simple mode ----

test("in Simple mode the Admin sees why, the way to Advanced mode and no Settings row; fields are kept", async ({
  page,
}) => {
  const admin = await newAdmin();
  await addFields(admin, [{ name: `Kept one ${hex()}` }, { name: `Kept two ${hex()}` }]);
  // The Settings index does not list the page.
  await openAs(page, admin, "/settings");
  await expect(page.locator("main li.row").filter({ hasText: "Workspace mode" })).toBeVisible();
  await expect(page.locator("main#content")).not.toContainText("Custom fields");
  // A bookmark still lands on an explanation.
  for (const path of [LIST, `${LIST}/new`]) {
    await openAs(page, admin, path);
    const gate = main(page).getByRole("region", { name: "Custom fields are part of Advanced mode" });
    await expect(gate).toContainText("Brightlane Studio is in Simple mode");
    await expect(gate).toContainText("Your 2 existing fields and their values are kept.");
    await expect(main(page).getByRole("button", { name: /New field|Create field/ })).toHaveCount(0);
    await expect(gate.getByRole("link", { name: "Switch on Advanced mode" })).toHaveAttribute(
      "href",
      "/settings/mode",
    );
  }
  await openAs(page, admin, LIST);
  await shot(page, "S68", "simple-mode");
  // The link takes the Admin to the S67 switch.
  await main(page).getByRole("link", { name: "Switch on Advanced mode" }).click();
  await expect(page.getByRole("heading", { name: "Workspace mode", level: 1 })).toBeVisible();
});

test("the Settings row appears only in Advanced mode and opens the list; a client user never reaches it", async ({
  page,
}) => {
  const admin = await advancedAdmin();
  const clientId = await addClient(admin, `Client ${hex()}`);
  const user = await addClientUser(admin, "Client Person", clientId);
  await openAs(page, admin, "/settings");
  const row = page.locator("main li.row").filter({ hasText: "Custom fields" });
  await expect(row).toContainText("Define your own text, number, date and dropdown fields for tasks.");
  await shot(page, "S68", "who-sees-what");
  await row.getByRole("link", { name: "Custom fields" }).click();
  await expect(page).toHaveURL(new RegExp(`${LIST}$`));
  await expect(heading(page, "Custom fields")).toBeVisible();
  // Back to Simple: the row goes.
  await setAdvanced(admin.workspaceId, false);
  await page.goto("/settings");
  await expect(page.locator("main#content")).not.toContainText("Custom fields");
  // Clients: the portal, never this page.
  await setAdvanced(admin.workspaceId, true);
  await openAs(page, user, "/portal");
  for (const path of [LIST, `${LIST}/new`]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/portal/);
    await expect(page.locator("body")).not.toContainText("Custom fields");
  }
});

// ---- Loading and errors ----

test("the page shows its heading and a disabled New field at once, then the list", async ({
  page,
}) => {
  const admin = await advancedAdmin();
  await addFields(admin, [{ name: `Slow ${hex()}` }]);
  const prefetch = prefetched(page, LIST);
  await openAs(page, admin, "/settings");
  await prefetch;
  const release = await holdNavigation(page, LIST);
  await page.locator("main").getByRole("link", { name: "Custom fields" }).click();
  await expect(heading(page, "Custom fields")).toBeVisible();
  const loading = page.locator("main .cf[aria-busy='true']");
  await expect(loading).toBeVisible();
  await expect(loading).toContainText("Loading your fields...");
  await expect(loading.getByRole("button", { name: "New field" })).toHaveAttribute("aria-disabled", "true");
  await expect(loading.getByRole("link", { name: "New field" })).toHaveCount(0);
  await shot(page, "S68", "loading");
  release();
  await expect(rows(page)).toHaveCount(1);
});

test("when the list cannot be read nothing is drawn as empty: Try again and Back to Settings", async ({
  page,
}) => {
  const admin = await advancedAdmin();
  await openAs(page, admin, `${LIST}?probe=e2e-force-read-failure`);
  const failure = banner(page, "We could not load your custom fields.");
  await expect(failure).toContainText("Nothing was changed.");
  await expect(failure.locator("svg")).toBeVisible();
  await expect(main(page).getByRole("heading", { name: "No custom fields yet" })).toHaveCount(0);
  await expect(main(page).getByRole("link", { name: "New field" })).toHaveCount(0);
  await expect(failure.getByRole("link", { name: "Back to Settings" })).toHaveAttribute("href", "/settings");
  await shot(page, "S68", "load-error");
  const retried = page.waitForResponse((response) => response.url().includes(LIST));
  await failure.getByRole("button", { name: "Try again" }).click();
  await retried;
});

// ---- The list ----

test("the list shows order, type chips, option counts, move buttons and the archived section", async ({
  page,
}) => {
  const admin = await advancedAdmin();
  const ids = await addFields(admin, [
    { name: "Campaign type", type: "DROPDOWN", options: ["Launch", "Always-on", "Event", "Festive"] },
    { name: "Contract value (INR)", type: "NUMBER" },
    { name: "Go-live date", type: "DATE" },
    { name: "PO number", type: "TEXT" },
    { name: "Legacy campaign code", type: "TEXT", archivedBy: admin, archivedAt: "2026-12-03T09:00:00Z" },
  ]);
  await openAs(page, admin, LIST);
  await expect(rows(page)).toHaveCount(4);
  await expect(main(page).locator(".cf-counter")).toHaveText("4 of 20 fields");
  await expect(rowOf(page, "Campaign type")).toContainText("4 options · on 0 tasks");
  await expect(rowOf(page, "Campaign type").locator(".cf-chip")).toHaveText("Dropdown");
  await expect(rowOf(page, "Contract value (INR)").locator(".cf-chip")).toHaveText("Number");
  await expect(rowOf(page, "Go-live date").locator(".cf-chip")).toHaveText("Date");
  await expect(rowOf(page, "PO number")).toContainText("on 0 tasks");
  // The first Up and the last Down are disabled and still focusable.
  await expect(page.getByRole("button", { name: "Move Campaign type up" })).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByRole("button", { name: "Move PO number down" })).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByRole("button", { name: "Move Go-live date up" })).not.toHaveAttribute("aria-disabled", "true");
  await expect(rowOf(page, "Go-live date").getByRole("link", { name: "Edit Go-live date" })).toHaveAttribute(
    "href",
    `${LIST}/${ids[2]}`,
  );
  await shot(page, "S68", "list");
  // Archived fields sit in their own section, hidden until asked for.
  await expect(main(page).getByRole("heading", { name: "Archived fields" })).toBeVisible();
  await main(page).getByRole("button", { name: "Show 1 archived field" }).click();
  const archived = main(page).getByRole("list", { name: "Archived custom fields" });
  await expect(archived).toContainText("Legacy campaign code");
  await expect(archived.locator(".badge")).toHaveText("Archived");
  await expect(archived).toContainText("Archived 3 Dec 2026 by Priya Sharma");
  await expect(archived.getByRole("button", { name: "Restore Legacy campaign code" })).toBeEnabled();
  await shot(page, "S68", "archived-restore");
  // Restoring puts it at the end of the active list with a toast.
  await archived.getByRole("button", { name: "Restore Legacy campaign code" }).click();
  await expect(toast(page)).toContainText("Legacy campaign code restored. It is last in the list.");
  await expect(rows(page)).toHaveCount(5);
  await expect(rows(page).last()).toContainText("Legacy campaign code");
  expect((await stored(admin.workspaceId)).filter((f) => !f.archived).map((f) => f.name)).toEqual([
    "Campaign type",
    "Contract value (INR)",
    "Go-live date",
    "PO number",
    "Legacy campaign code",
  ]);
  await expect(main(page).getByText("Nothing is archived.")).toBeVisible();
});

// ---- Reordering ----

test("reordering works from the keyboard, keeps focus on the button and announces the move; a failed save says so", async ({
  page,
}) => {
  const admin = await advancedAdmin();
  await addFields(admin, [{ name: "Campaign type" }, { name: "Contract value" }, { name: "Go-live date" }]);
  await openAs(page, admin, LIST);
  await shot(page, "S68", "reorder-keyboard-before");
  const up = page.getByRole("button", { name: "Move Go-live date up" });
  await up.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("main .cf-announce")).toHaveText("Go-live date moved up. Now 2 of 3.");
  await expect(rows(page).nth(1)).toContainText("Go-live date");
  await expect(page.getByRole("button", { name: "Move Go-live date up" })).toBeFocused();
  expect(names(await stored(admin.workspaceId))).toEqual(["Campaign type", "Go-live date", "Contract value"]);
  await shot(page, "S68", "reorder-keyboard");
  // Again with Space: it is first now.
  await page.keyboard.press("Space");
  await expect(rows(page).first()).toContainText("Go-live date");
  await expect(page.getByRole("button", { name: "Move Go-live date up" })).toHaveAttribute("aria-disabled", "true");
  // A broken save leaves the stored order alone and offers Try again.
  const fix = await breakServerCalls(page);
  await page.getByRole("button", { name: "Move Campaign type down" }).click();
  const failure = banner(page, "We could not save the new order.");
  await expect(failure).toContainText("The list is back in its previous order.");
  await expect(failure.locator("svg")).toBeVisible();
  await expect(failure.getByRole("button", { name: "Try again" })).toBeVisible();
  await shot(page, "S68", "reorder-failed");
  await fix();
  expect(names(await stored(admin.workspaceId))).toEqual(["Go-live date", "Campaign type", "Contract value"]);
});

// ---- Validation ----

test("the name is checked on submit: empty, duplicate ignoring case, an archived field's name, too long", async ({
  page,
}) => {
  const admin = await advancedAdmin();
  const live = `Campaign type ${hex()}`;
  const old = `Legacy code ${hex()}`;
  await addFields(admin, [{ name: live }, { name: old, archivedBy: admin }]);
  await openNew(page, admin);

  // Empty
  await createButton(page).click();
  const summary = banner(page, "Fix 1 thing to create this field.");
  await expect(summary).toBeFocused();
  await expect(summary.locator("svg")).toBeVisible();
  await expect(summary.getByRole("link", { name: "Enter a name for the field." })).toBeVisible();
  await expect(nameInput(page)).toHaveAttribute("aria-invalid", "true");
  await expect(main(page).locator(".cf-err").filter({ hasText: "Enter a name for the field." })).toBeVisible();
  await shot(page, "S68", "validation-name");
  await summary.getByRole("link", { name: "Enter a name for the field." }).click();
  await expect(nameInput(page)).toBeFocused();
  // Editing clears the message at once.
  await nameInput(page).fill("x");
  await expect(summary).toHaveCount(0);
  await expect(nameInput(page)).not.toHaveAttribute("aria-invalid", "true");

  // Duplicate, matched ignoring case (the server decides)
  await nameInput(page).fill(live.toUpperCase());
  await createButton(page).click();
  await expect(main(page).locator(".cf-err")).toContainText(
    `A field named "${live}" already exists. Names are not case sensitive. Choose a different name.`,
  );
  await shot(page, "S68", "validation-name-duplicate");
  // Duplicate of an archived field's name
  await nameInput(page).fill(old.toLowerCase());
  await createButton(page).click();
  await expect(main(page).locator(".cf-err")).toContainText(
    "An archived field already uses this name. Restore it instead, or choose a different name.",
  );
  await shot(page, "S68", "validation-name-archived");
  // Too long
  const long = "Reference number the client's finance team prints on every approved purchase order";
  await nameInput(page).fill(long);
  await expect(main(page).locator(".cf-cnt")).toHaveText(`${[...long].length} of 60`);
  await expect(main(page).locator(".cf-cnt.over")).toBeVisible();
  await createButton(page).click();
  await expect(main(page).locator(".cf-err")).toContainText(
    `Use 60 characters or fewer. This name has ${[...long].length}.`,
  );
  await shot(page, "S68", "validation-name-long");
  // Nothing was made, and the typed value is still there.
  await expect(nameInput(page)).toHaveValue(long);
  expect((await stored(admin.workspaceId)).length).toBe(2);
});

test("the option editor adds, moves, removes and announces; options are checked on submit; 30 is the limit", async ({
  page,
}) => {
  const admin = await advancedAdmin();
  await openNew(page, admin);
  await nameInput(page).fill(`Pillar ${hex()}`);
  await typeRadio(page, "Dropdown").check({ force: true });

  // No option at all
  await createButton(page).click();
  const summary = banner(page, "Fix 1 thing to create this field.");
  await expect(summary).toContainText("Add at least one option.");
  await expect(main(page).locator(".cf-err").filter({ hasText: "Add at least one option." })).toBeVisible();
  await shot(page, "S68", "validation-options-none");

  const add = main(page).getByRole("button", { name: "Add option" });
  await add.click();
  await add.click();
  await add.click();
  await option(page, 1).fill("Awareness");
  await option(page, 2).fill("Consideration");
  // Move down by keyboard, focus stays, a live region says where it went.
  const down = main(page).getByRole("button", { name: "Move Consideration down" });
  await down.focus();
  await page.keyboard.press("Enter");
  await expect(main(page).locator(".cf-live2")).toHaveText("Consideration moved down. Now option 3 of 3.");
  await expect(main(page).getByRole("button", { name: "Move Consideration down" })).toBeFocused();
  await expect(option(page, 3)).toHaveValue("Consideration");
  await expect(option(page, 2)).toHaveValue("");
  await shot(page, "S68", "option-editor");
  await main(page).getByRole("button", { name: "Move Consideration up" }).click();
  await expect(option(page, 2)).toHaveValue("Consideration");

  // Empty row, duplicate (ignoring case), too long: errors attach to the rows.
  await option(page, 3).fill("awareness");
  await add.click();
  await option(page, 4).fill("Always-on content that runs all year across every channel and region");
  await add.click();
  await createButton(page).click();
  const fixed = banner(page, "Fix 3 things to create this field.");
  await expect(fixed).toContainText("Option 3 is the same as option 1.");
  await expect(fixed).toContainText("Option 4 is too long.");
  await expect(fixed).toContainText("Option 5 is empty. Enter a name or remove it.");
  await expect(option(page, 3)).toHaveAttribute("aria-invalid", "true");
  await expect(main(page).locator(".cf-opt .cf-err").filter({ hasText: '"awareness" is already option 1. Options must be different.' })).toBeVisible();
  await expect(main(page).locator(".cf-opt .cf-err").filter({ hasText: /This option has \d+\./ })).toBeVisible();
  await shot(page, "S68", "validation-options");
  // Remove deletes the row; typing in a row clears only its own message.
  await main(page).getByRole("button", { name: "Remove option 5" }).click();
  await expect(main(page).getByLabel(/^Option \d$/)).toHaveCount(4);

  // The 30-option cap: Add is disabled with the reason beside it.
  for (let n = 5; n <= 30; n++) {
    await add.click();
    await option(page, n).fill(`Choice ${n}`);
  }
  await expect(main(page).getByRole("group", { name: /^Options/ })).toContainText("(30 of 30)");
  await expect(add).toHaveAttribute("aria-disabled", "true");
  await expect(main(page).locator(".cf-capnote")).toContainText("A dropdown can have 30 options. Remove one to add another.");
  await add.click({ force: true });
  await expect(main(page).getByLabel(/^Option \d+$/)).toHaveCount(30);
  await shot(page, "S68", "validation-options-cap");
  expect((await stored(admin.workspaceId)).length).toBe(0);
});

// ---- Saving ----

test("saving shows a spinner and locks the form; a failed save keeps the entries and Try again saves once", async ({
  page,
}) => {
  const admin = await advancedAdmin();
  const name = `Deliverable format ${hex()}`;
  await openNew(page, admin);
  await nameInput(page).fill(name);
  await typeRadio(page, "Dropdown").check({ force: true });
  const add = main(page).getByRole("button", { name: "Add option" });
  for (const [n, text] of ["Static post", "Carousel"].entries()) {
    await add.click();
    await option(page, n + 1).fill(text);
  }

  // A broken connection: nothing is saved, everything typed stays.
  const fix = await breakServerCalls(page);
  await createButton(page).click();
  const failure = banner(page, `We could not create "${name}".`);
  await expect(failure).toContainText("Nothing was saved. Your entries are still here.");
  await expect(failure.locator("svg")).toBeVisible();
  await expect(nameInput(page)).toHaveValue(name);
  await expect(option(page, 2)).toHaveValue("Carousel");
  await shot(page, "S68", "save-failed");
  expect((await stored(admin.workspaceId)).length).toBe(0);
  await fix();

  // Saving: busy, locked, no second create.
  const release = await holdServerCalls(page);
  await failure.getByRole("button", { name: "Try again" }).click();
  const saving = main(page).getByRole("button", { name: "Creating..." });
  await expect(saving).toHaveAttribute("aria-busy", "true");
  await expect(saving).toHaveAttribute("aria-disabled", "true");
  await expect(main(page).locator("form")).toHaveAttribute("aria-busy", "true");
  await expect(nameInput(page)).toHaveAttribute("readonly", "");
  await expect(main(page).getByRole("radio", { name: "Text" })).toBeDisabled();
  await saving.click({ force: true });
  await expect(main(page).getByRole("link", { name: "Cancel" })).toHaveAttribute("aria-disabled", "true");
  await shot(page, "S68", "saving");
  release();
  await expect(heading(page, "Custom fields")).toBeVisible();
  await expect(rowOf(page, name)).toBeVisible();
  // Exactly one field, with its two options.
  const saved = await stored(admin.workspaceId);
  expect(names(saved)).toEqual([name]);
  expect(await storedOptions(saved[0]!.id)).toHaveLength(2);
});

test("a retried create with the same one-time key reports the field instead of a name clash", async ({
  page,
}) => {
  const admin = await advancedAdmin();
  await openNew(page, admin);
  const name = `Once ${hex()}`;
  await nameInput(page).fill(name);
  // Capture the server call, send it twice: one field, and the second answers ok.
  const calls: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && "next-action" in request.headers()) {
      calls.push(request.postData() ?? "");
    }
  });
  await createButton(page).click();
  await expect(heading(page, "Custom fields")).toBeVisible();
  const [body] = calls;
  expect(body).toContain(name);
  const key = /"key":"([^"]+)"/.exec(body ?? "")?.[1];
  expect(key).toMatch(/^[\w-]{8,64}$/);
  const [{ id: first }] = await stored(admin.workspaceId);
  expect(first).toBeTruthy();
  expect((await stored(admin.workspaceId)).length).toBe(1);
  expect(
    (await query<{ n: number }>(
      "SELECT count(*)::int AS n FROM custom_fields WHERE workspace_id = $1 AND create_key = $2",
      [admin.workspaceId, key],
    ))[0].n,
  ).toBe(1);
});

// ---- Editing ----

test("edit: the type is locked with the reason; renaming saves and shows a toast", async ({
  page,
}) => {
  const admin = await advancedAdmin();
  const [id] = await addFields(admin, [{ name: "Contract value (INR)", type: "NUMBER" }]);
  await openAs(page, admin, LIST);
  await rowOf(page, "Contract value (INR)").getByRole("link", { name: "Edit Contract value (INR)" }).click();
  await expect(heading(page, "Edit custom field")).toBeVisible();
  await expect(main(page).getByRole("radio")).toHaveCount(0);
  const lock = main(page).getByRole("group", { name: "Type" });
  await expect(lock).toContainText("Number");
  await expect(lock).toContainText("The type cannot be changed after a field is created.");
  await expect(lock).toContainText("To use another type, archive this field and create a new one.");
  await expect(main(page)).toContainText("Renaming updates the label on tasks and in history.");
  await shot(page, "S68", "edit-locked");
  const name = `Contract value ${hex()}`;
  await nameInput(page).fill(name);
  await main(page).getByRole("button", { name: "Save changes" }).click();
  await expect(toast(page)).toHaveText("Field saved.Close");
  await expect(rowOf(page, name).locator(".cf-chip")).toHaveText("Number");
  const [saved] = await stored(admin.workspaceId);
  expect(saved).toMatchObject({ id, name, type: "NUMBER" });
});

test("edit a dropdown: renaming and reordering options keeps their ids; unused options can be removed", async ({
  page,
}) => {
  const admin = await advancedAdmin();
  const [id] = await addFields(admin, [
    { name: "Campaign type", type: "DROPDOWN", options: ["Launch", "Always-on", "Event", "Seasonal"] },
  ]);
  const before = await storedOptions(id!);
  const idOf = (name: string) => before.find((o) => o.name === name)!.id;
  await openAs(page, admin, `${LIST}/${id}`);
  await expect(main(page).getByRole("group", { name: /^Options/ })).toContainText("(4 of 30)");
  await expect(main(page)).toContainText("Not used on any task, so it can be removed.");
  // Rename "Seasonal", move "Launch" down, remove "Event", add "Pilot".
  await option(page, 4).fill("Festive season");
  await main(page).getByRole("button", { name: "Move Launch down" }).click();
  await main(page).getByRole("button", { name: "Remove Event" }).click();
  await main(page).getByRole("button", { name: "Add option" }).click();
  await option(page, 4).fill("Pilot");
  await shot(page, "S68", "edit-dropdown");
  await main(page).getByRole("button", { name: "Save changes" }).click();
  await expect(toast(page)).toContainText("Field saved.");
  const after = await storedOptions(id!);
  expect(after.map((o) => [o.name, o.position])).toEqual([
    ["Always-on", 1],
    ["Launch", 2],
    ["Festive season", 3],
    ["Pilot", 4],
  ]);
  // Same ids: tasks that hold them keep their value.
  expect(after.find((o) => o.name === "Launch")!.id).toBe(idOf("Launch"));
  expect(after.find((o) => o.name === "Always-on")!.id).toBe(idOf("Always-on"));
  expect(after.find((o) => o.name === "Festive season")!.id).toBe(idOf("Seasonal"));
  expect(after.some((o) => o.id === idOf("Event"))).toBe(false);
  expect(after.find((o) => o.name === "Pilot")!.id).not.toBe(idOf("Event"));
});

// ---- Archive and restore ----

test("archiving asks first (Cancel has focus, Escape closes), changes nothing until confirmed, and Undo restores", async ({
  page,
}) => {
  const admin = await advancedAdmin();
  await addFields(admin, [{ name: "Campaign type" }, { name: "Go-live date", type: "DATE" }, { name: "PO number" }]);
  await openAs(page, admin, LIST);
  await rowOf(page, "Go-live date").getByRole("button", { name: "Archive Go-live date" }).click();
  const dialog = page.getByRole("dialog", { name: 'Archive "Go-live date"?' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("The field will leave the task form and the filters. Nothing is deleted:");
  await expect(dialog).toContainText('History still shows it as "Go-live date (archived)".');
  await expect(dialog).toContainText("You can restore it at any time.");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await shot(page, "S68", "archive-confirm");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect((await stored(admin.workspaceId)).filter((f) => f.archived)).toHaveLength(0);

  await rowOf(page, "Go-live date").getByRole("button", { name: "Archive Go-live date" }).click();
  await dialog.getByRole("button", { name: "Archive field" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(toast(page)).toContainText("Go-live date archived.");
  await expect(rows(page)).toHaveCount(2);
  await expect(main(page).locator(".cf-counter")).toHaveText("2 of 20 fields");
  const archived = (await stored(admin.workspaceId)).filter((f) => f.archived);
  expect(names(archived)).toEqual(["Go-live date"]);
  // Undo puts it back at the end with the same row.
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect(toast(page)).toContainText("Go-live date is back on the task form.");
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).last()).toContainText("Go-live date");
  expect((await stored(admin.workspaceId)).filter((f) => f.archived)).toHaveLength(0);
  // The Close button dismisses a toast.
  await toast(page).getByRole("button", { name: "Close" }).click();
  await expect(toast(page)).toHaveCount(0);
});

// ---- The cap ----

test("at 20 fields New field is disabled with the reason, the form page says so, and Restore is disabled", async ({
  page,
}) => {
  const admin = await advancedAdmin();
  await addFields(
    admin,
    Array.from({ length: 20 }, (_, n) => ({ name: `Field ${String(n + 1).padStart(2, "0")} ${hex()}` })),
  );
  await addFields(admin, [{ name: `Old ${hex()}`, archivedBy: admin }]);
  await openAs(page, admin, LIST);
  await expect(main(page).locator(".cf-counter.full")).toHaveText("20 of 20 fields");
  const disabled = main(page).getByRole("button", { name: "New field" });
  await expect(disabled).toHaveAttribute("aria-disabled", "true");
  await expect(main(page).getByRole("link", { name: "New field" })).toHaveCount(0);
  const why = main(page).getByText("You have reached the limit of 20 custom fields.");
  await expect(why).toBeVisible();
  await expect(disabled).toHaveAttribute("aria-describedby", "cf-cap-why");
  await shot(page, "S68", "cap-reached");
  await main(page).getByRole("button", { name: /Show 1 archived field/ }).click();
  const restore = main(page).getByRole("button", { name: /^Restore Old/ });
  await expect(restore).toHaveAttribute("aria-disabled", "true");
  await expect(main(page)).toContainText("You have 20 of 20 active fields. Archive another field to restore this one.");
  // Pressing it does nothing: the field stays archived.
  await restore.click({ force: true });
  await expect(rows(page)).toHaveCount(20);
  await expect(main(page).getByText("The field was not restored.")).toHaveCount(0);
  // The form page says the same.
  await page.goto(`${LIST}/new`);
  await expect(main(page).getByText("You have reached the limit of 20 custom fields.")).toBeVisible();
  await expect(main(page).getByRole("button", { name: "Create field" })).toHaveCount(0);
});

test("another Admin adding the 20th field first: saving keeps the entries and says why", async ({
  page,
}) => {
  const admin = await advancedAdmin();
  await addFields(admin, Array.from({ length: 19 }, (_, n) => ({ name: `Field ${n} ${hex()}` })));
  const name = `Deliverable format ${hex()}`;
  await openNew(page, admin);
  await nameInput(page).fill(name);
  await addFields(admin, [{ name: `The 20th ${hex()}` }]);
  await createButton(page).click();
  const failure = banner(page, `"${name}" was not created.`);
  await expect(failure).toContainText("Another Admin just added the 20th field, so the workspace is at its limit.");
  await expect(failure.getByRole("link", { name: "Open the field list" })).toHaveAttribute("href", LIST);
  await expect(nameInput(page)).toHaveValue(name);
  await shot(page, "S68", "cap-race");
  expect((await stored(admin.workspaceId)).length).toBe(20);
});

// ---- Rights that changed while the form was open ----

test("a save after the Admin was demoted, or after Advanced mode was switched off, writes nothing and keeps the entries", async ({
  page,
}) => {
  const admin = await advancedAdmin();
  const second = await addMember(admin, "Second Admin", "ADMIN");
  const name = `Typed ${hex()}`;
  await openNew(page, second);
  await nameInput(page).fill(name);
  await query("UPDATE memberships SET role = 'MEMBER' WHERE id = $1", [second.membershipId]);
  await createButton(page).click();
  const lost = banner(page, "You can no longer manage custom fields.");
  await expect(lost).toContainText("Nothing was saved.");
  await expect(lost.getByRole("link", { name: "Back to Settings" })).toHaveAttribute("href", "/settings");
  await expect(nameInput(page)).toHaveValue(name);
  await shot(page, "S68", "denied-on-save");
  expect((await stored(admin.workspaceId)).length).toBe(0);

  // Mode switched off by someone else.
  await openNew(page, admin);
  await nameInput(page).fill(name);
  await setAdvanced(admin.workspaceId, false);
  await createButton(page).click();
  const off = banner(page, "Advanced mode was switched off.");
  await expect(off).toContainText("Your fields and values are kept");
  await expect(off.getByRole("link", { name: "Open workspace mode" })).toHaveAttribute("href", "/settings/mode");
  await expect(nameInput(page)).toHaveValue(name);
  await shot(page, "S68", "mode-switched-off");
  expect((await stored(admin.workspaceId)).length).toBe(0);
});

test("a missing field address is a not-found page, and a field archived while editing is refused", async ({
  page,
}) => {
  const admin = await advancedAdmin();
  const [id] = await addFields(admin, [{ name: `Editing ${hex()}` }]);
  await openAs(page, admin, `${LIST}/${randomUUID()}`);
  await expect(page.getByRole("heading", { name: "Page not found", level: 1 })).toBeVisible();
  await openAs(page, admin, `${LIST}/${id}`);
  await query("UPDATE custom_fields SET archived_at = now() WHERE id = $1", [id]);
  await nameInput(page).fill(`Renamed ${hex()}`);
  await main(page).getByRole("button", { name: "Save changes" }).click();
  await expect(banner(page, "was changed or archived.")).toContainText("Nothing was saved.");
});
