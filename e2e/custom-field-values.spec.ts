// E08 S69: filling custom fields on a task and filtering by them. One test per
// acceptance criterion plus the mockup's states (captured to
// e2e/__screenshots__/S69-*). Workspaces, fields and values are seeded through
// the database and what was saved is read back from it.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addClientUser,
  addMember,
  addSavedView,
  addTasks,
  openAs,
  shot,
  studio,
  type Member,
} from "./client-work-db";
import { breakServerCalls, holdServerCalls, isNarrow } from "./helpers";

const FORCED_FAILURE = "e2e-force-read-failure";

type Type = "TEXT" | "NUMBER" | "DATE" | "DROPDOWN";

async function addField(
  admin: Member,
  name: string,
  type: Type,
  options: string[] = [],
  archived = false,
) {
  const id = randomUUID();
  const [{ max }] = await query<{ max: number }>(
    "SELECT COALESCE(MAX(position), 0)::int AS max FROM custom_fields WHERE workspace_id = $1",
    [admin.workspaceId],
  );
  await query(
    `INSERT INTO custom_fields
       (id, workspace_id, name, type, position, archived_at, archived_by_id, updated_at)
     VALUES ($1, $2, $3, $4::"CustomFieldType", $5, $6, $7, now())`,
    [
      id,
      admin.workspaceId,
      name,
      type,
      max + 1,
      archived ? "2026-12-10T09:00:00Z" : null,
      archived ? admin.membershipId : null,
    ],
  );
  const ids: Record<string, string> = {};
  for (const [place, option] of options.entries()) {
    ids[option] = randomUUID();
    await query(
      `INSERT INTO custom_field_options (id, workspace_id, field_id, name, position)
       VALUES ($1, $2, $3, $4, $5)`,
      [ids[option], admin.workspaceId, id, option, place + 1],
    );
  }
  return { id, options: ids };
}

async function taskId(admin: Member, number: number) {
  const [row] = await query<{ id: string }>(
    "SELECT id FROM tasks WHERE workspace_id = $1 AND number = $2",
    [admin.workspaceId, number],
  );
  return row.id;
}

/** A value straight into the database, in the column of its type. */
async function setValue(
  admin: Member,
  number: number,
  fieldId: string,
  column: "text_value" | "number_value" | "date_value" | "option_id",
  value: string,
) {
  await query(
    `INSERT INTO custom_field_values (id, workspace_id, task_id, field_id, ${column}, updated_at)
     VALUES ($1, $2, $3, $4, $5, now())`,
    [randomUUID(), admin.workspaceId, await taskId(admin, number), fieldId, value],
  );
}

const stored = async (admin: Member, number: number, fieldId: string) => {
  const [row] = await query<{
    text_value: string | null;
    number_value: string | null;
    date_value: string | null;
    option_id: string | null;
  }>(
    `SELECT text_value, number_value::text, date_value::text, option_id
       FROM custom_field_values WHERE workspace_id = $1 AND task_id = $2 AND field_id = $3`,
    [admin.workspaceId, await taskId(admin, number), fieldId],
  );
  return row ?? null;
};

const logged = async (admin: Member, fieldId: string) =>
  query<{ old_value: string | null; new_value: string | null }>(
    `SELECT old_value, new_value FROM activity_entries
      WHERE workspace_id = $1 AND field = $2 ORDER BY created_at`,
    [admin.workspaceId, `custom:${fieldId}`],
  );

/** Advanced workspace: T-1 owned by Neha at GreenLeaf (Arjun and Rahul manage it). */
async function seeded(options: { advanced?: boolean; fields?: boolean } = {}) {
  const all = await studio();
  const { admin, greenleaf } = all;
  if (options.advanced !== false) {
    await query("UPDATE workspaces SET advanced_mode = true WHERE id = $1", [
      admin.workspaceId,
    ]);
  }
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const dev = await addMember(admin, "Dev Patel", "MEMBER");
  await addTasks(admin, [
    {
      title: "Q1 social calendar",
      owner: neha,
      clientId: greenleaf,
      status: "In progress",
      due: "2026-12-24",
      visibility: "SHARED",
    },
  ]);
  const fields =
    options.fields === false
      ? null
      : {
          brand: await addField(admin, "Brand code", "TEXT"),
          budget: await addField(admin, "Campaign budget (INR)", "NUMBER"),
          golive: await addField(admin, "Go-live date", "DATE"),
          channel: await addField(admin, "Channel", "DROPDOWN", [
            "Instagram",
            "LinkedIn",
            "Email",
            "Print",
          ]),
        };
  return { ...all, neha, dev, fields: fields! };
}

const panel = (page: Page) => page.locator("main section.cv:visible");
const rowOf = (page: Page, name: string) =>
  panel(page).locator("li.cv-row").filter({ has: page.locator(".cv-n", { hasText: name }) });
const edit = (page: Page, name: string) =>
  panel(page).getByRole("button", { name: `Edit ${name}`, exact: true });
const input = (page: Page, name: string) =>
  panel(page).getByLabel(name, { exact: true });
const saveBtn = (page: Page, name: string) =>
  rowOf(page, name).getByRole("button", { name: /^(Save|Saving)$/ });
const toast = (page: Page) => panel(page).locator(".cv-toast");

async function fill(page: Page, name: string, value: string) {
  await edit(page, name).click();
  await input(page, name).fill(value);
  await saveBtn(page, name).click();
}

// ---- Criterion 1: fill, validate, log ----

test("fields are listed in order, each filled on its own, shown as its type reads, and logged", async ({
  page,
}) => {
  const { admin, neha, fields } = await seeded();
  await openAs(page, neha, "/tasks/T-1");
  await expect(panel(page).getByRole("heading", { name: "Custom fields" })).toBeVisible();
  await expect(panel(page).locator(".cv-n")).toHaveText([
    "Brand codeText",
    "Campaign budget (INR)Number",
    "Go-live dateDate",
    "ChannelDropdown",
  ]);
  await expect(panel(page).locator(".cv-v.none")).toHaveText(Array(4).fill("Not set"));
  await shot(page, "S69", "s2-empty-values");

  // Text, with its live counter.
  await edit(page, "Brand code").click();
  await expect(input(page, "Brand code")).toBeFocused();
  await input(page, "Brand code").fill("NOVA-AR-26");
  await expect(panel(page).getByText("10 of 200")).toBeVisible();
  await shot(page, "S69", "s4-editing");
  await saveBtn(page, "Brand code").click();
  await expect(rowOf(page, "Brand code").locator(".cv-v")).toHaveText("NOVA-AR-26");
  await expect(toast(page)).toHaveText("Brand code saved.");
  await shot(page, "S69", "s8-success");
  expect((await stored(admin, 1, fields.brand.id))?.text_value).toBe("NOVA-AR-26");

  // Number: typed commas are accepted, shown with separators.
  await fill(page, "Campaign budget (INR)", "1,50,000");
  await expect(rowOf(page, "Campaign budget (INR)").locator(".cv-v")).toHaveText("150,000");
  expect((await stored(admin, 1, fields.budget.id))?.number_value).toBe("150000.00");

  // Date: typed, shown as everywhere else.
  await fill(page, "Go-live date", "4 Jan 2027");
  await expect(rowOf(page, "Go-live date").locator(".cv-v")).toHaveText("Mon 4 Jan 2027");
  expect((await stored(admin, 1, fields.golive.id))?.date_value).toBe("2027-01-04");

  // Dropdown: the active options and "No value".
  await edit(page, "Channel").click();
  await expect(input(page, "Channel").locator("option")).toHaveText([
    "No value",
    "Instagram",
    "LinkedIn",
    "Email",
    "Print",
  ]);
  await input(page, "Channel").selectOption({ label: "Instagram" });
  await saveBtn(page, "Channel").click();
  await expect(rowOf(page, "Channel").locator(".cv-v")).toHaveText("Instagram");
  expect((await stored(admin, 1, fields.channel.id))?.option_id).toBe(
    fields.channel.options.Instagram,
  );
  await shot(page, "S69", "s3-filled");

  // Changing, then saving the same value again, then clearing: one entry each.
  await fill(page, "Campaign budget (INR)", "175000");
  await expect(rowOf(page, "Campaign budget (INR)").locator(".cv-v")).toHaveText("175,000");
  await fill(page, "Campaign budget (INR)", "175000");
  await expect(rowOf(page, "Campaign budget (INR)").locator(".cv-v")).toHaveText("175,000");
  expect(await logged(admin, fields.budget.id)).toEqual([
    { old_value: null, new_value: "150000" },
    { old_value: "150000", new_value: "175000" },
  ]);
  await edit(page, "Go-live date").click();
  await panel(page).getByRole("button", { name: "Clear value" }).click();
  await expect(rowOf(page, "Go-live date").locator(".cv-v")).toHaveText("Not set");
  expect(await stored(admin, 1, fields.golive.id)).toBeNull();

  // The history reads them as sentences, with the old value struck through.
  await page.getByRole("tab", { name: "History" }).click();
  const history = page.locator("main .history");
  await expect(history).toContainText("changed Campaign budget (INR) from 150,000 to 175,000");
  await expect(history).toContainText("set Brand code to NOVA-AR-26 (from empty)");
  await expect(history).toContainText("cleared Go-live date (was Mon 4 Jan 2027, now empty)");
  await expect(history.locator("s.old").first()).toBeVisible();
  await shot(page, "S69", "s9-activity");
});

test("each type says in words what is wrong and keeps the focus, and nothing is stored or logged", async ({
  page,
}) => {
  const { admin, neha, fields } = await seeded();
  await openAs(page, neha, "/tasks/T-1");

  await edit(page, "Brand code").click();
  await input(page, "Brand code").fill("x".repeat(214));
  await expect(panel(page).getByText("214 of 200")).toBeVisible();
  await expect(panel(page)).toContainText(
    "Brand code must be 200 characters or fewer. Remove 14 characters.",
  );
  await saveBtn(page, "Brand code").click();
  await expect(input(page, "Brand code")).toHaveAttribute("aria-invalid", "true");
  await expect(input(page, "Brand code")).toBeFocused();

  await edit(page, "Campaign budget (INR)").click();
  await input(page, "Campaign budget (INR)").fill("1.5 lakh");
  await saveBtn(page, "Campaign budget (INR)").click();
  await expect(rowOf(page, "Campaign budget (INR)").locator(".cv-err")).toContainText(
    "Enter a number",
  );
  await edit(page, "Go-live date").click();
  await input(page, "Go-live date").fill("31 Feb 2027");
  await saveBtn(page, "Go-live date").click();
  await expect(rowOf(page, "Go-live date").locator(".cv-err")).toContainText(
    "That date does not exist.",
  );

  // An option archived while the editor was open.
  await edit(page, "Channel").click();
  await input(page, "Channel").selectOption({ label: "Print" });
  await query("UPDATE custom_field_options SET retired_at = now() WHERE id = $1", [
    fields.channel.options.Print,
  ]);
  await saveBtn(page, "Channel").click();
  await expect(rowOf(page, "Channel").locator(".cv-err")).toContainText("archived");
  await shot(page, "S69", "s5-validation");

  for (const id of [fields.brand.id, fields.budget.id, fields.golive.id, fields.channel.id]) {
    expect(await stored(admin, 1, id)).toBeNull();
    expect(await logged(admin, id)).toEqual([]);
  }
  // Escape leaves the editor without saving, and the focus returns to Edit.
  await input(page, "Brand code").press("Escape");
  await expect(edit(page, "Brand code")).toBeFocused();
});

test("saving shows its state, and a failed save keeps the typing with Try again and logs nothing", async ({
  page,
}) => {
  const { admin, neha, fields } = await seeded();
  await openAs(page, neha, "/tasks/T-1");
  await edit(page, "Campaign budget (INR)").click();
  await input(page, "Campaign budget (INR)").fill("175000");

  const release = await holdServerCalls(page);
  await saveBtn(page, "Campaign budget (INR)").click();
  await expect(input(page, "Campaign budget (INR)")).toBeDisabled();
  await expect(
    panel(page).getByRole("status").filter({ hasText: "Saving Campaign budget (INR)" }),
  ).toBeVisible();
  await shot(page, "S69", "s6-saving");
  release();
  await expect(toast(page)).toHaveText("Campaign budget (INR) saved.");

  await edit(page, "Campaign budget (INR)").click();
  await input(page, "Campaign budget (INR)").fill("190000");
  await page.unrouteAll({ behavior: "ignoreErrors" });
  const fix = await breakServerCalls(page);
  await saveBtn(page, "Campaign budget (INR)").click();
  const failed = panel(page).getByRole("alert").filter({
    hasText: "We couldn't save Campaign budget (INR).",
  });
  await expect(failed).toContainText("Nothing was changed and nothing was logged.");
  await expect(input(page, "Campaign budget (INR)")).toHaveValue("190000");
  await shot(page, "S69", "s7-failed");
  expect((await stored(admin, 1, fields.budget.id))?.number_value).toBe("175000.00");
  expect(await logged(admin, fields.budget.id)).toHaveLength(1);
  await fix();
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(toast(page)).toHaveText("Campaign budget (INR) saved.");
  expect((await stored(admin, 1, fields.budget.id))?.number_value).toBe("190000.00");
});

test("who sees the panel: the read-only view, archived fields, a Client, Simple mode, no fields", async ({
  page,
}) => {
  const { admin, neha, dev, arjun, greenleaf, fields } = await seeded();
  await setValue(admin, 1, fields.brand.id, "text_value", "NOVA-AR-26");
  await setValue(admin, 1, fields.budget.id, "number_value", "150000");
  await setValue(admin, 1, fields.channel.id, "option_id", fields.channel.options.Email);
  const legacy = await addField(admin, "Legacy PO number", "TEXT", [], true);
  await setValue(admin, 1, legacy.id, "text_value", "PO-2291");
  await addField(admin, "Old unused", "TEXT", [], true);

  // A watcher sees the panel as text, with who to ask.
  await query(
    `INSERT INTO task_watchers (id, workspace_id, task_id, membership_id)
     VALUES ($1, $2, $3, $4)`,
    [randomUUID(), admin.workspaceId, await taskId(admin, 1), dev.membershipId],
  );
  await openAs(page, dev, "/tasks/T-1");
  await expect(panel(page)).toContainText(
    "You can view these fields but not change them. Ask the owner, Neha Iyer, or the Manager,",
  );
  await expect(panel(page).getByRole("button", { name: /^Edit / })).toHaveCount(0);
  await expect(rowOf(page, "Go-live date").locator(".cv-v")).toHaveText("Not set");
  await shot(page, "S69", "s10-read-only");

  // The owner, the client's Manager and an Admin may edit; the archived field
  // is listed read-only, and one with no value is not listed.
  await openAs(page, arjun, "/tasks/T-1");
  await expect(edit(page, "Brand code")).toBeVisible();
  await expect(panel(page).getByRole("heading", { name: "Archived fields" })).toBeVisible();
  await expect(panel(page)).toContainText("PO-2291");
  await expect(panel(page)).toContainText(
    "Archived by Priya Sharma on Thu 10 Dec 2026. The value is kept and can't be changed.",
  );
  await expect(panel(page)).not.toContainText("Old unused");
  await expect(edit(page, "Legacy PO number")).toHaveCount(0);
  await shot(page, "S69", "s11-archived");

  // A Client sees nothing of it, and the portal activity names no field.
  const asha = await addClientUser(admin, "Asha Rao", greenleaf);
  await openAs(page, asha, "/portal/tasks/T-1");
  await expect(page.locator("main h1")).toBeVisible();
  await expect(page.locator("main")).not.toContainText("Custom fields");
  await expect(page.locator("main")).not.toContainText("NOVA-AR-26");
  await expect(page.locator("main")).not.toContainText("PO-2291");
  await shot(page, "S69", "s12-client-view");

  // Simple mode: no panel; the values are kept.
  await query("UPDATE workspaces SET advanced_mode = false WHERE id = $1", [admin.workspaceId]);
  await openAs(page, neha, "/tasks/T-1");
  await expect(page.getByRole("heading", { name: "Custom fields" })).toHaveCount(0);
  expect((await stored(admin, 1, fields.brand.id))?.text_value).toBe("NOVA-AR-26");
  await shot(page, "S69", "s13-simple-mode");
});

test("with no field defined the panel says so: a link for an Admin, whom to ask for the rest", async ({
  page,
}) => {
  const { admin, neha } = await seeded({ fields: false });
  await openAs(page, admin, "/tasks/T-1");
  await expect(panel(page)).toContainText("No custom fields yet. Define fields such as");
  await panel(page).getByRole("link", { name: "Define custom fields" }).click();
  await expect(page).toHaveURL(/\/settings\/custom-fields$/);
  await openAs(page, neha, "/tasks/T-1");
  await expect(panel(page)).toContainText("No custom fields yet. Ask an Admin (Priya Sharma) to define them.");
  await expect(panel(page).getByRole("link")).toHaveCount(0);
  await shot(page, "S69", "s1-no-fields");
});

test("the panel loads apart: when it cannot load the task works and Try again brings it back", async ({
  page,
}) => {
  const { admin, neha, fields } = await seeded();
  await setValue(admin, 1, fields.brand.id, "text_value", FORCED_FAILURE);
  await openAs(page, neha, "/tasks/T-1");
  await expect(page.getByRole("heading", { level: 1, name: "Q1 social calendar" })).toBeVisible();
  const failed = panel(page).getByRole("alert").filter({
    hasText: "We couldn't load the custom fields.",
  });
  await expect(failed).toContainText("Your values are safe. The rest of the task is shown.");
  await shot(page, "S69", "s14-panel-loading-error");

  await query("DELETE FROM custom_field_values WHERE workspace_id = $1", [admin.workspaceId]);
  const release = await holdServerCalls(page);
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(panel(page).getByText("Loading custom fields")).toBeVisible();
  await shot(page, "S69", "s14-panel-loading");
  release();
  await expect(rowOf(page, "Brand code").locator(".cv-v")).toHaveText("Not set");
});

// ---- Criterion 2: filtering ----

const bar = (page: Page) => page.getByTestId("filter-bar");
const list = (page: Page) => page.locator("main").getByRole("link", { name: /^(Q1|Nova|Print|Plain)/ });

/** Four tasks, three of them filled in. */
async function filterWorld() {
  const w = await seeded();
  const { admin, neha, greenleaf, fields } = w;
  await addTasks(admin, [
    { title: "Nova reel cut-downs", owner: neha, clientId: greenleaf, status: "Not started" },
    { title: "Print run for Nova", owner: neha, clientId: greenleaf, status: "In progress" },
    { title: "Plain task without fields", owner: neha, clientId: greenleaf },
  ]);
  const old = await addField(admin, "Legacy PO number", "TEXT", [], true);
  await setValue(admin, 1, fields.brand.id, "text_value", "NOVA-AR-26");
  await setValue(admin, 1, fields.budget.id, "number_value", "150000");
  await setValue(admin, 1, fields.channel.id, "option_id", fields.channel.options.Instagram);
  await setValue(admin, 2, fields.brand.id, "text_value", "nova-reel");
  await setValue(admin, 2, fields.budget.id, "number_value", "60000");
  await setValue(admin, 2, fields.channel.id, "option_id", fields.channel.options.Email);
  await setValue(admin, 3, fields.brand.id, "text_value", "PRINT-9");
  await setValue(admin, 3, fields.budget.id, "number_value", "500000");
  await setValue(admin, 3, fields.channel.id, "option_id", fields.channel.options.Print);
  await setValue(admin, 3, old.id, "text_value", "PO-2291");
  return { ...w, old };
}

const titles = async (page: Page) =>
  (await list(page).allTextContents()).map((text) => text.trim()).sort();

test("a Custom fields filter by each type is ANDed with the other filters, shown as chips, and in the address", async ({
  page,
}) => {
  const { admin, fields } = await filterWorld();
  await openAs(page, admin, "/tasks");
  const narrow = isNarrow(page);

  if (narrow) {
    await bar(page).getByRole("button", { name: /^Filters/ }).click();
    const sheet = page.getByRole("dialog", { name: "Filters" });
    await sheet.locator("summary", { hasText: "Custom fields" }).click();
    await shot(page, "S69", "s24-mobile-filter-sheet");
    await shot(page, "S69", "s15-filter-menu");
    await sheet.locator("summary", { hasText: "Brand code" }).click();
    await sheet
      .getByRole("group", { name: "Brand code filter" })
      .getByLabel("Contains")
      .fill("nova");
    await sheet.locator("summary", { hasText: "Campaign budget (INR)" }).click();
    const budget = sheet.getByRole("group", { name: "Campaign budget (INR) filter" });
    await budget.getByLabel("Min").fill("50000");
    await budget.getByLabel("Max").fill("200000");
    await shot(page, "S69", "s24-mobile-filter-sheet-filled");
    await shot(page, "S69", "s16-filter-types");
    await sheet.getByRole("button", { name: /^Show \d+ tasks?$/ }).click();
  } else {
    await bar(page).getByRole("button", { name: "Custom fields" }).click();
    const menu = bar(page).getByRole("group", { name: "Custom fields filter" });
    await expect(menu.getByRole("button")).toHaveText([
      /Brand code/,
      /Campaign budget \(INR\)/,
      /Go-live date/,
      /Channel/,
      /Legacy PO number \(archived\)/,
    ]);
    await expect(menu).toContainText("Archived fields with values");
    await shot(page, "S69", "s15-filter-menu");
    await menu.getByRole("button", { name: /^Brand code/ }).click();
    await expect(menu).toContainText("Not case sensitive. Matches anywhere in the value.");
    await shot(page, "S69", "s16-filter-types");
    await menu.getByLabel("Contains").fill("nova");
    await menu.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(new RegExp(`cf\\.${fields.brand.id}=nova`));
    await bar(page).getByRole("button", { name: /^Custom fields/ }).click();
    await bar(page).getByRole("button", { name: /^Campaign budget/ }).click();
    await bar(page).getByLabel("Min").fill("50000");
    await bar(page).getByLabel("Max").fill("200000");
    await bar(page).getByRole("button", { name: "Apply" }).click();
  }
  await expect(page).toHaveURL(new RegExp(`cf\\.${fields.budget.id}=50000\\.\\.200000`));
  expect(await titles(page)).toEqual(["Nova reel cut-downs", "Q1 social calendar"]);
  const chips = bar(page).getByRole("list", { name: "Active filters" });
  await expect(chips).toContainText("Brand code contains");
  await expect(chips).toContainText("nova");
  await expect(chips).toContainText("50,000 to 200,000");
  await expect(bar(page).locator(".tf-count")).toContainText("2 of 4 tasks match");
  await shot(page, "S69", "s18-combined");

  // A chip removes its own filter, and only that one.
  await chips.getByRole("button", { name: "Remove Brand code filter" }).click();
  await expect(page).not.toHaveURL(new RegExp(`cf\\.${fields.brand.id}`));
  await expect(page).toHaveURL(new RegExp(`cf\\.${fields.budget.id}=`));
  await expect(chips).not.toContainText("Brand code");
  await expect(chips).toContainText("50,000 to 200,000");
});

test("a filter that matches nothing names the field filters and clears them on their own", async ({
  page,
}) => {
  const { admin, fields } = await filterWorld();
  await openAs(
    page,
    admin,
    `/tasks?cf.${fields.budget.id}=1000000..&cf.${fields.channel.id}=${fields.channel.options.Print}`,
  );
  const empty = page.locator("main .empty");
  await expect(empty.getByRole("heading", { name: "No tasks match these custom field filters" })).toBeVisible();
  await expect(empty).toContainText("Tasks without a value never match a field filter.");
  await shot(page, "S69", "s19-empty-result");
  await empty.getByRole("link", { name: "Clear custom field filters" }).click();
  await expect(page).not.toHaveURL(/cf\./);
  expect((await titles(page)).length).toBe(4);
});

test("a filter popover says in words what is wrong and does not apply it", async ({ page }) => {
  const { admin, fields } = await filterWorld();
  await openAs(page, admin, "/tasks");
  if (isNarrow(page)) {
    // The sheet takes a valid change as it is typed and says what is wrong at once.
    await bar(page).getByRole("button", { name: /^Filters/ }).click();
    const sheet = page.getByRole("dialog", { name: "Filters" });
    await sheet.locator("summary", { hasText: "Custom fields" }).click();
    await sheet.locator("summary", { hasText: "Campaign budget (INR)" }).click();
    const budget = sheet.getByRole("group", { name: "Campaign budget (INR) filter" });
    await budget.getByLabel("Min").fill("a lot");
    await expect(budget).toContainText("Min must be a number, for example 50000.");
    await budget.getByLabel("Min").fill("200000");
    await budget.getByLabel("Max").fill("50000");
    await expect(budget).toContainText("Min can't be larger than Max.");
    await shot(page, "S69", "s17-filter-errors");
    return;
  }
  await bar(page).getByRole("button", { name: "Custom fields" }).click();
  await bar(page).getByRole("button", { name: /^Campaign budget/ }).click();
  await bar(page).getByLabel("Min").fill("a lot");
  await bar(page).getByRole("button", { name: "Apply" }).click();
  await expect(bar(page)).toContainText("Min must be a number, for example 50000.");
  await bar(page).getByLabel("Min").fill("200000");
  await bar(page).getByLabel("Max").fill("50000");
  await bar(page).getByRole("button", { name: "Apply" }).click();
  await expect(bar(page)).toContainText("Min can't be larger than Max.");
  await shot(page, "S69", "s17-filter-errors");
  await expect(page).not.toHaveURL(new RegExp(`cf\\.${fields.budget.id}`));
});

test("a view keeps its field filters, still works after the field is archived, and is held back in Simple mode", async ({
  page,
}) => {
  const { admin, fields, old } = await filterWorld();
  // In the order the app itself saves them; any other reads as "you changed it".
  const search = [`cf.${fields.brand.id}=nova`, `cf.${fields.budget.id}=50000..200000`]
    .sort()
    .join("&");
  const id = await addSavedView(admin, "TASKS", "Nova big budgets", search);
  await openAs(page, admin, `/tasks?savedView=${id}&${search}`);
  const strip = page.getByTestId("viewing");
  await expect(strip).toContainText("Nova big budgets");
  expect(await titles(page)).toEqual(["Nova reel cut-downs", "Q1 social calendar"]);
  await shot(page, "S69", "s20-saved-view");

  // Archive a field a view filters by: it keeps working, named as archived.
  await addSavedView(admin, "TASKS", "Open POs", `cf.${old.id}=PO-22`);
  const second = await query<{ id: string }>(
    "SELECT id FROM saved_views WHERE workspace_id = $1 AND name = 'Open POs'",
    [admin.workspaceId],
  );
  await openAs(page, admin, `/tasks?savedView=${second[0].id}&cf.${old.id}=PO-22`);
  await expect(bar(page).getByRole("list", { name: "Active filters" })).toContainText(
    "Legacy PO number (archived) contains",
  );
  expect(await titles(page)).toEqual(["Print run for Nova"]);
  // The view says so (S127, mockup state 21).
  await expect(
    page.getByTestId("saved-views").getByRole("status").filter({ hasText: "archived" }),
  ).toHaveText(
    "Legacy PO number was archived on Thu 10 Dec 2026. This view still filters on its kept values.",
  );
  await shot(page, "S69", "s21-view-field-archived");

  // Simple mode: the filters are ignored, said so, and the view cannot be re-saved.
  await query("UPDATE workspaces SET advanced_mode = false WHERE id = $1", [admin.workspaceId]);
  await openAs(page, admin, `/tasks?savedView=${id}&${search}`);
  await expect(page.locator("main .tf-notice")).toContainText(
    "custom fields are off in Simple mode",
  );
  await expect(page.getByTestId("hidden-custom")).toContainText(
    "has field filters that apply again in Advanced mode",
  );
  await expect(page.getByRole("button", { name: "Save view" })).toBeDisabled();
  await expect(bar(page).getByRole("button", { name: /^Custom fields/ })).toHaveCount(0);
  expect((await titles(page)).length).toBe(4);
  await shot(page, "S69", "s22-view-simple-mode");
  const [view] = await query<{ query: string }>(
    "SELECT query FROM saved_views WHERE id = $1",
    [id],
  );
  expect(view.query).toContain("cf.");
});

test("no custom field filter is offered without fields, in Simple mode or to a Client", async ({
  page,
}) => {
  const { admin, neha } = await seeded({ fields: false });
  await openAs(page, admin, "/tasks");
  if (!isNarrow(page)) {
    await bar(page).getByRole("button", { name: "Custom fields" }).click();
    await expect(bar(page)).toContainText("None defined yet");
  }
  await query("UPDATE workspaces SET advanced_mode = false WHERE id = $1", [admin.workspaceId]);
  await openAs(page, neha, `/tasks?cf.${randomUUID()}=x`);
  await expect(bar(page).getByRole("button", { name: /^Custom fields/ })).toHaveCount(0);
  await expect(page.locator("main .tf-notice")).toContainText("custom fields are off in Simple mode");
});
