// S12: client companies and team assignment.
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addClient,
  addMember,
  alert,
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

const nameField = (page: Page) => page.getByLabel("Client name");
const manager = (page: Page, name: string) =>
  dialog(page).getByRole("checkbox", { name: new RegExp(`^${name}`) });

const clientsIn = (workspaceId: string) =>
  query<{ name: string; managers: string | null }>(
    `SELECT c.name::text AS name,
       (SELECT string_agg(u.name, ', ' ORDER BY u.name) FROM client_managers cm
          JOIN memberships m ON m.id = cm.membership_id
          JOIN users u ON u.id = m.user_id
        WHERE cm.client_id = c.id) AS managers
     FROM client_companies c WHERE c.workspace_id = $1 ORDER BY c.name`,
    [workspaceId],
  );

// Acceptance criterion 1.
test("an Admin creates a client and assigns a Manager", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { admin, arjun } = await studio();
  await openAs(page, admin, "/clients");
  await expect(page).toHaveTitle("Clients - Open Task");
  await expect(page.getByText("4 clients, A to Z.")).toBeVisible();
  await expect(row(page, "GreenLeaf Foods")).toContainText(
    "Managers: Arjun Mehta, Rahul Verma",
  );
  await expect(row(page, "Tidal Fitness")).toContainText("No Manager assigned");
  await shot(page, "S12");

  await button(page, "New client").click();
  await expect(nameField(page)).toBeFocused();
  await shot(page, "S12", "new");
  await button(page, "Create client").click();
  await expect(dialog(page).getByRole("alert")).toHaveText(
    "Enter the client's name.",
  );
  await expect(nameField(page)).toBeFocused();
  await shot(page, "S12", "name-missing");

  await nameField(page).fill("acme retail");
  await button(page, "Create client").click();
  await expect(dialog(page).getByRole("alert")).toHaveText(
    "You already have a client called Acme Retail.",
  );
  await shot(page, "S12", "name-used");

  await nameField(page).fill("Bluepeak Interiors");
  await manager(page, "Arjun Mehta").check();
  const release = await holdServerCalls(page);
  await button(page, "Create client").click();
  await expect(button(page, "Creating...")).toBeDisabled();
  await expect(button(page, "Cancel")).toBeDisabled();
  await shot(page, "S12", "creating");
  release();

  await expect(status(page)).toHaveText(
    "Bluepeak Interiors added. Arjun Mehta is its Manager.",
  );
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByText("5 clients, A to Z.")).toBeVisible();
  await expect(page.locator("main li.row a").nth(1)).toHaveText(
    "Bluepeak Interiors",
  );
  await expect(row(page, "Bluepeak Interiors")).toContainText(
    "Managers: Arjun Mehta",
  );
  expect(await clientsIn(admin.workspaceId)).toContainEqual({
    name: "Bluepeak Interiors",
    managers: arjun.name,
  });
  await shot(page, "S12", "created");

  // It stays after a reload.
  await page.reload();
  await expect(row(page, "Bluepeak Interiors")).toContainText("Arjun Mehta");
  expect(errors).toEqual([]);
});

test("an Admin edits a client and is warned about removing a Manager", async ({
  page,
}) => {
  const { admin, greenleaf } = await studio();
  await openAs(page, admin, "/clients");

  await button(page, "Edit: GreenLeaf Foods").click();
  await expect(manager(page, "Arjun Mehta")).toBeChecked();
  await expect(manager(page, "Rahul Verma")).toBeChecked();
  await expect(dialog(page).getByRole("status")).toHaveCount(0);
  await manager(page, "Arjun Mehta").uncheck();
  await expect(dialog(page).getByRole("status")).toHaveText(
    "Arjun Mehta will lose access to GreenLeaf Foods, its projects and its tasks, including tasks they own.",
  );
  await shot(page, "S12", "remove-manager");

  const restore = await breakServerCalls(page);
  await button(page, "Save changes").click();
  await expect(dialog(page).getByRole("alert")).toHaveText(
    "We could not save your changes. Please try again.",
  );
  await restore();
  await button(page, "Save changes").click();
  await expect(status(page)).toHaveText("Changes to GreenLeaf Foods saved.");
  await expect(row(page, "GreenLeaf Foods")).toContainText(
    "Managers: Rahul Verma",
  );

  await page.getByRole("link", { name: "GreenLeaf Foods" }).click();
  await expect(page).toHaveURL(`/clients/${greenleaf}`);
  await expect(heading(page, "GreenLeaf Foods")).toBeVisible();
  const facts = page.locator("main dl.facts");
  await expect(facts).toContainText("Rahul Verma");
  await expect(facts).toContainText("2 Dec 2026");

  await button(page, "Edit client").click();
  await nameField(page).fill("GreenLeaf");
  await button(page, "Save changes").click();
  await expect(heading(page, "GreenLeaf")).toBeVisible();
  await expect(status(page).first()).toHaveText("Changes to GreenLeaf saved.");
});

// ---- S105: another Admin saves the client while its dialog is open ----

const setManagers = async (clientId: string, workspaceId: string, members: string[]) => {
  await query("DELETE FROM client_managers WHERE client_id = $1", [clientId]);
  for (const member of members) {
    await query(
      `INSERT INTO client_managers (id, workspace_id, client_id, membership_id)
       VALUES (gen_random_uuid(), $1, $2, $3)`,
      [workspaceId, clientId, member],
    );
  }
};
const CHANGED = "Not saved yet. This client was changed while you were editing.";

test("a save over someone else's Managers is refused, and says what changed", async ({ page }) => {
  const { admin, arjun, rahul } = await studio();
  await addMember(admin, "Kavita Rao", "MANAGER");
  const client = await addClient(admin, "Harbour Tea", [arjun]);
  const { workspaceId } = admin;
  await openAs(page, admin, "/clients");

  await button(page, "Edit: Harbour Tea").click();
  await manager(page, "Kavita Rao").check();
  await setManagers(client, workspaceId, [rahul.membershipId]);
  await button(page, "Save changes").press("Enter");

  const message = dialog(page).getByRole("alert");
  await expect(message).toHaveText(
    `${CHANGED} Rahul Verma was added as a Manager. Arjun Mehta was removed. Your own changes are kept. Check the list, then save again.`,
  );
  await expect(message).toBeFocused();
  await expect(manager(page, "Arjun Mehta")).not.toBeChecked();
  await expect(manager(page, "Kavita Rao")).toBeChecked();
  await expect(manager(page, "Rahul Verma")).toBeChecked();
  const choice = (name: string) => dialog(page).locator("label.choice").filter({ hasText: name });
  await expect(choice("Arjun Mehta")).toContainText("Removed while you were editing");
  await expect(choice("Rahul Verma")).toContainText("Added while you were editing");
  await expect(choice("Kavita Rao")).not.toContainText("while you were editing");
  await expect(dialog(page).getByRole("status")).toHaveCount(0);
  const saved = async () =>
    (await clientsIn(workspaceId)).find(({ name }) => name === "Harbour Tea")?.managers;
  expect(await saved()).toBe("Rahul Verma");
  await shot(page, "S105", "changed");

  // Going against the other Admin is allowed, with the usual warning.
  await manager(page, "Rahul Verma").uncheck();
  await expect(dialog(page).getByRole("status")).toHaveText(
    "Rahul Verma will lose access to Harbour Tea, its projects and its tasks, including tasks they own.",
  );
  await shot(page, "S105", "overrule");
  await manager(page, "Rahul Verma").check();

  const restore = await breakServerCalls(page);
  await button(page, "Save changes").press("Enter");
  await expect(message).toHaveText("We could not save your changes. Please try again.");
  await expect(button(page, "Save changes")).toBeFocused();
  await expect(choice("Rahul Verma")).toContainText("Added while you were editing");
  await shot(page, "S105", "failed");
  await restore();

  // Changed once more: refused the same way, against what was last shown.
  await setManagers(client, workspaceId, []);
  await button(page, "Save changes").click();
  await expect(message).toHaveText(
    `${CHANGED} Rahul Verma was removed as a Manager. Your own changes are kept. Check the list, then save again.`,
  );
  await expect(manager(page, "Rahul Verma")).not.toBeChecked();
  await manager(page, "Rahul Verma").check();
  await button(page, "Save changes").click();
  await expect(status(page)).toHaveText("Changes to Harbour Tea saved.");
  expect(await saved()).toBe("Kavita Rao, Rahul Verma");
});

test("two new names for one client: mine stays typed, and the saved one is shown", async ({ page }) => {
  const { admin, arjun } = await studio();
  const client = await addClient(admin, "Harbour Tea", [arjun]);
  const rename = (name: string) =>
    query("UPDATE client_companies SET name = $1 WHERE id = $2", [name, client]);
  await openAs(page, admin, "/clients");

  await button(page, "Edit: Harbour Tea").click();
  await nameField(page).fill("Harbour Tea India");
  await rename("Harbour Tea Pvt Ltd");
  await button(page, "Save changes").click();
  await expect(dialog(page).getByRole("alert")).toHaveText(
    `${CHANGED} The name is now Harbour Tea Pvt Ltd. Your own changes are kept. Check them, then save again.`,
  );
  await expect(nameField(page)).toHaveValue("Harbour Tea India");
  await expect(nameField(page)).toHaveAccessibleDescription("The saved name is Harbour Tea Pvt Ltd.");
  await shot(page, "S105", "renamed");
  await button(page, "Save changes").click();
  await expect(status(page)).toHaveText("Changes to Harbour Tea India saved.");

  // A name I did not touch simply becomes the new one.
  await button(page, "Edit: Harbour Tea India").click();
  await manager(page, "Rahul Verma").check();
  await rename("Harbour Tea Exports");
  await button(page, "Save changes").click();
  await expect(dialog(page).getByRole("alert")).toContainText("The name is now Harbour Tea Exports.");
  await expect(nameField(page)).toHaveValue("Harbour Tea Exports");
  await expect(dialog(page).getByText("The saved name is")).toHaveCount(0);
  await button(page, "Cancel").click();
});

test("a failed create keeps what was typed", async ({ page }) => {
  const admin = await newAdmin();
  await openAs(page, admin, "/clients");
  await expect(heading(page, "Clients")).toBeVisible();
  await expect(page.getByText("No clients yet")).toBeVisible();
  await shot(page, "S12", "empty-admin");

  await button(page, "New client").click();
  await expect(
    dialog(page).getByText("There are no Managers yet.", { exact: false }),
  ).toBeVisible();
  await expect(
    dialog(page).getByRole("link", {
      name: "Invite or change roles on People.",
    }),
  ).toHaveAttribute("href", "/people");
  await nameField(page).fill("Bluepeak Interiors");
  await shot(page, "S12", "no-managers");
  const restore = await breakServerCalls(page);
  await button(page, "Create client").click();
  await expect(dialog(page).getByRole("alert")).toHaveText(
    "We could not create the client. Please try again.",
  );
  await expect(nameField(page)).toHaveValue("Bluepeak Interiors");
  expect(await clientsIn(admin.workspaceId)).toEqual([]);
  await shot(page, "S12", "not-saved");
  await restore();
  await button(page, "Create client").click();
  await expect(status(page)).toHaveText(
    "Bluepeak Interiors added. No Manager assigned.",
  );
});

// Acceptance criterion 2.
test("a Manager sees only assigned clients", async ({ page }) => {
  const { arjun, northstar } = await studio();
  await openAs(page, arjun, "/clients");

  await expect(page.getByText("2 clients assigned to you.")).toBeVisible();
  await expect(page.locator("main li.row a")).toHaveText([
    "Acme Retail",
    "GreenLeaf Foods",
  ]);
  await expect(button(page, "New client")).toHaveCount(0);
  await expect(button(page, "Edit: Acme Retail")).toHaveCount(0);
  await shot(page, "S12", "manager");

  // Not listed, and nothing of it in what the server sends.
  const list = await (await page.request.get("/clients")).text();
  expect(list).toContain("Acme Retail");
  expect(list).not.toContain("Northstar");
  expect(list).not.toContain("Tidal");

  const shown: string[] = [];
  for (const id of [northstar, "no-such-client"]) {
    await page.goto(`/clients/${id}`);
    await expect(heading(page, "Page not found")).toBeVisible();
    await expect(page.getByText("Northstar")).toHaveCount(0);
    shown.push(await page.locator("main").innerText());
    const body = await (await page.request.get(`/clients/${id}`)).text();
    expect(body).not.toContain("Northstar");
  }
  expect(shown[0]).toBe(shown[1]);
  await shot(page, "S12", "not-found");
  await page.getByRole("link", { name: "Go to Clients" }).click();
  await expect(page).toHaveURL("/clients");

  await page.getByRole("link", { name: "Acme Retail" }).click();
  await expect(heading(page, "Acme Retail")).toBeVisible();
  await expect(button(page, "Edit client")).toHaveCount(0);
});

test("another workspace's client is not found", async ({ page }) => {
  const mine = await newAdmin();
  const theirs = await studio();
  await signIn(page, mine);
  await page.goto(`/clients/${theirs.acme}`);
  await expect(heading(page, "Page not found")).toBeVisible();
  await expect(page.getByText("Acme Retail")).toHaveCount(0);
});

test("a Manager or Member with nothing to see is told why", async ({
  page,
}) => {
  const admin = await newAdmin();
  await addClient(admin, "Acme Retail");
  const nobody = await addMember(admin, "Arjun Mehta", "MANAGER");
  await openAs(page, nobody, "/clients");
  await expect(page.getByText("No clients assigned to you")).toBeVisible();
  await shot(page, "S12", "empty-manager");

  const member = await addMember(admin, "Neha Iyer", "MEMBER");
  await openAs(page, member, "/clients");
  await expect(page.getByText("No clients to show")).toBeVisible();
  await expect(
    page.getByText("A client appears here when you own a task for it."),
  ).toBeVisible();
  await expect(page.getByText("Acme Retail")).toHaveCount(0);
  await shot(page, "S12", "empty-member");
});

// Acceptance criterion 3.
test("a Member or Guest cannot create or edit a client", async ({ page }) => {
  const { admin, acme } = await studio();
  const member = await addMember(admin, "Neha Iyer", "MEMBER");
  const guest = await addMember(admin, "Farah Khan", "GUEST");
  const before = await clientsIn(admin.workspaceId);

  // The calls an Admin's forms make, to send again as someone else.
  await openAs(page, admin, "/clients");
  await button(page, "New client").click();
  await nameField(page).fill("Intruder Ltd");
  const create = await captureCall(page, "Create client");
  await openAs(page, admin, "/clients");
  await button(page, "Edit: Acme Retail").click();
  await nameField(page).fill("Intruded");
  const edit = await captureCall(page, "Save changes");

  for (const user of [member, guest]) {
    await signIn(page, user);
    await page.goto("/clients");
    await expect(page.locator("main h1")).toBeVisible();
    await expect(button(page, "New client")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Edit/ })).toHaveCount(0);

    for (const [call, args] of [
      [create, [user.membershipId, "Intruder Ltd", []]],
      [edit, [user.membershipId, acme, "Intruded", []]],
    ] as const) {
      const reply = await call(page.request, [...args]);
      expect(await reply.text()).toContain('"status":"denied"');
    }
    expect(await clientsIn(admin.workspaceId)).toEqual(before);
  }

  await page.goto("/clients");
  await expect(
    heading(page, "You do not have access to this page"),
  ).toBeVisible();
  await page.goto(`/clients/${acme}`);
  await expect(
    heading(page, "You do not have access to this page"),
  ).toBeVisible();
  await shot(page, "S12", "denied-guest");
});

test("an Admin whose role changed while editing is refused", async ({
  page,
}) => {
  const { admin } = await studio();
  const before = await clientsIn(admin.workspaceId);
  await openAs(page, admin, "/clients");
  await button(page, "Edit: Acme Retail").click();
  await nameField(page).fill("Too late");
  await query("UPDATE memberships SET role = 'MEMBER' WHERE id = $1", [
    admin.membershipId,
  ]);
  await button(page, "Save changes").click();

  await expect(dialog(page).getByRole("alert")).toHaveText(
    "You cannot change clients. Only a workspace Admin can. Nothing was saved.",
  );
  await shot(page, "S12", "save-refused");
  expect(await clientsIn(admin.workspaceId)).toEqual(before);
  await button(page, "Close").click();
  // A role query skips the hidden copy of the page that React keeps while the
  // refreshed list replaces it; getByText would match both.
  await expect(
    page.getByRole("heading", { level: 2, name: "No clients to show" }),
  ).toBeVisible();
});

test("the list shows loading and failure states", async ({ page }) => {
  const admin = await newAdmin();
  const ready = prefetched(page, "/clients");
  await openAs(page, admin, "/home");
  const release = await holdNavigation(page, "/clients");
  if (isNarrow(page)) await openAccount(page);
  await ready;
  await page
    .getByRole("navigation", { name: "Main", exact: true })
    .getByRole("link", { name: "Clients" })
    .click();
  await expect(status(page)).toHaveText("Loading...");
  await expect(heading(page, "Clients")).toBeVisible();
  await shot(page, "S12", "loading");
  release();
  await expect(page.getByText("No clients yet")).toBeVisible();
  await page.unrouteAll({ behavior: "wait" });

  // A role the app cannot read, on one assigned Manager, fails this list only.
  const arjun = await addMember(admin, "Arjun Mehta", "MANAGER");
  await addClient(admin, "Acme Retail", [arjun]);
  await query(`ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'UNREADABLE'`);
  const setRole = (role: string) =>
    query("UPDATE memberships SET role = $2 WHERE id = $1", [
      arjun.membershipId,
      role,
    ]);
  await setRole("UNREADABLE");
  await page.reload();
  await expect(alert(page)).toHaveText(
    "We could not load your clients. Something went wrong on our side.",
  );
  await shot(page, "S12", "error");
  await setRole("MANAGER");
  await button(page, "Try again").click();
  await expect(row(page, "Acme Retail")).toBeVisible();
});

test("long names do not widen the page", async ({ page }) => {
  const admin = await newAdmin();
  const long = "W".repeat(100);
  const arjun = await addMember(admin, "Arjun Mehta", "MANAGER");
  await addClient(admin, long, [arjun]);
  await openAs(page, admin, "/clients");
  await shot(page, "S12", "long-name");
  await page.getByRole("link", { name: long }).click();
  await expect(heading(page, long)).toBeVisible();
  await shot(page, "S12", "long-name-page");
});
