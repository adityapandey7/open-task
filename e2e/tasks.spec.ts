// S15: create and assign a task.
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addMember,
  addProject,
  alert,
  holdNavigation,
  newAdmin,
  openAs,
  row,
  shot,
  signIn,
  status,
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
  page.locator("main").getByLabel(label);
const title = (page: Page) => field(page, "Title");
const client = (page: Page) => field(page, "Client");
const project = (page: Page) => field(page, "Project");
const owner = (page: Page) => field(page, "Owner");
const submit = (page: Page) => button(page, "Create task");
const options = (page: Page, label: string) =>
  field(page, label).locator("option");
const form = (page: Page) => page.locator("main form.form");
const facts = (page: Page) =>
  page.locator('main section[aria-label="Task details"]').filter({
    visible: true,
  });
const rowLinks = (page: Page) =>
  page.locator("main li.row a").filter({ visible: true });
const newTaskLink = (page: Page) =>
  page.locator("main").getByRole("link", { name: "New task" });

const tasksOf = (workspaceId: string) =>
  query<{
    number: number;
    title: string;
    owner_id: string;
    assigned_by_id: string;
    visibility: string;
    priority: string;
    status: string;
    client_id: string | null;
    project_id: string | null;
    start_date: string | null;
    due_date: string | null;
  }>(
    `SELECT t.number, t.title, t.owner_id, t.assigned_by_id, t.visibility,
            t.priority, s.name::text AS status, t.client_id, t.project_id,
            t.start_date::text, t.due_date::text
     FROM tasks t JOIN task_statuses s ON s.id = t.status_id
     WHERE t.workspace_id = $1 ORDER BY t.number`,
    [workspaceId],
  );

/** The studio of the mockup, with its people and projects. */
async function agency() {
  const all = await studio();
  const { admin, greenleaf, northstar } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const farah = await addMember(admin, "Farah Khan", "GUEST");
  const diwali = await addProject(admin, greenleaf, "Diwali campaign");
  await addProject(admin, greenleaf, "Monthly social media");
  await addProject(admin, greenleaf, "Packaging refresh");
  await addProject(admin, northstar, "Annual health camp");
  return { ...all, neha, farah, diwali };
}

const ALL_PEOPLE = [
  "Priya Sharma",
  "Arjun Mehta",
  "Rahul Verma",
  "Neha Iyer",
  "Farah Khan (Guest)",
];

// Acceptance criterion 1.
test("an Admin chooses from dropdowns of what exists", async ({ page }) => {
  const { admin } = await agency();
  await openAs(page, admin, "/tasks");
  await newTaskLink(page).click();
  await expect(page).toHaveURL("/tasks/new");
  await expect(heading(page, "New task")).toBeVisible();

  await expect(options(page, "Client")).toHaveText([
    "No client (internal work)",
    "All clients (one task each)",
    "Acme Retail",
    "GreenLeaf Foods",
    "Northstar Clinics",
    "Tidal Fitness",
  ]);
  await expect(project(page)).toBeDisabled();
  await expect(options(page, "Project")).toHaveText(["Choose a client first"]);
  // No client: Managers could not see the task.
  await expect(options(page, "Owner")).toHaveText([
    "Priya Sharma",
    "Neha Iyer",
    "Farah Khan (Guest)",
  ]);
  await expect(options(page, "Status")).toHaveText([
    "Not started",
    "In progress",
    "Under review",
    "Waiting for client",
    "Changes requested",
    "Parked",
    "Completed",
  ]);
  await expect(options(page, "Priority")).toHaveText([
    "Low",
    "Medium",
    "High",
    "Urgent",
  ]);
  await expect(field(page, "Priority")).toHaveValue("MEDIUM");
  await expect(form(page)).toContainText("Priya Sharma (you)");
  await expect(form(page)).toContainText(
    "New tasks are Internal: clients cannot see them.",
  );
  await shot(page, "S15");

  await client(page).selectOption({ label: "GreenLeaf Foods" });
  await expect(options(page, "Project")).toHaveText([
    "No project",
    "Diwali campaign",
    "Monthly social media",
    "Packaging refresh",
  ]);
  await expect(options(page, "Owner")).toHaveText(ALL_PEOPLE);
  await project(page).selectOption({ label: "Diwali campaign" });
  await owner(page).selectOption({ label: "Arjun Mehta" });

  // Changing the client clears the project and re-checks the owner.
  await client(page).selectOption({ label: "Northstar Clinics" });
  await expect(project(page)).toHaveValue("");
  await expect(options(page, "Owner")).toHaveText(
    ALL_PEOPLE.filter((name) => name !== "Arjun Mehta"),
  );
  await expect(owner(page)).toHaveValue(admin.membershipId);
});

// Acceptance criterion 1.
test("a Manager chooses only among assigned clients", async ({ page }) => {
  const { admin, arjun } = await agency();
  await openAs(page, arjun, "/tasks/new");
  await expect(options(page, "Client")).toHaveText([
    "Choose a client",
    "All clients (one task each)",
    "Acme Retail",
    "GreenLeaf Foods",
  ]);
  await expect(owner(page)).toHaveValue(arjun.membershipId);
  await shot(page, "S15", "manager");

  await title(page).fill("Needs a client");
  await submit(page).click();
  await expect(alert(page)).toHaveText("Choose a client.");
  await expect(client(page)).toBeFocused();
  await shot(page, "S15", "client-missing");

  await client(page).selectOption({ label: "Acme Retail" });
  // Rahul manages other clients, not this one.
  await expect(options(page, "Owner")).toHaveText(
    ALL_PEOPLE.filter((name) => name !== "Rahul Verma"),
  );
  await submit(page).click();
  await expect(status(page)).toHaveText(
    "T-1 created and assigned to Arjun Mehta.",
  );
  expect(await tasksOf(admin.workspaceId)).toMatchObject([
    { owner_id: arjun.membershipId, assigned_by_id: arjun.membershipId },
  ]);
});

// Acceptance criterion 2.
test("a new task has one owner, an assigner, an ID and its defaults", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { admin, neha, greenleaf, diwali } = await agency();
  await openAs(page, admin, "/tasks/new");
  await title(page).fill("Design Diwali hamper banner set");
  await field(page, "Description").fill(
    "Three sizes for the website and two for social.",
  );
  await client(page).selectOption({ label: "GreenLeaf Foods" });
  await project(page).selectOption({ label: "Diwali campaign" });
  await owner(page).selectOption({ label: "Neha Iyer" });
  await field(page, "Priority").selectOption({ label: "High" });
  await field(page, "Start date").fill("2026-12-10");
  await field(page, "Due date").fill("2026-12-15");
  await shot(page, "S15", "filled");

  const restore = await breakServerCalls(page);
  await submit(page).click();
  await expect(alert(page)).toHaveText(
    "We could not create the task. Please try again.",
  );
  await expect(title(page)).toHaveValue("Design Diwali hamper banner set");
  await shot(page, "S15", "not-saved");
  await restore();

  const release = await holdServerCalls(page);
  await submit(page).click();
  await expect(button(page, "Creating...")).toBeDisabled();
  await expect(button(page, "Cancel")).toBeDisabled();
  await shot(page, "S15", "creating");
  release();

  await expect(status(page)).toHaveText(
    "T-1 created and assigned to Neha Iyer.",
  );
  await expect(page).toHaveURL("/tasks/T-1");
  await expect(heading(page, "Design Diwali hamper banner set")).toBeVisible();
  await expect(facts(page).locator("dd")).toHaveText([
    "Neha Iyer",
    "Priya Sharma",
    "High",
    "10 Dec 2026",
    "15 Dec 2026",
    "GreenLeaf Foods",
    "Diwali campaign",
    "Internal",
  ]);
  await shot(page, "S15", "created");
  expect(await tasksOf(admin.workspaceId)).toEqual([
    {
      number: 1,
      title: "Design Diwali hamper banner set",
      owner_id: neha.membershipId,
      assigned_by_id: admin.membershipId,
      visibility: "INTERNAL",
      priority: "HIGH",
      status: "Not started",
      client_id: greenleaf,
      project_id: diwali,
      start_date: "2026-12-10",
      due_date: "2026-12-15",
    },
  ]);
  const logged = await query<{
    field: string;
    source: string;
    actor_id: string;
  }>(
    "SELECT field, source, actor_id FROM activity_entries WHERE workspace_id = $1",
    [admin.workspaceId],
  );
  expect(logged.map((entry) => entry.field)).toContain("owner");
  expect(new Set(logged.map((e) => `${e.source}:${e.actor_id}`))).toEqual(
    new Set([`APP:${admin.membershipId}`]),
  );

  // A reload does not announce it again; another task starts from empty.
  await page.reload();
  await expect(heading(page, "Design Diwali hamper banner set")).toBeVisible();
  await expect(status(page).filter({ hasText: "created" })).toHaveCount(0);
  const toNewTask = async () => {
    await page.locator("main .crumb").getByRole("link").click();
    await newTaskLink(page).click();
  };
  await toNewTask();
  await expect(title(page)).toHaveValue("");
  await title(page).fill("Second");
  await submit(page).click();
  await expect(status(page)).toHaveText(
    "T-2 created and assigned to Priya Sharma.",
  );
  await expect(facts(page)).toContainText("Not set");

  // Back to the form without a reload: it is empty and ready again.
  await toNewTask();
  await expect(title(page)).toHaveValue("");
  await expect(submit(page)).toBeEnabled();
  expect(errors).toEqual([]);
});

// Acceptance criterion 3.
test("a Member can only be the owner", async ({ page }) => {
  const { admin, neha, greenleaf, diwali } = await agency();
  await openAs(page, neha, "/tasks/new");
  await expect(owner(page)).toHaveCount(0);
  await expect(form(page)).toContainText("Neha Iyer (you)");
  await expect(form(page)).toContainText(
    "You can create tasks for yourself only.",
  );
  await expect(options(page, "Client")).toHaveText([
    "No client (internal work)",
  ]);
  await shot(page, "S15", "member");

  await title(page).fill("My own note");
  const create = await captureCall(page, "Create task");
  const values = {
    title: "Forged",
    description: "",
    clientId: "",
    projectId: "",
    ownerId: neha.membershipId,
    statusId: "",
    priority: "MEDIUM",
    startDate: "",
    dueDate: "",
  };
  // For someone else, and under a client they have no task for.
  for (const changes of [
    { ownerId: admin.membershipId },
    { clientId: greenleaf },
    { clientId: greenleaf, projectId: diwali },
  ]) {
    const reply = await create(page.request, [
      neha.membershipId,
      { ...values, ...changes },
    ]);
    expect(await reply.text()).toContain('"status":"invalid"');
  }
  expect(await tasksOf(admin.workspaceId)).toEqual([]);

  await openAs(page, neha, "/tasks/new");
  await title(page).fill("My own note");
  await submit(page).click();
  await expect(status(page)).toHaveText(
    "T-1 created and assigned to Neha Iyer.",
  );
  expect(await tasksOf(admin.workspaceId)).toMatchObject([
    { owner_id: neha.membershipId, assigned_by_id: neha.membershipId },
  ]);
});

// S12 state 3 and S13 state 3, now that tasks exist.
test("a Member sees the clients and projects of their tasks", async ({
  page,
}) => {
  const { admin, neha, greenleaf, northstar } = await agency();
  await openAs(page, admin, "/tasks/new");
  await title(page).fill("For Neha");
  await client(page).selectOption({ label: "GreenLeaf Foods" });
  await project(page).selectOption({ label: "Diwali campaign" });
  await owner(page).selectOption({ label: "Neha Iyer" });
  await submit(page).click();
  await expect(status(page)).toContainText("T-1 created");

  await openAs(page, neha, "/clients");
  await expect(page.getByText("Clients you have tasks for.")).toBeVisible();
  await expect(rowLinks(page)).toHaveText(["GreenLeaf Foods"]);
  await shot(page, "S15", "member-clients");
  await row(page, "GreenLeaf Foods").getByRole("link").click();
  await expect(rowLinks(page)).toHaveText(["Diwali campaign"]);
  await expect(button(page, "Add project")).toHaveCount(0);
  await shot(page, "S15", "member-client");
  await openAs(page, neha, "/projects");
  await expect(rowLinks(page)).toHaveText(["Diwali campaign"]);
  await openAs(page, neha, "/tasks/new");
  await expect(options(page, "Client")).toHaveText([
    "No client (internal work)",
    "GreenLeaf Foods",
  ]);
  await client(page).selectOption({ label: "GreenLeaf Foods" });
  await expect(options(page, "Project")).toHaveText([
    "No project",
    "Diwali campaign",
  ]);

  await page.goto(`/clients/${northstar}`);
  await expect(heading(page, "Page not found")).toBeVisible();
  await page.goto(`/clients/${greenleaf}`);
  await expect(heading(page, "GreenLeaf Foods")).toBeVisible();
});

// Acceptance criterion 4. A client user has no task pages (their portal
// replaces them, S30), and a forged request in their name is refused all the
// same.
test("a Guest or Client user cannot create", async ({ page }) => {
  const { admin, farah } = await agency();
  const asha = await addMember(admin, "Asha Rao", "CLIENT");
  await openAs(page, admin, "/tasks/new");
  await title(page).fill("Forged");
  const create = await captureCall(page, "Create task");

  for (const user of [farah, asha]) {
    await openAs(page, user, "/tasks");
    if (user === asha) {
      await expect(page).toHaveURL(/\/portal$/);
      await openAs(page, user, "/tasks/new");
      await expect(page).toHaveURL(/\/portal$/);
      await expect(form(page)).toHaveCount(0);
    } else {
      await expect(newTaskLink(page)).toHaveCount(0);
      await openAs(page, user, "/tasks/new");
      await expect(
        heading(page, "You do not have access to this page"),
      ).toBeVisible();
      await expect(form(page)).toHaveCount(0);
      await shot(page, "S15", "denied-guest");
    }
    const reply = await create(page.request, [
      user.membershipId,
      {
        title: "Forged",
        description: "",
        clientId: "",
        projectId: "",
        ownerId: user.membershipId,
        statusId: "",
        priority: "MEDIUM",
        startDate: "",
        dueDate: "",
      },
    ]);
    expect(await reply.text()).toContain('"status":"denied"');
  }
  expect(await tasksOf(admin.workspaceId)).toEqual([]);
});

test("validation keeps the values and focuses the first error", async ({
  page,
}) => {
  const { admin } = await agency();
  await openAs(page, admin, "/tasks/new");
  await field(page, "Description").fill("Keep me");
  await field(page, "Start date").fill("2026-12-15");
  await field(page, "Due date").fill("2026-12-10");
  await submit(page).click();
  await expect(alert(page)).toHaveText([
    "Enter a title.",
    "Due date cannot be before the start date.",
  ]);
  await expect(title(page)).toBeFocused();
  await expect(field(page, "Description")).toHaveValue("Keep me");
  await shot(page, "S15", "invalid");
  expect(await tasksOf(admin.workspaceId)).toEqual([]);
});

test("a choice that is no longer allowed creates nothing", async ({ page }) => {
  const { admin, arjun, rahul } = await agency();
  await openAs(page, admin, "/tasks/new");
  await title(page).fill("Too late");
  await client(page).selectOption({ label: "GreenLeaf Foods" });
  await owner(page).selectOption({ label: "Rahul Verma" });
  await query("UPDATE memberships SET deactivated_at = now() WHERE id = $1", [
    rahul.membershipId,
  ]);
  await submit(page).click();
  await expect(alert(page)).toHaveText([
    "The task was not created. Check the highlighted choice.",
    "This person can no longer be given this task. Choose someone else.",
  ]);
  await expect(owner(page)).toBeFocused();
  await expect(owner(page)).toHaveValue(rahul.membershipId);
  await shot(page, "S15", "choice-gone");

  await openAs(page, arjun, "/tasks/new");
  await title(page).fill("Too late");
  await client(page).selectOption({ label: "Acme Retail" });
  await query("DELETE FROM client_managers WHERE membership_id = $1", [
    arjun.membershipId,
  ]);
  await submit(page).click();
  await expect(alert(page)).toContainText([
    "The task was not created.",
    "You can no longer use this client. Choose another one.",
  ]);
  expect(await tasksOf(admin.workspaceId)).toEqual([]);

  // With no client left, there is no form to offer.
  await page.goto("/tasks/new");
  // A role query skips the hidden copy of the page that streaming (or React,
  // while it swaps content in) keeps in the document; getByText matched both
  // and failed in strict mode (S119).
  await expect(
    page.getByRole("heading", { level: 2, name: "No clients assigned to you" }),
  ).toBeVisible();
  await expect(
    page
      .getByText(
        "You can create tasks once a workspace Admin assigns you to a client.",
      )
      .filter({ visible: true }),
  ).toBeVisible();
  await shot(page, "S15", "manager-none");
  await page.goto("/tasks");
  await expect(heading(page, "Tasks")).toBeVisible();
  await expect(newTaskLink(page)).toHaveCount(0);
});

test("a workspace without clients still takes internal work", async ({
  page,
}) => {
  const admin = await newAdmin();
  await openAs(page, admin, "/tasks/new");
  await expect(form(page)).toContainText(
    "No clients yet. Add a client to file work under it.",
  );
  await expect(
    form(page).getByRole("link", { name: "Add a client" }),
  ).toHaveAttribute("href", "/clients");
  await shot(page, "S15", "no-clients");
  await button(page, "Cancel").click();
  await expect(page).toHaveURL("/tasks");
});

test("the form shows loading", async ({ page }) => {
  const admin = await newAdmin();
  await openAs(page, admin, "/tasks");
  const release = await holdNavigation(page, "/tasks/new");
  await newTaskLink(page).click();
  await expect(status(page)).toHaveText("Loading...");
  await expect(heading(page, "New task")).toBeVisible();
  await shot(page, "S15", "loading");
  release();
  await expect(title(page)).toBeVisible();
});

test("a task that is not yours looks like one that does not exist", async ({
  page,
}) => {
  const { admin, neha, rahul } = await agency();
  await openAs(page, admin, "/tasks/new");
  await title(page).fill("Secret plan");
  await client(page).selectOption({ label: "Acme Retail" });
  await submit(page).click();
  await expect(status(page)).toContainText("T-1 created");

  const other = await agency();
  const shown: string[] = [];
  for (const [user, path] of [
    [neha, "/tasks/T-1"],
    [rahul, "/tasks/T-1"],
    [other.admin, "/tasks/T-1"],
    [admin, "/tasks/T-999"],
  ] as const) {
    await signIn(page, user);
    await page.goto(path);
    await expect(heading(page, "Page not found")).toBeVisible();
    shown.push(await page.locator("main").innerText());
    expect(await (await page.request.get(path)).text()).not.toContain(
      "Secret plan",
    );
  }
  expect(new Set(shown).size).toBe(1);
});

test("long unbroken text stays inside the page", async ({ page }) => {
  const admin = await newAdmin();
  const long = (letter: string, length: number) => letter.repeat(length);
  const manager = await addMember(admin, long("M", 100), "MANAGER");
  const clientId = await query<{ id: string }>(
    `INSERT INTO client_companies (id, workspace_id, name, updated_at)
     VALUES (gen_random_uuid()::text, $1, $2, now()) RETURNING id`,
    [admin.workspaceId, long("C", 100)],
  );
  await query(
    `INSERT INTO client_managers (id, workspace_id, client_id, membership_id)
     VALUES (gen_random_uuid()::text, $1, $2, $3)`,
    [admin.workspaceId, clientId[0].id, manager.membershipId],
  );
  await addProject(admin, clientId[0].id, long("P", 100));
  await query("UPDATE users SET name = $1 WHERE id = $2", [
    long("A", 100),
    admin.userId,
  ]);

  await openAs(page, admin, "/tasks/new");
  await title(page).fill(long("T", 200));
  await field(page, "Description").fill(long("D", 600));
  // Index 1 is "All clients".
  await client(page).selectOption({ index: 2 });
  await project(page).selectOption({ index: 1 });
  await owner(page).selectOption({ index: 1 });
  // Also fails if anything scrolls sideways.
  await shot(page, "S15", "long-form");
  await submit(page).click();
  await expect(status(page)).toContainText("T-1 created");
  await shot(page, "S15", "long-created");
});
