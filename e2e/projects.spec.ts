// S13: projects under a client.
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addMember,
  addProject,
  dialog,
  holdNavigation,
  newAdmin,
  openAs,
  prefetched,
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
  isNarrow,
  openAccount,
} from "./helpers";

const nameField = (page: Page) => page.getByLabel("Project name");
const submit = (page: Page) =>
  dialog(page).getByRole("button", { name: "Add project", exact: true });
const links = (page: Page) => page.locator("main li.row a");

const projectsOf = (clientId: string) =>
  query<{ name: string }>(
    "SELECT name::text FROM projects WHERE client_id = $1 ORDER BY name",
    [clientId],
  );

/** The studio with the mockup's projects. */
async function withProjects() {
  const all = await studio();
  const { admin, greenleaf, acme, northstar } = all;
  const diwali = await addProject(
    admin,
    greenleaf,
    "Diwali campaign",
    "2026-12-03T09:00:00Z",
  );
  await addProject(admin, greenleaf, "Monthly social media");
  await addProject(admin, greenleaf, "Packaging refresh");
  await addProject(admin, acme, "Store launch, Pune");
  const camp = await addProject(
    admin,
    northstar,
    "Annual health camp",
    "2026-12-04T09:00:00Z",
  );
  return { ...all, diwali, camp };
}

// Acceptance criterion 1.
for (const who of ["Admin", "assigned Manager"] as const) {
  test(`a project the ${who} adds appears under the client`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const { admin, arjun, greenleaf } = await withProjects();
    const isAdmin = who === "Admin";
    await openAs(page, isAdmin ? admin : arjun, `/clients/${greenleaf}`);

    await expect(links(page)).toHaveText([
      "Diwali campaign",
      "Monthly social media",
      "Packaging refresh",
    ]);
    await expect(row(page, "Diwali campaign")).toContainText("Added 3 Dec");
    await expect(
      page.getByRole("heading", { level: 2, name: "Projects 3" }),
    ).toBeVisible();
    await expect(button(page, "Edit client")).toHaveCount(isAdmin ? 1 : 0);
    await shot(page, "S13", isAdmin ? undefined : "manager");

    await button(page, "Add project").click();
    await expect(nameField(page)).toBeFocused();
    await expect(dialog(page)).toContainText("For GreenLeaf Foods.");
    if (isAdmin) await shot(page, "S13", "add");
    await submit(page).click();
    await expect(dialog(page).getByRole("alert")).toHaveText(
      "Enter the project's name.",
    );
    if (isAdmin) await shot(page, "S13", "name-missing");
    await nameField(page).fill("diwali CAMPAIGN");
    await submit(page).click();
    await expect(dialog(page).getByRole("alert")).toHaveText(
      "GreenLeaf Foods already has a project called Diwali campaign.",
    );
    if (isAdmin) await shot(page, "S13", "name-used");

    await nameField(page).fill("Website redesign");
    const restore = await breakServerCalls(page);
    await submit(page).click();
    await expect(dialog(page).getByRole("alert")).toHaveText(
      "We could not add the project. Please try again.",
    );
    await expect(nameField(page)).toHaveValue("Website redesign");
    if (isAdmin) await shot(page, "S13", "not-saved");
    await restore();

    const release = await holdServerCalls(page);
    await submit(page).click();
    await expect(button(page, "Adding...")).toBeDisabled();
    if (isAdmin) await shot(page, "S13", "adding");
    release();

    await expect(status(page)).toHaveText(
      "Website redesign added to GreenLeaf Foods.",
    );
    await expect(links(page)).toHaveText([
      "Diwali campaign",
      "Monthly social media",
      "Packaging refresh",
      "Website redesign",
    ]);
    expect(await projectsOf(greenleaf)).toHaveLength(4);
    if (isAdmin) await shot(page, "S13", "added");

    await page.getByRole("link", { name: "Website redesign" }).click();
    await expect(heading(page, "Website redesign")).toBeVisible();
    await expect(
      page.locator("main dl.facts").filter({ visible: true }),
    ).toContainText("GreenLeaf Foods");
    expect(errors).toEqual([]);
  });
}

test("the project page names its client", async ({ page }) => {
  const { arjun, greenleaf, diwali } = await withProjects();
  await openAs(page, arjun, `/projects/${diwali}`);
  await expect(heading(page, "Diwali campaign")).toBeVisible();
  await expect(page).toHaveTitle("Project - Open Task");
  await expect(page.locator("main dl.facts")).toContainText("3 Dec 2026");
  await expect(
    page.locator("main dl.facts").getByRole("link", {
      name: "GreenLeaf Foods",
    }),
  ).toHaveAttribute("href", `/clients/${greenleaf}`);
  await shot(page, "S13", "project");
});

// Acceptance criterion 2.
test("a Manager not assigned to the client does not find the project", async ({
  page,
}) => {
  const { arjun, camp } = await withProjects();
  const other = await withProjects();
  await signIn(page, arjun);

  const shown: string[] = [];
  // Unassigned, another workspace's, and unknown.
  for (const id of [camp, other.diwali, "no-such-project"]) {
    await page.goto(`/projects/${id}`);
    await expect(heading(page, "Page not found")).toBeVisible();
    await expect(page.getByText("Annual health camp")).toHaveCount(0);
    shown.push(await page.locator("main").innerText());
    const body = await (await page.request.get(`/projects/${id}`)).text();
    for (const secret of ["Annual health camp", "Northstar", "Diwali"]) {
      expect(body).not.toContain(secret);
    }
  }
  expect(new Set(shown).size).toBe(1);
  await expect(page.getByText("Check the address, or go back.")).toBeVisible();
  await shot(page, "S13", "not-found");
  await page.getByRole("link", { name: "Go to Projects" }).click();
  await expect(page).toHaveURL("/projects");
});

test("the Projects area lists only permitted projects", async ({ page }) => {
  const { admin, arjun } = await withProjects();
  await openAs(page, admin, "/projects");
  await expect(
    page.getByText("5 projects. To add one, open its client."),
  ).toBeVisible();
  await expect(links(page)).toHaveText([
    "Annual health camp",
    "Diwali campaign",
    "Monthly social media",
    "Packaging refresh",
    "Store launch, Pune",
  ]);
  await expect(row(page, "Annual health camp")).toContainText(
    "Northstar Clinics",
  );
  await expect(
    page.locator("main").getByRole("link", { name: "Go to Clients" }),
  ).toBeVisible();
  await shot(page, "S13", "area");

  await openAs(page, arjun, "/projects");
  await expect(
    page.getByText("4 projects. To add one, open its client."),
  ).toBeVisible();
  await expect(page.getByText("Annual health camp")).toHaveCount(0);
  await expect(
    page.locator("main").getByRole("link", { name: "Go to Clients" }),
  ).toHaveCount(0);
  await shot(page, "S13", "area-manager");
});

test("a Manager removed while adding a project saves nothing", async ({
  page,
}) => {
  const { arjun, greenleaf } = await withProjects();
  await openAs(page, arjun, `/clients/${greenleaf}`);
  await button(page, "Add project").click();
  await nameField(page).fill("Too late");
  await query("DELETE FROM client_managers WHERE membership_id = $1", [
    arjun.membershipId,
  ]);
  await submit(page).click();

  await expect(dialog(page).getByRole("alert")).toHaveText(
    "You can no longer add projects here. You may have been removed from this client.",
  );
  await shot(page, "S13", "removed");
  expect(await projectsOf(greenleaf)).toHaveLength(3);
  await button(page, "Go to Clients").click();
  await expect(page).toHaveURL("/clients");
  await expect(page.getByText("No clients assigned to you")).toBeVisible();
});

test("the server refuses a project from anyone else", async ({ page }) => {
  const { admin, rahul, acme } = await withProjects();
  const member = await addMember(admin, "Neha Iyer", "MEMBER");
  await openAs(page, admin, `/clients/${acme}`);
  await button(page, "Add project").click();
  await nameField(page).fill("Intrusion");
  const add = await captureCall(page, submit(page));

  for (const user of [rahul, member]) {
    await signIn(page, user);
    const reply = await add(page.request, [
      user.membershipId,
      acme,
      "Intrusion",
    ]);
    expect(await reply.text()).toContain('"status":"denied"');
  }
  expect(await projectsOf(acme)).toEqual([{ name: "Store launch, Pune" }]);
});

test("empty and denied states", async ({ page }) => {
  const admin = await newAdmin();
  await openAs(page, admin, "/projects");
  await expect(page.getByText("No projects yet")).toBeVisible();
  await expect(
    page.getByText("Projects are added from a client page."),
  ).toBeVisible();
  await shot(page, "S13", "area-empty");

  await page
    .locator("main")
    .getByRole("link", { name: "Go to Clients" })
    .click();
  await button(page, "New client").click();
  await page.getByLabel("Client name").fill("GreenLeaf Foods");
  await button(page, "Create client").click();
  await page.getByRole("link", { name: "GreenLeaf Foods" }).click();
  await expect(
    page.getByText("Add one for each engagement or service for this client."),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: "Projects 0" }),
  ).toBeVisible();
  await shot(page, "S13", "none-yet");

  const guest = await addMember(admin, "Farah Khan", "GUEST");
  await openAs(page, guest, "/projects");
  await expect(
    heading(page, "You do not have access to this page"),
  ).toBeVisible();
  await shot(page, "S13", "denied-guest");
});

test("the Projects area shows loading", async ({ page }) => {
  const admin = await newAdmin();
  const ready = prefetched(page, "/projects");
  await openAs(page, admin, "/home");
  const release = await holdNavigation(page, "/projects");
  if (isNarrow(page)) await openAccount(page);
  await ready;
  await page
    .getByRole("navigation", { name: "Main", exact: true })
    .getByRole("link", { name: "Projects" })
    .click();
  await expect(status(page)).toHaveText("Loading...");
  await expect(heading(page, "Projects")).toBeVisible();
  await shot(page, "S13", "area-loading");
  release();
  await expect(page.getByText("No projects yet")).toBeVisible();
});
