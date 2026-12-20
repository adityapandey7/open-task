// E09 S71: pick a template during setup. One test per acceptance criterion plus
// the mockup's states (each captured to e2e/__screenshots__/S71-*). The app
// offers the two test templates under the e2e flag (src/server/template-registry
// .ts): "Test template" has two custom fields, "Test template plain" has none.
// Workspaces are seeded through the database and what was created is read back
// from it, so "created" and "not created" are what the rows say.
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
  statusIds,
  type Member,
} from "./client-work-db";
import { breakServerCalls, holdServerCalls } from "./helpers";

const hex = () => randomBytes(8).toString("hex");

const SETUP = "/settings/templates?setup=1";
const LATER = "/settings/templates";

const root = (page: Page) => page.locator("main .tp");
const title = (page: Page) =>
  page.getByRole("heading", { level: 1, name: "Start from a template" });
/** A card, found by its exact name ("Test template" is not "Test template plain"). */
const card = (page: Page, name: string) =>
  page.locator("main label.tp-pick").filter({
    has: page.locator(".tp-t", { hasText: new RegExp(`^${name}$`) }),
  });
const choose = (page: Page, name: string) => card(page, name).click();
const apply = (page: Page, name = "Test template") =>
  page.getByRole("button", { name: `Apply ${name} template` });
const clientField = (page: Page) => root(page).getByLabel("Client name");
const skip = (page: Page) => root(page).getByRole("link", { name: "Skip for now" });
const preview = (page: Page, name = "Test template") =>
  root(page).getByRole("region", { name: `${name}: what you get` });
const result = (page: Page) => page.locator("main .tp-card");
const created = (page: Page) => result(page).locator(".tp-res > div").nth(0);
const kept = (page: Page) => result(page).locator(".tp-res > div").nth(1);

interface Counts {
  clients: number;
  projects: number;
  fields: number;
  tasks: number;
  items: number;
  notices: number;
  told: number;
  advanced: boolean;
}

async function counts(admin: Member): Promise<Counts> {
  const n = async (sql: string) =>
    Number((await query<{ n: string }>(sql, [admin.workspaceId]))[0].n);
  const [ws] = await query<{ advanced_mode: boolean }>(
    "SELECT advanced_mode FROM workspaces WHERE id = $1",
    [admin.workspaceId],
  );
  return {
    clients: await n("SELECT count(*)::text n FROM client_companies WHERE workspace_id = $1"),
    projects: await n("SELECT count(*)::text n FROM projects WHERE workspace_id = $1"),
    fields: await n("SELECT count(*)::text n FROM custom_fields WHERE workspace_id = $1"),
    tasks: await n("SELECT count(*)::text n FROM tasks WHERE workspace_id = $1"),
    items: await n("SELECT count(*)::text n FROM checklist_items WHERE workspace_id = $1"),
    notices: await n("SELECT count(*)::text n FROM mode_notices WHERE workspace_id = $1"),
    told: await n(
      "SELECT count(*)::text n FROM notifications WHERE workspace_id = $1 AND event = 'TEMPLATE_MODE'",
    ),
    advanced: ws.advanced_mode,
  };
}

const NOTHING: Omit<Counts, "advanced"> = {
  clients: 0,
  projects: 0,
  fields: 0,
  tasks: 0,
  items: 0,
  notices: 0,
  told: 0,
};

async function setAdvanced(workspaceId: string, value: boolean) {
  await query("UPDATE workspaces SET advanced_mode = $2 WHERE id = $1", [
    workspaceId,
    value,
  ]);
}

/** Picks "Test template", names the client and applies; returns the client name. */
async function applyTest(page: Page, name = `Harbor ${hex()}`) {
  await choose(page, "Test template");
  await clientField(page).fill(name);
  await apply(page).click();
  return name;
}

// ---- Criterion 1: shown after setup; preview and apply, or skip ----

test("a new Admin sees step 2 of 2 with nothing chosen, and Skip leads to My Work with nothing created", async ({
  page,
}) => {
  const admin = await newAdmin();
  await openAs(page, admin, SETUP);

  await expect(title(page)).toBeVisible();
  await expect(root(page).getByText("Setup, step 2 of 2", { exact: true })).toBeVisible();
  await expect(root(page)).toContainText("Pick a ready-made setup for your first client");
  // The launch templates plus the two test templates (E2E flag), with counts
  // and the custom fields tag; nothing chosen.
  await expect(page.locator("main label.tp-pick")).toHaveCount(4);
  await expect(card(page, "Test template")).toContainText("2 statuses, 2 projects, 2 fields, 1 checklist");
  await expect(card(page, "Test template")).toContainText("Includes custom fields");
  await expect(card(page, "Test template plain")).not.toContainText("Includes custom fields");
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(root(page).getByRole("heading", { name: "No template chosen yet" })).toBeVisible();
  // Apply cannot be used before a choice.
  const apply0 = root(page).getByRole("button", { name: "Apply template" });
  await expect(apply0).toHaveAttribute("aria-disabled", "true");
  await apply0.click({ force: true });
  await expect(clientField(page)).toHaveCount(0);
  await shot(page, "S71", "default");

  await skip(page).click();
  await expect(page).toHaveURL("/home");
  await expect(page.getByRole("heading", { level: 1, name: "My Work" })).toBeVisible();
  // The skipped workspace stays empty and My Work keeps the way back.
  const empty = page.locator("main .empty");
  await expect(empty.getByRole("heading", { name: "Nothing to do yet" })).toBeVisible();
  await expect(empty.getByRole("link", { name: "Settings, Templates" })).toHaveAttribute(
    "href",
    "/settings/templates",
  );
  await expect(empty.getByRole("link", { name: "Add a client" })).toHaveAttribute("href", "/clients");
  expect(await counts(admin)).toMatchObject({ ...NOTHING, advanced: false });
  await shot(page, "S71", "skipped");

  // The line goes once a client exists.
  await addClient(admin, `Acme ${hex()}`);
  await page.reload();
  await expect(page.locator("main .empty").getByRole("heading", { name: "Nothing to do yet" })).toHaveCount(0);
  await expect(page.locator("main").getByRole("link", { name: "Settings, Templates" })).toHaveCount(0);
});

test("choosing a card previews exactly what applying adds, before anything is created", async ({
  page,
}) => {
  const admin = await newAdmin();
  await openAs(page, admin, SETUP);

  await choose(page, "Test template");
  await expect(page.getByRole("radio", { name: /Test template A small setup/ })).toBeChecked();
  const first = preview(page);
  await expect(first).toBeVisible();
  await expect(first).toContainText("2 statuses, 2 projects, 2 fields, 1 checklist.");
  await expect(first).toContainText("nothing you already have is changed or removed");
  // 7 default statuses and 2 more.
  await expect(first.getByText("adds 2, 9 of 20 in total")).toBeVisible();
  await expect(first.getByText("Test briefing")).toBeVisible();
  await expect(first.getByText("Not started", { exact: true })).toBeVisible();
  await expect(first.getByText("Test shipped")).toBeVisible();
  await expect(first.getByText("Completed", { exact: true })).toBeVisible();
  await expect(first.getByText("Test project one")).toBeVisible();
  await expect(first.getByText("Options: Email, Blog")).toBeVisible();
  await expect(first.getByText("Dropdown", { exact: true })).toBeVisible();
  await expect(first.getByRole("heading", { name: "Test starter" })).toBeVisible();
  await expect(first.getByText("Third step")).toBeVisible();
  // The Advanced note comes before applying, so it is never a surprise.
  const note = root(page).locator(".alert-warning");
  await expect(note).toContainText("This template turns on Advanced mode.");
  await expect(note).toContainText("Settings, Workspace mode");
  // The client name fills into the project list as it is typed.
  await expect(first.getByText("Your client", { exact: true }).first()).toBeVisible();
  await clientField(page).fill("Harbor Coffee Roasters");
  await expect(first.getByText("Harbor Coffee Roasters").first()).toBeVisible();
  await expect(root(page)).toContainText(
    "The 2 projects are created under this client. If a client with this name exists, it is reused.",
  );
  await shot(page, "S71", "preview");

  // A second template: the preview adapts, and with no custom fields there is no note.
  await choose(page, "Test template plain");
  await expect(preview(page, "Test template plain")).toBeVisible();
  await expect(preview(page)).toHaveCount(0);
  await expect(preview(page, "Test template plain").getByRole("heading", { name: /Custom fields/ })).toHaveCount(0);
  await expect(root(page).locator(".alert-warning")).toHaveCount(0);
  // The typed name is kept when the choice changes.
  await expect(clientField(page)).toHaveValue("Harbor Coffee Roasters");
  await shot(page, "S71", "preview-dev");
  // Nothing was created by looking.
  expect(await counts(admin)).toMatchObject(NOTHING);
});

test("a template can be chosen by keyboard alone", async ({ page }) => {
  const admin = await newAdmin();
  await openAs(page, admin, SETUP);
  await page.getByRole("radio", { name: /Test template A small setup/ }).focus();
  await page.keyboard.press("Space");
  await expect(preview(page)).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(preview(page, "Test template plain")).toBeVisible();
});

// ---- Criterion 2: applied with a client name, a first project exists ----

test("applying with a client name creates the first project, its starter task and checklist, and says what was created", async ({
  page,
}) => {
  const admin = await newAdmin();
  await openAs(page, admin, SETUP);
  const client = await applyTest(page);

  await expect(page.getByRole("heading", { level: 1, name: `${client} is ready` })).toBeVisible();
  await expect(root(page).getByText("Setup complete", { exact: true })).toBeVisible();
  await expect(result(page).getByRole("heading", { name: "Test template template applied" })).toBeVisible();
  await expect(result(page)).toContainText("Your first project is ready. Nothing else to set up.");
  await expect(created(page)).toContainText(`Client: ${client}`);
  await expect(created(page)).toContainText("Statuses: Test briefing, Test shipped");
  await expect(created(page)).toContainText("Projects: Test project one, Test project two");
  await expect(created(page)).toContainText("Fields: Test channel, Test note");
  await expect(created(page)).toContainText("Starter task: Test starter");
  await expect(kept(page)).toContainText("Nothing needed keeping. This workspace had none of these.");
  await shot(page, "S71", "success");

  expect(await counts(admin)).toMatchObject({
    clients: 1,
    projects: 2,
    fields: 2,
    tasks: 1,
    items: 3,
  });
  const [project] = await query<{ id: string; client: string }>(
    `SELECT p.id, c.name::text AS client FROM projects p
       JOIN client_companies c ON c.id = p.client_id
      WHERE p.workspace_id = $1 AND p.name = 'Test project one'`,
    [admin.workspaceId],
  );
  expect(project.client).toBe(client);

  await root(page).getByRole("link", { name: "Open Test project one" }).click();
  await expect(page).toHaveURL(`/projects/${project.id}`);
  await expect(page.getByRole("heading", { level: 1, name: "Test project one" })).toBeVisible();
  await expect(page.locator("main")).toContainText("Test starter");
});

test("the client name is required and limited to the real client name length, with the error under the field", async ({
  page,
}) => {
  const admin = await newAdmin();
  await openAs(page, admin, SETUP);
  await choose(page, "Test template");

  // Empty: the message appears on press (Apply stays enabled) and takes focus.
  await apply(page).click();
  const field = clientField(page);
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toBeFocused();
  const error = root(page).locator("p.tp-err");
  await expect(error).toHaveText("Enter a client name. The projects are created under it.");
  // The shared pattern: a warning icon and red text, replacing the hint.
  await expect(error.locator("svg")).toBeVisible();
  await expect(error).toHaveCSS("color", "rgb(165, 42, 30)");
  await expect(root(page).locator("p.tp-hint").filter({ hasText: "The 2 projects are created" })).toHaveCount(0);
  await expect(field).toHaveAccessibleDescription(
    "Enter a client name. The projects are created under it.",
  );
  await shot(page, "S71", "client-error");

  // Too long: 100 is the client name limit, so 108 is refused.
  await field.fill("H".repeat(108));
  await expect(error).toHaveCount(0);
  await apply(page).click();
  await expect(error).toHaveText("Use 100 characters or fewer. This name is 108.");
  await shot(page, "S71", "client-error-long");

  expect(await counts(admin)).toMatchObject(NOTHING);

  // Typing clears the message; a valid name applies.
  await field.fill("H".repeat(100));
  await expect(error).toHaveCount(0);
  await apply(page).click();
  await expect(result(page)).toBeVisible();
  expect(await counts(admin)).toMatchObject({ clients: 1, projects: 2 });
});

test("while applying, everything is locked, the button says so and a second press does nothing", async ({
  page,
}) => {
  const admin = await newAdmin();
  await openAs(page, admin, SETUP);
  await choose(page, "Test template");
  await clientField(page).fill(`Harbor ${hex()}`);

  const release = await holdServerCalls(page);
  await apply(page).click();
  const working = root(page).getByRole("button", { name: "Applying..." });
  await expect(working).toHaveAttribute("aria-disabled", "true");
  await expect(working).toHaveAttribute("aria-busy", "true");
  await expect(root(page)).toHaveAttribute("aria-busy", "true");
  await expect(clientField(page)).toBeDisabled();
  await expect(page.locator("main fieldset")).toHaveAttribute("disabled", "");
  await expect(skip(page)).toHaveAttribute("aria-disabled", "true");
  await expect(
    root(page).locator("p.tp-hint").filter({ hasText: "Creating statuses, projects, fields and starter tasks..." }),
  ).toBeVisible();
  await working.click({ force: true });
  await skip(page).click({ force: true });
  await expect(page).toHaveURL(/\/settings\/templates/);
  await shot(page, "S71", "applying");
  release();

  await expect(result(page)).toBeVisible();
  // One press, one client.
  expect(await counts(admin)).toMatchObject({ clients: 1, projects: 2, tasks: 1 });
});

// ---- Criterion 4: Advanced mode turned on, and the Admin is told ----

test("applying a template with custom fields to a Simple workspace turns Advanced on and says so", async ({
  page,
}) => {
  const admin = await newAdmin();
  expect((await counts(admin)).advanced).toBe(false);
  await openAs(page, admin, SETUP);
  await applyTest(page);

  const told = page.locator("main .alert-info").filter({ hasText: "Advanced mode was turned on." });
  await expect(told).toBeVisible();
  await expect(told).toContainText("This template includes 2 custom fields, which only exist in Advanced mode.");
  await expect(told).toContainText("switch back in Settings, Workspace mode; your data is kept");
  await expect(told.getByRole("link", { name: "See custom fields" })).toHaveAttribute(
    "href",
    "/settings/custom-fields",
  );
  expect((await counts(admin)).advanced).toBe(true);

  await told.getByRole("link", { name: "See custom fields" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Custom fields" })).toBeVisible();
  await expect(page.locator("main")).toContainText("Test channel");
});

test("when Advanced mode was already on, the result has no mode notice and nobody is notified", async ({
  page,
}) => {
  const admin = await newAdmin();
  await setAdvanced(admin.workspaceId, true);
  await openAs(page, admin, SETUP);
  await choose(page, "Test template");
  // Nothing to warn about before applying either.
  await expect(root(page).locator(".alert-warning")).toHaveCount(0);
  await clientField(page).fill(`Harbor ${hex()}`);
  await apply(page).click();

  await expect(result(page)).toBeVisible();
  await expect(created(page)).toContainText("Fields: Test channel, Test note");
  await expect(root(page).locator(".alert-info")).toHaveCount(0);
  await shot(page, "S71", "success-adv-already");
  expect(await counts(admin)).toMatchObject({ fields: 2, notices: 0, told: 0, advanced: true });

  await page.goto("/settings/mode");
  await expect(page.getByRole("switch", { name: "Advanced mode" })).toBeVisible();
  await expect(page.locator("main .tp-mode")).toHaveCount(0);
});

test("a template without custom fields leaves Simple mode alone", async ({ page }) => {
  const admin = await newAdmin();
  await openAs(page, admin, SETUP);
  await choose(page, "Test template plain");
  await clientField(page).fill(`Harbor ${hex()}`);
  await apply(page, "Test template plain").click();
  await expect(result(page)).toBeVisible();
  await expect(root(page).locator(".alert-info")).toHaveCount(0);
  expect(await counts(admin)).toMatchObject({ fields: 0, notices: 0, told: 0, advanced: false });
});

// ---- Merge, never overwrite ----

test("applying again from Settings merges by name: what exists is kept and listed, nothing is duplicated", async ({
  page,
}) => {
  const admin = await newAdmin();
  const client = `Harbor ${hex()}`;
  const clientId = await addClient(admin, client);
  await addProject(admin, clientId, "Test project one");
  const ids = await statusIds(admin);
  expect(ids.size).toBe(7);
  await query(
    `INSERT INTO task_statuses (id, workspace_id, name, category, position, updated_at)
     VALUES ($1, $2, 'Test briefing', 'NOT_STARTED', 8, now())`,
    [randomUUID(), admin.workspaceId],
  );

  await openAs(page, admin, LATER);
  // From Settings, not setup: no stepper, and the page says the workspace has data.
  await expect(root(page).getByText("Setup, step 2 of 2")).toHaveCount(0);
  await expect(root(page).locator(".alert-info")).toContainText("This workspace already has data.");
  await choose(page, "Test template");
  await clientField(page).fill(client.toUpperCase());
  await apply(page).click();

  await expect(result(page)).toContainText(
    "Existing items were kept as they are. Only what was missing was added.",
  );
  await expect(created(page)).toContainText("Status: Test shipped");
  await expect(created(page)).toContainText("Project: Test project two");
  await expect(created(page)).toContainText("Fields: Test channel, Test note");
  await expect(created(page)).toContainText("Starter task: Test starter");
  await expect(created(page)).not.toContainText("Client:");
  await expect(kept(page)).toContainText(`Client: ${client}`);
  await expect(kept(page)).toContainText("Status: Test briefing");
  await expect(kept(page)).toContainText("Project: Test project one");
  await expect(page.getByRole("heading", { level: 1, name: "Start from a template" })).toBeVisible();
  await shot(page, "S71", "merge");
  expect(await counts(admin)).toMatchObject({ clients: 1, projects: 2, fields: 2, tasks: 1 });

  // The same apply again changes nothing and says so.
  const before = await counts(admin);
  await page.goto(LATER);
  await choose(page, "Test template");
  await clientField(page).fill(client);
  await apply(page).click();
  await expect(result(page)).toContainText("Nothing new was added");
  await expect(created(page)).toContainText("Nothing was added.");
  expect(await counts(admin)).toEqual(before);
});

// ---- Errors ----

test("a template that would pass 20 statuses is refused, nothing is created, and the typed name stays", async ({
  page,
}) => {
  const admin = await newAdmin();
  await statusIds(admin);
  for (let n = 1; n <= 12; n += 1) {
    await query(
      `INSERT INTO task_statuses (id, workspace_id, name, category, position, updated_at)
       VALUES ($1, $2, $3, 'ACTIVE', $4, now())`,
      [randomUUID(), admin.workspaceId, `Extra ${n}`, 7 + n],
    );
  }
  await openAs(page, admin, SETUP);
  const name = await applyTest(page);

  const refused = root(page).getByRole("alert").filter({ hasText: "The template was not applied." });
  await expect(refused).toBeVisible();
  await expect(refused).toContainText(
    "Test template adds 2 statuses, and Brightlane Studio has 19 of 20. Nothing was changed. Archive statuses you no longer use in Task statuses, then apply again.",
  );
  await expect(refused.locator("svg").first()).toBeVisible();
  await expect(refused.getByRole("link", { name: "Open Task statuses" })).toHaveAttribute(
    "href",
    "/settings/statuses",
  );
  await expect(refused.getByRole("link", { name: "Skip for now" })).toBeVisible();
  await expect(clientField(page)).toHaveValue(name);
  await shot(page, "S71", "cap");
  expect(await counts(admin)).toMatchObject(NOTHING);
  expect((await counts(admin)).advanced).toBe(false);
});

test("a template that would pass 20 custom fields is refused the same way", async ({ page }) => {
  const admin = await newAdmin();
  await setAdvanced(admin.workspaceId, true);
  for (let n = 1; n <= 19; n += 1) {
    await query(
      `INSERT INTO custom_fields (id, workspace_id, name, type, position, updated_at)
       VALUES ($1, $2, $3, 'TEXT', $4, now())`,
      [randomUUID(), admin.workspaceId, `Field ${n}`, n],
    );
  }
  await openAs(page, admin, LATER);
  await applyTest(page);
  const refused = root(page).getByRole("alert").filter({ hasText: "The template was not applied." });
  await expect(refused).toContainText("Test template adds 2 fields, and Brightlane Studio has 19 of 20.");
  await expect(refused.getByRole("link", { name: "Open Custom fields" })).toBeVisible();
  await shot(page, "S71", "cap-fields");
  expect(await counts(admin)).toMatchObject({ fields: 19, clients: 0, projects: 0 });
});

test("when the apply fails nothing is created, the typed name stays and Try again applies once", async ({
  page,
}) => {
  const admin = await newAdmin();
  await openAs(page, admin, SETUP);
  await choose(page, "Test template");
  const name = `Harbor ${hex()}`;
  await clientField(page).fill(name);

  const heal = await breakServerCalls(page);
  await apply(page).click();
  const failed = root(page).getByRole("alert").filter({ hasText: "We could not apply the template." });
  await expect(failed).toBeVisible();
  await expect(failed).toContainText("Nothing was created. Check your connection and try again.");
  await expect(failed.locator("svg").first()).toBeVisible();
  await expect(failed).toHaveCSS("color", "rgb(165, 42, 30)");
  await expect(clientField(page)).toHaveValue(name);
  await expect(card(page, "Test template")).toHaveClass(/\bon\b/);
  await shot(page, "S71", "failed");
  expect(await counts(admin)).toMatchObject(NOTHING);

  await heal();
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(result(page)).toBeVisible();
  await expect(created(page)).toContainText(`Client: ${name}`);
  expect(await counts(admin)).toMatchObject({ clients: 1, projects: 2, tasks: 1 });
});

test("the page shows its heading and placeholders, not live cards, while the templates load", async ({
  page,
}) => {
  const admin = await newAdmin();
  const prefetch = prefetched(page, "/settings/templates");
  await openAs(page, admin, "/settings");
  await prefetch;
  const release = await holdNavigation(page, "/settings/templates");
  await page.locator("main").getByRole("link", { name: "Templates" }).click();
  await expect(root(page).locator("p.tp-hint").filter({ hasText: "Loading templates..." })).toBeVisible();
  await expect(title(page)).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expect(root(page)).toHaveAttribute("aria-busy", "true");
  await expect(skip(page)).toBeVisible();
  await shot(page, "S71", "loading");
  release();
  await expect(card(page, "Test template")).toBeVisible();
});

test("when the templates cannot be read there is Try again and Skip, and setup never blocks", async ({
  page,
}) => {
  const admin = await newAdmin();
  await openAs(page, admin, `${SETUP}&probe=e2e-force-read-failure`);
  const failure = root(page).getByRole("alert").filter({ hasText: "We could not load the templates." });
  await expect(failure).toBeVisible();
  await expect(failure).toContainText("Nothing was changed.");
  await expect(failure.locator("svg").first()).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expect(failure.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(skip(page)).toHaveAttribute("href", "/home");
  await shot(page, "S71", "load-error");
  expect(await counts(admin)).toMatchObject(NOTHING);

  await skip(page).click();
  await expect(page).toHaveURL("/home");
});

test("with no template offered the page says so and Skip still works", async ({ page }) => {
  const admin = await newAdmin();
  await openAs(page, admin, `${SETUP}&probe=e2e-no-templates`);
  await expect(root(page).getByRole("heading", { name: "No templates are available yet" })).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expect(root(page).getByRole("button", { name: /Apply/ })).toHaveCount(0);
  await shot(page, "S71", "none-offered");
  await skip(page).click();
  await expect(page).toHaveURL("/home");
});

// ---- Criterion 3: a non-Admin is denied ----

test("a Manager or Member who opens the page is told why and who can do it, and has no way to apply", async ({
  page,
}) => {
  const admin = await newAdmin();
  const manager = await addMember(admin, "Karan Mehta", "MANAGER");
  const member = await addMember(admin, "Neha Iyer", "MEMBER");
  for (const person of [manager, member]) {
    await openAs(page, person, LATER);
    await expect(title(page)).toBeVisible();
    const gate = root(page).getByRole("region", { name: "Only an Admin can apply a template" });
    await expect(gate).toBeVisible();
    await expect(gate).toContainText("limited to Admins. Ask Priya Sharma or another Admin.");
    await expect(gate.getByRole("link", { name: "Back to My Work" })).toHaveAttribute("href", "/home");
    await expect(page.getByRole("radio")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Apply/ })).toHaveCount(0);
    if (person === manager) await shot(page, "S71", "denied-page");
  }
  expect(await counts(admin)).toMatchObject(NOTHING);
  // And no Settings row for them to find.
  await openAs(page, manager, "/settings");
  await expect(page.locator("main").getByRole("link", { name: "Templates" })).toHaveCount(0);
});

test("an Admin whose role went while the page was open is refused on apply, and nothing is created", async ({
  page,
}) => {
  const admin = await newAdmin();
  await openAs(page, admin, SETUP);
  await choose(page, "Test template");
  await clientField(page).fill(`Harbor ${hex()}`);
  // Another Admin removes the role; the page does not know.
  await query("UPDATE memberships SET role = 'MANAGER' WHERE id = $1", [admin.membershipId]);
  await apply(page).click();

  const refused = root(page).getByRole("alert").filter({
    hasText: "You no longer have permission to apply templates.",
  });
  await expect(refused).toBeVisible();
  await expect(refused).toContainText("Nothing was created. Ask an Admin to apply it.");
  await expect(refused.getByRole("link", { name: "Back to My Work" })).toHaveAttribute("href", "/home");
  await expect(page.locator("main fieldset")).toHaveAttribute("disabled", "");
  await expect(root(page).getByRole("button", { name: /Apply/ })).toHaveCount(0);
  await shot(page, "S71", "denied-apply");
  expect(await counts(admin)).toMatchObject(NOTHING);
});

// ---- The Workspace mode notice (E08 S67 mockup state 13) ----

test("each Admin gets the Workspace mode notice and a notification, dismisses their own, and nobody else is told", async ({
  page,
}) => {
  const admin = await newAdmin();
  const second = await addMember(admin, "Karan Mehta", "ADMIN");
  const manager = await addMember(admin, "Arjun Mehta", "MANAGER");
  const member = await addMember(admin, "Neha Iyer", "MEMBER");
  await openAs(page, admin, SETUP);
  await applyTest(page);
  await expect(result(page)).toBeVisible();
  expect(await counts(admin)).toMatchObject({ notices: 2, told: 2, advanced: true });

  // The notice, on Workspace mode, until dismissed.
  await page.goto("/settings/mode");
  const notice = page.locator("main .tp-mode");
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(
    /Advanced mode was turned on\. The Test template template includes 2 custom fields, so Brightlane Studio switched to Advanced on [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}\. Nothing else changed\./,
  );
  await expect(notice.getByRole("link", { name: "See custom fields" })).toHaveAttribute(
    "href",
    "/settings/custom-fields",
  );
  await expect(page.getByRole("switch", { name: "Advanced mode" })).toHaveAttribute("aria-checked", "true");
  await shot(page, "S71", "mode-notice");

  // It stays after a reload.
  await page.reload();
  await expect(notice).toBeVisible();

  // Dismiss: gone now and after a reload, for this Admin only.
  await notice.getByRole("button", { name: "Dismiss" }).click();
  await expect(notice).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("switch", { name: "Advanced mode" })).toBeVisible();
  await expect(notice).toHaveCount(0);
  await shot(page, "S71", "mode-notice-dismissed");
  await openAs(page, second, "/settings/mode");
  await expect(page.locator("main .tp-mode")).toBeVisible();

  // The in-app notification: one for each Admin, opening it goes to Workspace mode.
  await openAs(page, second, "/notifications");
  const row = page.locator("main li.nitem").filter({ hasText: "Advanced mode was turned on" });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("The Test template template includes custom fields.");
  await expect(row).toContainText("switch back to Simple in Settings, Workspace mode; your data is kept");
  await shot(page, "S71", "mode-notification");
  await row.getByRole("link").click();
  await expect(page).toHaveURL("/settings/mode");

  // Nobody else is told, in the database or on screen.
  for (const other of [manager, member]) {
    const [{ n }] = await query<{ n: string }>(
      "SELECT count(*)::text n FROM notifications WHERE workspace_id = $1 AND recipient_id = $2",
      [admin.workspaceId, other.membershipId],
    );
    expect(Number(n)).toBe(0);
  }
  await openAs(page, manager, "/notifications");
  await expect(page.locator("main li.nitem")).toHaveCount(0);
});

test("the notice shows only while Advanced is on, and never when the mode did not change", async ({
  page,
}) => {
  const admin = await newAdmin();
  await openAs(page, admin, SETUP);
  await applyTest(page);
  await expect(result(page)).toBeVisible();

  await setAdvanced(admin.workspaceId, false);
  await page.goto("/settings/mode");
  await expect(page.getByRole("switch", { name: "Advanced mode" })).toHaveAttribute("aria-checked", "false");
  await expect(page.locator("main .tp-mode")).toHaveCount(0);
  await setAdvanced(admin.workspaceId, true);
  await page.reload();
  await expect(page.locator("main .tp-mode")).toBeVisible();

  // A workspace that applied a template without fields has no notice.
  const plain = await newAdmin();
  await openAs(page, plain, SETUP);
  await choose(page, "Test template plain");
  await clientField(page).fill(`Harbor ${hex()}`);
  await apply(page, "Test template plain").click();
  await expect(result(page)).toBeVisible();
  await page.goto("/settings/mode");
  await expect(page.getByRole("switch", { name: "Advanced mode" })).toBeVisible();
  await expect(page.locator("main .tp-mode")).toHaveCount(0);
});

// ---- Settings ----

test("Settings has a Templates row for an Admin that opens the page", async ({ page }) => {
  const admin = await newAdmin();
  await openAs(page, admin, "/settings");
  const row = page.locator("main li.row").filter({ hasText: "Templates" });
  await expect(row.getByRole("link", { name: "Templates" })).toHaveAttribute("href", "/settings/templates");
  await expect(row.getByText("New", { exact: true })).toBeVisible();
  await expect(row).toContainText("Start from a ready-made setup. Only adds what is missing.");
  await shot(page, "S71", "settings-row");
  await row.getByRole("link", { name: "Templates" }).click();
  await expect(title(page)).toBeVisible();
  // Reached later, not as setup.
  await expect(root(page).getByText("Setup, step 2 of 2")).toHaveCount(0);
});

test("a client user has no template page", async ({ page }) => {
  const admin = await newAdmin();
  const company = await addClient(admin, `Acme ${hex()}`);
  const client = await addClientUser(admin, "Meera Kapoor", company);
  await openAs(page, client, LATER);
  await expect(title(page)).toHaveCount(0);
  await expect(page.getByRole("radio")).toHaveCount(0);
});
