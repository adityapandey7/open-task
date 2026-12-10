// S16: task detail, edit and reassign.
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addMember,
  addProject,
  addTasks,
  alert,
  holdNavigation,
  openAs,
  shot,
  signIn,
  status,
  statusIds,
  studio,
} from "./client-work-db";
import {
  breakServerCalls,
  button,
  captureCall,
  heading,
  holdServerCalls,
} from "./helpers";

const field = (page: Page, label: string) =>
  page.locator("main form.form").getByLabel(label);
const details = (page: Page) =>
  page
    .locator('main section[aria-label="Task details"] dd')
    .filter({ visible: true });
const editLink = (page: Page, name = "Edit task") =>
  page.locator("main").getByRole("link", { name, exact: true });
const save = (page: Page) => button(page, "Save changes");
const PROGRESS = "Update status and dates";

const stored = async (workspaceId: string) =>
  (
    await query<Record<string, string | null>>(
      `SELECT t.title, t.description, t.owner_id, t.assigned_by_id,
              t.visibility, t.priority, s.name::text AS status,
              t.start_date::text, t.due_date::text
       FROM tasks t JOIN task_statuses s ON s.id = t.status_id
       WHERE t.workspace_id = $1 AND t.number = 1`,
      [workspaceId],
    )
  )[0];

const loggedFields = async (workspaceId: string) =>
  (
    await query<{ field: string }>(
      "SELECT field FROM activity_entries WHERE workspace_id = $1 ORDER BY field",
      [workspaceId],
    )
  ).map((row) => row.field);

/** The mockup's task, as T-1, owned by Neha. */
async function banner() {
  const all = await studio();
  const { admin, greenleaf } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const farah = await addMember(admin, "Farah Khan", "GUEST");
  const diwali = await addProject(admin, greenleaf, "Diwali campaign");
  await addTasks(admin, [
    {
      title: "Design Diwali hamper banner set",
      description:
        "Three sizes for the website and two for social. Use the approved festive palette.\n\nCopy comes from the client brief of 4 Dec.",
      owner: neha,
      clientId: greenleaf,
      projectId: diwali,
      priority: "HIGH",
      start: "2026-12-10",
      due: "2026-12-15",
    },
  ]);
  return { ...all, neha, farah };
}

// Acceptance criterion 1.
test("an Admin edits every field, and it is saved and logged", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { admin, farah, greenleaf } = await banner();
  await openAs(page, admin, "/tasks/T-1");
  await expect(heading(page, "Design Diwali hamper banner set")).toBeVisible();
  await expect(details(page)).toHaveText([
    "Neha Iyer",
    "Priya Sharma",
    "High",
    "10 Dec 2026",
    "15 Dec 2026",
    "GreenLeaf Foods",
    "Diwali campaign",
    "Internal",
  ]);
  await expect(
    page.locator("main").getByRole("link", { name: "GreenLeaf Foods" }),
  ).toHaveAttribute("href", `/clients/${greenleaf}`);
  await shot(page, "S16");

  await editLink(page).click();
  await expect(heading(page, "Edit task")).toBeVisible();
  await expect(
    page.locator("main .phead p").filter({ visible: true }),
  ).toHaveText("T-1 in GreenLeaf Foods / Diwali campaign");
  await expect(field(page, "Owner").locator("option")).toHaveText([
    "Priya Sharma",
    "Arjun Mehta",
    "Rahul Verma",
    "Neha Iyer",
    "Farah Khan (Guest)",
  ]);
  await expect(page.locator("main form.form")).toContainText(
    "Changes to you if you change the owner.",
  );
  await expect(page.locator("main form.form")).toContainText(
    "People at GreenLeaf Foods will be able to see this task.",
  );
  await shot(page, "S16", "edit");

  await field(page, "Title").fill("Hamper banners");
  await field(page, "Description").fill("Five sizes.");
  await field(page, "Owner").selectOption({ label: "Farah Khan (Guest)" });
  await expect(page.locator("main form.form")).toContainText(
    "Priya Sharma (you)",
  );
  await expect(page.locator("main form.form")).toContainText(
    "Updated when you save a new owner.",
  );
  await field(page, "Status").selectOption({ label: "In progress" });
  await field(page, "Priority").selectOption({ label: "Urgent" });
  await field(page, "Start date").fill("2026-12-11");
  await field(page, "Due date").fill("2026-12-18");
  await page.getByRole("radio", { name: /^Shared/ }).check();

  const restore = await breakServerCalls(page);
  await save(page).click();
  await expect(alert(page)).toHaveText(
    "We could not save your changes. Please try again.",
  );
  await expect(field(page, "Title")).toHaveValue("Hamper banners");
  await shot(page, "S16", "not-saved");
  await restore();

  const release = await holdServerCalls(page);
  await save(page).click();
  await expect(button(page, "Saving...")).toBeDisabled();
  await expect(button(page, "Cancel")).toBeDisabled();
  await shot(page, "S16", "saving");
  release();

  await expect(
    status(page).filter({ hasText: "Changes saved." }),
  ).toBeVisible();
  await expect(page).toHaveURL("/tasks/T-1");
  await expect(heading(page, "Hamper banners")).toBeVisible();
  await expect(details(page)).toHaveText([
    "Farah Khan",
    "Priya Sharma",
    "Urgent",
    "11 Dec 2026",
    "18 Dec 2026",
    "GreenLeaf Foods",
    "Diwali campaign",
    "Shared",
  ]);
  await expect(page.locator("main .pill").filter({ visible: true })).toHaveText(
    "In progress",
  );
  await shot(page, "S16", "saved");
  expect(await stored(admin.workspaceId)).toEqual({
    title: "Hamper banners",
    description: "Five sizes.",
    owner_id: farah.membershipId,
    assigned_by_id: admin.membershipId,
    visibility: "SHARED",
    priority: "URGENT",
    status: "In progress",
    start_date: "2026-12-11",
    due_date: "2026-12-18",
  });
  // Seeded by the Admin, so who assigned it does not change.
  expect(await loggedFields(admin.workspaceId)).toEqual([
    "description",
    "dueDate",
    "owner",
    "priority",
    "startDate",
    "status",
    "title",
    "visibility",
  ]);

  // The banner is said once, and the form comes back with the saved values.
  await editLink(page).click();
  await expect(field(page, "Title")).toHaveValue("Hamper banners");
  await expect(save(page)).toBeEnabled();
  await field(page, "Title").fill("Abandoned");
  await button(page, "Cancel").click();
  await expect(page).toHaveURL("/tasks/T-1");
  await editLink(page).click();
  await expect(field(page, "Title")).toHaveValue("Hamper banners");
  expect(errors).toEqual([]);
});

// Acceptance criterion 1.
test("an assigned Manager edits too, and becomes who assigned it", async ({
  page,
}) => {
  const { admin, arjun, rahul } = await banner();
  await openAs(page, arjun, "/tasks/T-1/edit");
  await field(page, "Owner").selectOption({ label: "Arjun Mehta" });
  await save(page).click();
  await expect(
    status(page).filter({ hasText: "Changes saved." }),
  ).toBeVisible();
  expect(await stored(admin.workspaceId)).toMatchObject({
    owner_id: arjun.membershipId,
    assigned_by_id: arjun.membershipId,
  });
  expect(await loggedFields(admin.workspaceId)).toEqual([
    "assignedBy",
    "owner",
  ]);
  // Rahul manages this client too.
  await openAs(page, rahul, "/tasks/T-1");
  await expect(editLink(page)).toBeVisible();
});

// Acceptance criterion 2.
test("a Member changes status and dates on their own task only", async ({
  page,
}) => {
  const { admin, neha } = await banner();
  await openAs(page, neha, "/tasks/T-1");
  await expect(editLink(page)).toHaveCount(0);
  await shot(page, "S16", "member");
  await editLink(page, PROGRESS).click();
  await expect(heading(page, PROGRESS)).toBeVisible();
  for (const label of ["Title", "Description", "Owner", "Priority"]) {
    await expect(field(page, label)).toHaveCount(0);
  }
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expect(page.locator("main form.form")).toContainText(
    "Ask an Admin or Manager to change anything else.",
  );
  await shot(page, "S16", "progress");

  // Anything else, sent by hand, is refused whole.
  const forge = await captureCall(page, "Save changes");
  const completed = (await statusIds(admin)).get("Completed")!;
  for (const extra of [{ title: "Forged" }, { ownerId: admin.membershipId }]) {
    const reply = await forge(page.request, [
      neha.membershipId,
      "T-1",
      0,
      { statusId: completed, ...extra },
    ]);
    expect(await reply.text()).toContain('"status":"not-allowed"');
  }
  expect(await loggedFields(admin.workspaceId)).toEqual([]);

  await openAs(page, neha, "/tasks/T-1/edit");
  await field(page, "Status").selectOption({ label: "Completed" });
  await field(page, "Due date").fill("2026-12-20");
  await save(page).click();
  await expect(
    status(page).filter({ hasText: "Changes saved." }),
  ).toBeVisible();
  await expect(page.locator("main .pill").filter({ visible: true })).toHaveText(
    "Completed",
  );
  await shot(page, "S16", "progress-saved");
  expect(await stored(admin.workspaceId)).toMatchObject({
    status: "Completed",
    due_date: "2026-12-20",
    title: "Design Diwali hamper banner set",
  });

  // Another Member: not found, and a hand-sent change is denied.
  const dev = await addMember(admin, "Dev Patel", "MEMBER");
  await signIn(page, dev);
  for (const path of ["/tasks/T-1", "/tasks/T-1/edit"]) {
    await page.goto(path);
    await expect(heading(page, "Page not found")).toBeVisible();
  }
  const reply = await forge(page.request, [
    dev.membershipId,
    "T-1",
    1,
    { statusId: completed },
  ]);
  expect(await reply.text()).toContain('"status":"denied"');
});

// Acceptance criterion 2 (state 22).
test("a task reassigned while the form is open saves nothing", async ({
  page,
}) => {
  const { admin, neha, farah } = await banner();
  await openAs(page, neha, "/tasks/T-1/edit");
  await field(page, "Status").selectOption({ label: "Completed" });
  await query("UPDATE tasks SET owner_id = $1 WHERE workspace_id = $2", [
    farah.membershipId,
    admin.workspaceId,
  ]);
  await save(page).click();
  await expect(alert(page)).toHaveText(
    "Your changes were not saved. This task is no longer assigned to you.",
  );
  await shot(page, "S16", "no-longer-yours");
  expect(await stored(admin.workspaceId)).toMatchObject({
    status: "Not started",
  });
  await page.getByRole("link", { name: "Go to Tasks" }).click();
  await expect(page).toHaveURL("/tasks");
});

// Acceptance criterion 3.
test("a Guest sees only their own task and changes status and dates", async ({
  page,
}) => {
  const { admin, farah, greenleaf } = await banner();
  await signIn(page, farah);
  for (const path of ["/tasks/T-1", "/tasks/T-1/edit", "/tasks/T-999"]) {
    await page.goto(path);
    await expect(heading(page, "Page not found")).toBeVisible();
  }
  await shot(page, "S16", "not-found");

  await addTasks(admin, [
    {
      title: "Retouch hamper product photos",
      owner: farah,
      clientId: greenleaf,
    },
  ]);
  await openAs(page, farah, "/tasks/T-2");
  // Names only: a Guest cannot open a client.
  await expect(details(page).nth(5)).toHaveText("GreenLeaf Foods");
  await expect(details(page).getByRole("link")).toHaveCount(0);
  await expect(editLink(page)).toHaveCount(0);
  await shot(page, "S16", "guest");
  await editLink(page, PROGRESS).click();
  await expect(field(page, "Title")).toHaveCount(0);
  await expect(field(page, "Owner")).toHaveCount(0);
  await field(page, "Status").selectOption({ label: "In progress" });
  await field(page, "Start date").fill("2026-12-11");
  await save(page).click();
  await expect(
    status(page).filter({ hasText: "Changes saved." }),
  ).toBeVisible();
  await expect(details(page).nth(3)).toHaveText("11 Dec 2026");
});

// Acceptance criterion 4.
test("a due date before the start date is rejected", async ({ page }) => {
  const { admin, neha } = await banner();
  for (const [user, name] of [
    [admin, "invalid-dates"],
    [neha, "progress-invalid"],
  ] as const) {
    await openAs(page, user, "/tasks/T-1/edit");
    await field(page, "Status").selectOption({ label: "Completed" });
    await field(page, "Start date").fill("2026-12-15");
    await field(page, "Due date").fill("2026-12-10");
    await save(page).click();
    await expect(alert(page)).toHaveText(
      "Due date cannot be before the start date.",
    );
    await expect(field(page, "Due date")).toBeFocused();
    await shot(page, "S16", name);
    expect(await stored(admin.workspaceId)).toMatchObject({
      status: "Not started",
      due_date: "2026-12-15",
    });
  }
});

test("a stale form does not overwrite a newer change", async ({ page }) => {
  const { admin, arjun } = await banner();
  await openAs(page, admin, "/tasks/T-1/edit");
  await field(page, "Title").fill("My version");
  const other = await page.context().browser()!.newContext({
    baseURL: test.info().project.use.baseURL,
  });
  const theirs = await other.newPage();
  await openAs(theirs, arjun, "/tasks/T-1/edit");
  await field(theirs, "Title").fill("Their version");
  await save(theirs).click();
  await expect(
    status(theirs).filter({ hasText: "Changes saved." }),
  ).toBeVisible();
  await other.close();

  await save(page).click();
  await expect(alert(page)).toContainText(
    "Your changes were not saved. This task was changed while you were editing it.",
  );
  await expect(field(page, "Title")).toHaveValue("My version");
  await expect(button(page, "Load the latest version")).toBeFocused();
  await shot(page, "S16", "conflict");
  expect(await stored(admin.workspaceId)).toMatchObject({
    title: "Their version",
  });
  await button(page, "Load the latest version").click();
  await expect(field(page, "Title")).toHaveValue("Their version");
});

test("title length counts characters, and no client means no sharing", async ({
  page,
}) => {
  const { admin } = await banner();
  await addTasks(admin, [{ title: "Renew licences", owner: admin }]);
  await openAs(page, admin, "/tasks/T-2");
  await expect(details(page)).toHaveText([
    "Priya Sharma",
    "Priya Sharma",
    "Medium",
    "Not set",
    "Not set",
    "No client",
    "No project",
    "Internal",
  ]);
  await expect(page.getByText("No description.")).toBeVisible();
  await shot(page, "S16", "empty-fields");
  await editLink(page).click();
  await expect(page.getByRole("radio", { name: /^Shared/ })).toBeDisabled();
  await expect(page.locator("main form.form")).toContainText(
    "Not available: this task has no client.",
  );

  await field(page, "Title").fill("");
  await save(page).click();
  await expect(alert(page)).toHaveText("Enter a title.");
  // 201 characters, 402 UTF-16 units.
  await field(page, "Title").fill("\u{1F600}".repeat(201));
  await save(page).click();
  await expect(alert(page)).toHaveText("Use 200 characters or fewer.");
  await field(page, "Title").fill("\u{1F600}".repeat(200));
  await shot(page, "S16", "long-title");
  await save(page).click();
  await expect(
    status(page).filter({ hasText: "Changes saved." }),
  ).toBeVisible();
  const [{ length }] = await query<{ length: number }>(
    "SELECT char_length(title) AS length FROM tasks WHERE workspace_id = $1 AND number = 2",
    [admin.workspaceId],
  );
  expect(length).toBe(200);
  await shot(page, "S16", "long-title-saved");
});

test("a deactivated owner is flagged until reassigned", async ({ page }) => {
  const { admin, neha } = await banner();
  await query("UPDATE memberships SET deactivated_at = now() WHERE id = $1", [
    neha.membershipId,
  ]);
  await openAs(page, admin, "/tasks/T-1");
  await expect(page.getByRole("note")).toHaveText(
    "The owner is deactivated. Choose a new owner so this task does not stall.",
  );
  await expect(details(page).first()).toHaveText("Neha Iyer (deactivated)");
  await shot(page, "S16", "owner-deactivated");
});

test("the task page shows loading", async ({ page }) => {
  const { admin } = await banner();
  await openAs(page, admin, "/tasks");
  const release = await holdNavigation(page, "/tasks/T-1");
  await page
    .locator("main")
    .getByRole("link", { name: "Design Diwali hamper banner set" })
    .click();
  await expect(status(page)).toHaveText("Loading task...");
  await shot(page, "S16", "loading");
  release();
  await expect(heading(page, "Design Diwali hamper banner set")).toBeVisible();
});
