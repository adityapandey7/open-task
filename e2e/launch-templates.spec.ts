// E09 S72 and S73: the two launch templates (Marketing agency, Design/Development
// agency) in the S71 picker. One test per acceptance criterion and template: the
// preview lists the template's projects, statuses, fields and checklists, and
// what applying creates (read back from the database) matches that preview.
// Expected values come from the template definitions, so the preview and the
// applied workspace are compared with the same source. The S71 specs use the
// test templates; these are the only specs that use the launch ones.
import { randomBytes, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addClient,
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
import { DESIGN_DEV_TEMPLATE } from "../src/lib/templates/design-dev";
import { MARKETING_TEMPLATE } from "../src/lib/templates/marketing";
import { CATEGORY_LABELS } from "../src/lib/status";
import { TYPE_LABELS } from "../src/lib/custom-fields";
import type { TemplateDefinition } from "../src/lib/templates";

const hex = () => randomBytes(8).toString("hex");
const SETUP = "/settings/templates?setup=1";

const root = (page: Page) => page.locator("main .tp");
const card = (page: Page, name: string) =>
  page.locator("main label.tp-pick").filter({
    has: page.locator(".tp-t", { hasText: new RegExp(`^${name}$`) }),
  });
const preview = (page: Page, name: string) =>
  root(page).getByRole("region", { name: `${name}: what you get` });

const LAUNCH: [string, string, TemplateDefinition][] = [
  ["S72", "marketing", MARKETING_TEMPLATE],
  ["S73", "design-dev", DESIGN_DEV_TEMPLATE],
];

for (const [story, slug, template] of LAUNCH) {
  test.describe(`${story} ${template.name}`, () => {
    test(`previewing ${template.name} lists its projects, statuses, fields and checklists`, async ({
      page,
    }) => {
      const admin = await newAdmin();
      await openAs(page, admin, SETUP);
      // The launch template's card, with its counts and the custom fields tag.
      await expect(card(page, template.name)).toContainText(template.description ?? "");
      await expect(card(page, template.name)).toContainText(
        "4 statuses, 2 projects, 4 fields, 2 checklists",
      );
      await expect(card(page, template.name)).toContainText("Includes custom fields");
      await card(page, template.name).click();
      await shot(page, story, `${slug}-preview-top`);

      const pv = preview(page, template.name);
      await expect(pv).toBeVisible();
      await expect(pv).toContainText("4 statuses, 2 projects, 4 fields, 2 checklists.");
      // Statuses with their meaning; 7 defaults plus 4.
      await expect(pv.getByText("adds 4, 11 of 20 in total")).toBeVisible();
      const statuses = pv.locator(".tp-sec").nth(0).locator("li");
      await expect(statuses).toHaveCount(4);
      for (const [index, status] of template.statuses.entries()) {
        await expect(statuses.nth(index)).toContainText(status.name);
        await expect(statuses.nth(index)).toContainText(CATEGORY_LABELS[status.category]);
      }
      // Projects, then with the client name typed.
      const projects = pv.locator(".tp-sec").nth(1).locator("li");
      await expect(projects).toHaveCount(2);
      for (const [index, project] of template.projects.entries()) {
        await expect(projects.nth(index)).toContainText(project);
        await expect(projects.nth(index)).toContainText("Your client");
      }
      // Fields with type and dropdown options.
      const fields = pv.locator(".tp-sec.wide").nth(0).locator("li");
      await expect(fields).toHaveCount(4);
      for (const [index, field] of template.fields.entries()) {
        await expect(fields.nth(index)).toContainText(field.name);
        await expect(fields.nth(index)).toContainText(TYPE_LABELS[field.type]);
        if (field.options) {
          await expect(fields.nth(index)).toContainText(`Options: ${field.options.join(", ")}`);
        }
      }
      // SOP checklists with their steps in order.
      const sops = pv.locator(".tp-sop");
      await expect(sops).toHaveCount(2);
      for (const [index, task] of template.tasks.entries()) {
        await expect(sops.nth(index).getByRole("heading", { name: task.title })).toBeVisible();
        await expect(sops.nth(index).locator("li")).toHaveText(task.checklist);
      }
      await expect(root(page).locator(".alert-warning")).toContainText(
        "This template turns on Advanced mode.",
      );
      const client = `Harbor ${hex()}`;
      await root(page).getByLabel("Client name").fill(client);
      await expect(projects.first()).toContainText(client);
      await shot(page, story, `${slug}-preview-filled`);
    });

    test(`applying ${template.name} creates what the preview listed`, async ({ page }) => {
      const admin = await newAdmin();
      await openAs(page, admin, SETUP);
      await card(page, template.name).click();
      const client = `Harbor ${hex()}`;
      await root(page).getByLabel("Client name").fill(client);
      await page.getByRole("button", { name: `Apply ${template.name} template` }).click();

      await expect(page.getByRole("heading", { level: 1, name: `${client} is ready` })).toBeVisible();
      const result = page.locator("main .tp-card");
      await expect(result.getByRole("heading", { name: `${template.name} template applied` })).toBeVisible();
      await expect(result).toContainText(`Client: ${client}`);
      await expect(result).toContainText(
        `Statuses: ${template.statuses.map((s) => s.name).join(", ")}`,
      );
      await expect(result).toContainText(`Projects: ${template.projects.join(", ")}`);
      await expect(result).toContainText(`Fields: ${template.fields.map((f) => f.name).join(", ")}`);
      await expect(result).toContainText(
        `Starter tasks: ${template.tasks.map((t) => t.title).join(", ")}`,
      );
      await expect(page.locator("main .alert-info").filter({ hasText: "Advanced mode was turned on." })).toBeVisible();
      await shot(page, story, `${slug}-success`);

      await expectWorkspace(admin, template, client);

      // The workspace screens show the same items (a streamed page can have two
      // main elements, so look for the exact text).
      await page.goto("/settings/statuses");
      await expect(page.getByRole("heading", { level: 1, name: "Task statuses" })).toBeVisible();
      for (const status of template.statuses) {
        await expect(page.getByText(status.name, { exact: true }).first()).toBeVisible();
      }
      await shot(page, story, `${slug}-applied-statuses`);
      await page.goto("/settings/custom-fields");
      await expect(page.getByRole("heading", { level: 1, name: "Custom fields" })).toBeVisible();
      for (const field of template.fields) {
        await expect(page.getByText(field.name, { exact: true }).first()).toBeVisible();
      }
      await shot(page, story, `${slug}-applied-fields`);

      // The client page lists the two projects.
      const [{ id: clientId }] = await query<{ id: string }>(
        "SELECT id FROM client_companies WHERE workspace_id = $1",
        [admin.workspaceId],
      );
      await page.goto(`/clients/${clientId}`);
      await expect(page.getByRole("heading", { level: 1, name: client })).toBeVisible();
      for (const project of template.projects) {
        await expect(page.getByText(project, { exact: true }).first()).toBeVisible();
      }
      await shot(page, story, `${slug}-applied-workspace`);

      // A starter task with its SOP checklist, every step unticked.
      const first = template.tasks[0];
      const [{ number }] = await query<{ number: number }>(
        "SELECT number FROM tasks WHERE workspace_id = $1 AND title = $2",
        [admin.workspaceId, first.title],
      );
      await page.goto(`/tasks/T-${number}`);
      await expect(page.getByRole("heading", { level: 1, name: first.title })).toBeVisible();
      for (const step of first.checklist) {
        await expect(page.getByText(step, { exact: true }).first()).toBeVisible();
      }
      await page.waitForLoadState("networkidle");
      await shot(page, story, `${slug}-sop-detail`);
    });

    test(`applying ${template.name} to a workspace that has some of it keeps those items`, async ({
      page,
    }) => {
      const admin = await newAdmin();
      const client = `Harbor ${hex()}`;
      const clientId = await addClient(admin, client);
      await addProject(admin, clientId, template.projects[0]);
      await statusIds(admin);
      const last = template.statuses[3];
      await query(
        `INSERT INTO task_statuses (id, workspace_id, name, category, position, updated_at)
         VALUES ($1, $2, $3, $4::"StatusCategory", 8, now())`,
        [randomUUID(), admin.workspaceId, last.name, last.category],
      );
      await openAs(page, admin, "/settings/templates");
      await card(page, template.name).click();
      await root(page).getByLabel("Client name").fill(client);
      await page.getByRole("button", { name: `Apply ${template.name} template` }).click();

      const result = page.locator("main .tp-card");
      await expect(result).toContainText(
        "Existing items were kept as they are. Only what was missing was added.",
      );
      const created = result.locator(".tp-res > div").nth(0);
      const kept = result.locator(".tp-res > div").nth(1);
      await expect(created).toContainText(`Project: ${template.projects[1]}`);
      await expect(created).toContainText(
        `Statuses: ${template.statuses.slice(0, 3).map((s) => s.name).join(", ")}`,
      );
      await expect(created).toContainText(
        `Fields: ${template.fields.map((f) => f.name).join(", ")}`,
      );
      await expect(kept).toContainText(`Client: ${client}`);
      await expect(kept).toContainText(`Status: ${last.name}`);
      await expect(kept).toContainText(`Project: ${template.projects[0]}`);
      await shot(page, story, `${slug}-merge`);
    });

    test(`${template.name} is refused when it would pass 20 statuses`, async ({ page }) => {
      const admin = await newAdmin();
      await statusIds(admin);
      for (let n = 1; n <= 11; n += 1) {
        await query(
          `INSERT INTO task_statuses (id, workspace_id, name, category, position, updated_at)
           VALUES ($1, $2, $3, 'ACTIVE', $4, now())`,
          [randomUUID(), admin.workspaceId, `Extra ${n}`, 7 + n],
        );
      }
      await openAs(page, admin, SETUP);
      await card(page, template.name).click();
      await root(page).getByLabel("Client name").fill(`Harbor ${hex()}`);
      await page.getByRole("button", { name: `Apply ${template.name} template` }).click();
      const refused = root(page).getByRole("alert").filter({ hasText: "The template was not applied." });
      await expect(refused).toContainText(`${template.name} adds 4 statuses, and`);
      await expect(refused).toContainText("18 of 20");
      await shot(page, story, `${slug}-cap`);
      const [{ n }] = await query<{ n: string }>(
        "SELECT count(*)::text n FROM projects WHERE workspace_id = $1",
        [admin.workspaceId],
      );
      expect(Number(n)).toBe(0);
    });

    test(`${template.name}: applying locks the page, and a failure creates nothing`, async ({
      page,
    }) => {
      const admin = await newAdmin();
      await openAs(page, admin, SETUP);
      await card(page, template.name).click();
      await root(page).getByLabel("Client name").fill(`Harbor ${hex()}`);
      const apply = page.getByRole("button", { name: `Apply ${template.name} template` });

      const release = await holdServerCalls(page);
      await apply.click();
      await expect(root(page).getByRole("button", { name: "Applying..." })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      await shot(page, story, `${slug}-applying`);
      release();
      await expect(page.locator("main .tp-card")).toBeVisible();

      const other = await newAdmin();
      await openAs(page, other, SETUP);
      await card(page, template.name).click();
      await root(page).getByLabel("Client name").fill(`Harbor ${hex()}`);
      const heal = await breakServerCalls(page);
      await apply.click();
      const failed = root(page).getByRole("alert").filter({ hasText: "We could not apply the template." });
      await expect(failed).toBeVisible();
      await shot(page, story, `${slug}-failed`);
      const [{ n }] = await query<{ n: string }>(
        "SELECT count(*)::text n FROM projects WHERE workspace_id = $1",
        [other.workspaceId],
      );
      expect(Number(n)).toBe(0);
      await heal();
    });

    test(`${template.name}: loading, load error and denied states`, async ({ page }) => {
      const admin = await newAdmin();
      const prefetch = prefetched(page, "/settings/templates");
      await openAs(page, admin, "/settings");
      await prefetch;
      const release = await holdNavigation(page, "/settings/templates");
      await page.locator("main").getByRole("link", { name: "Templates" }).click();
      await expect(
        root(page).locator("p.tp-hint").filter({ hasText: "Loading templates..." }),
      ).toBeVisible();
      await shot(page, story, `${slug}-loading`);
      release();
      await expect(card(page, template.name)).toBeVisible();

      await page.goto(`${SETUP}&probe=e2e-force-read-failure`);
      await expect(
        root(page).getByRole("alert").filter({ hasText: "We could not load the templates." }),
      ).toBeVisible();
      await shot(page, story, `${slug}-load-error`);

      const manager = await addMember(admin, "Karan Mehta", "MANAGER");
      await openAs(page, manager, "/settings/templates");
      await expect(
        root(page).getByRole("region", { name: "Only an Admin can apply a template" }),
      ).toBeVisible();
      await expect(page.getByRole("radio")).toHaveCount(0);
      await shot(page, story, `${slug}-denied`);
    });
  });
}

/** Reads the workspace back and compares it with the template definition. */
async function expectWorkspace(admin: Member, template: TemplateDefinition, client: string) {
  const ws = admin.workspaceId;
  const statuses = await query<{ name: string; category: string }>(
    `SELECT name::text, category::text FROM task_statuses
      WHERE workspace_id = $1 AND name::text = ANY($2)`,
    [ws, template.statuses.map((s) => s.name)],
  );
  // Statuses are placed by category, so compare by name, not by position.
  const byName = (a: string[], b: string[]) => a[0].localeCompare(b[0]);
  expect(statuses.map((s) => [s.name, s.category]).sort(byName)).toEqual(
    template.statuses.map((s) => [s.name, s.category]).sort(byName),
  );

  const projects = await query<{ name: string; client: string }>(
    `SELECT p.name::text, c.name::text AS client FROM projects p
       JOIN client_companies c ON c.id = p.client_id
      WHERE p.workspace_id = $1`,
    [ws],
  );
  expect(projects.map((p) => [p.name, p.client]).sort((a, b) => a[0].localeCompare(b[0]))).toEqual(
    [...template.projects].sort((a, b) => a.localeCompare(b)).map((name) => [name, client]),
  );

  const fields = await query<{ name: string; type: string; options: string[] | null }>(
    `SELECT f.name::text, f.type::text,
            (SELECT array_agg(o.name ORDER BY o.position) FROM custom_field_options o
              WHERE o.field_id = f.id AND o.workspace_id = f.workspace_id) AS options
       FROM custom_fields f WHERE f.workspace_id = $1 ORDER BY f.position`,
    [ws],
  );
  expect(fields.map((f) => [f.name, f.type, f.options])).toEqual(
    template.fields.map((f) => [f.name, f.type, f.options ?? null]),
  );

  for (const task of template.tasks) {
    const [row] = await query<{ id: string; project: string; visibility: string; status: string; due: string | null }>(
      `SELECT t.id, p.name::text AS project, t.visibility::text, s.name::text AS status,
              t.due_date::text AS due
         FROM tasks t JOIN projects p ON p.id = t.project_id
         JOIN task_statuses s ON s.id = t.status_id
        WHERE t.workspace_id = $1 AND t.title = $2`,
      [ws, task.title],
    );
    expect(row.project).toBe(task.project);
    expect(row.visibility).toBe("INTERNAL");
    expect(row.due).toBeNull();
    const items = await query<{ text: string; done_at: string | null }>(
      "SELECT text, done_at::text FROM checklist_items WHERE workspace_id = $1 AND task_id = $2 ORDER BY position",
      [ws, row.id],
    );
    expect(items.map((i) => i.text)).toEqual(task.checklist);
    expect(items.every((i) => i.done_at === null)).toBe(true);
  }
  const [{ advanced_mode }] = await query<{ advanced_mode: boolean }>(
    "SELECT advanced_mode FROM workspaces WHERE id = $1",
    [ws],
  );
  expect(advanced_mode).toBe(true);
}
