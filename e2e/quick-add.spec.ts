// S29: quick-add box with preview.
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addClient,
  addMember,
  addTasks,
  openAs,
  shot,
  signIn,
  studio,
  type Member,
} from "./client-work-db";
import { button, isNarrow } from "./helpers";

const box = (page: Page) => page.getByLabel("Type what needs doing");
const preview = (page: Page) =>
  page.getByRole("form", { name: "Check the details" });
const titleField = (page: Page) =>
  preview(page).getByRole("textbox", { name: /^Title/ });
const clientField = (page: Page) =>
  preview(page).getByRole("combobox", { name: /^Client/ });
const dueField = (page: Page) => preview(page).getByLabel(/^Due date/);
const priorityField = (page: Page) =>
  preview(page).getByRole("combobox", { name: /^Priority/ });
const ownerField = (page: Page) =>
  preview(page).getByRole("combobox", { name: /^Owner/ });

const opener = (page: Page) => page.getByRole("button", { name: "Quick add", exact: true });
const closer = (page: Page) => page.getByRole("button", { name: "Close Quick add" });

/** On a narrow screen the box is folded away (S151): this opens it. */
async function openBox(page: Page) {
  if (!isNarrow(page)) return;
  // Again if the press came before the page was ready to answer it.
  await expect(async () => {
    if (await opener(page).isVisible()) await opener(page).click();
    await expect(box(page)).toBeVisible({ timeout: 1_000 });
  }).toPass();
}

async function ask(page: Page, text: string) {
  await openBox(page);
  await box(page).fill(text);
  await button(page, "Preview").click();
  await expect(preview(page)).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Check the details" }),
  ).toBeFocused();
}

const stored = (admin: Member, title: string) =>
  query<{
    key: number;
    client: string | null;
    due: string | null;
    priority: string;
    owner: string;
    assigned_by: string;
    visibility: string;
  }>(
    `SELECT t.number AS key, c.name AS client, to_char(t.due_date, 'YYYY-MM-DD') AS due,
            t.priority::text AS priority, t.owner_id AS owner,
            t.assigned_by_id AS assigned_by, t.visibility::text AS visibility
     FROM tasks t LEFT JOIN client_companies c ON c.id = t.client_id
     WHERE t.workspace_id = $1 AND t.title = $2`,
    [admin.workspaceId, title],
  );

// Acceptance criterion 1.
test("typed text becomes a preview with editable fields, and saving creates the task", async ({
  page,
}) => {
  const { admin, acme } = await studio();
  await openAs(page, admin, "/home");
  await openBox(page);
  await expect(box(page)).toBeVisible();
  await shot(page, "S29", "default");

  await box(page).fill("Acme homepage review today high");
  await button(page, "Preview").click();
  await expect(preview(page)).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Check the details" }),
  ).toBeFocused();
  await expect(preview(page).getByRole("status")).toHaveText(
    "Preview ready. 4 fields were read from your text.",
  );
  await expect(titleField(page)).toHaveValue("homepage review");
  await expect(clientField(page)).toHaveValue(acme);
  await expect(priorityField(page)).toHaveValue("HIGH");
  await expect(dueField(page)).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
  await expect(preview(page).locator(".src")).toHaveCount(4);
  await shot(page, "S29", "preview");

  // Every field can be changed before saving.
  await titleField(page).fill("Homepage review, round two");
  await priorityField(page).selectOption("URGENT");
  await button(page, "Create task").click();

  await expect(page.locator("main .qsuccess")).toContainText(
    /^T-\d+ created and assigned to you\.View T-\d+$/,
  );
  // On a narrow screen the box folds away again.
  if (isNarrow(page)) {
    await expect(opener(page)).toBeFocused();
    await expect(box(page)).toBeHidden();
    await shot(page, "S151", "created");
    await openBox(page);
  } else {
    await expect(box(page)).toBeFocused();
  }
  await expect(box(page)).toHaveValue("");
  await expect(preview(page)).toHaveCount(0);
  // The list under the box has refreshed too.
  await expect(
    page.locator("main").getByText("Homepage review, round two").first(),
  ).toBeVisible();
  await shot(page, "S29", "success");

  const [task] = await stored(admin, "Homepage review, round two");
  expect(task).toMatchObject({
    client: "Acme Retail",
    priority: "URGENT",
    owner: admin.membershipId,
    assigned_by: admin.membershipId,
    visibility: "INTERNAL",
  });
  await expect(
    page.locator("main .qsuccess").getByRole("link"),
  ).toHaveAttribute("href", `/tasks/T-${task.key}`);
});

test("nothing typed is refused in the box, with focus kept there", async ({
  page,
}) => {
  const { admin } = await studio();
  await openAs(page, admin, "/home");
  await openBox(page);
  await button(page, "Preview").click();
  await expect(box(page)).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("main")).toContainText("Type what needs doing.");
  await expect(box(page)).toBeFocused();
  await expect(preview(page)).toHaveCount(0);
  await shot(page, "S29", "nothing-typed");
});

test("an Admin can give the task to someone else, and the banner says who", async ({
  page,
}) => {
  const { admin } = await studio();
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  await openAs(page, admin, "/tasks");
  await ask(page, "Send proofs urgent");
  await ownerField(page).selectOption({ label: "Neha Iyer" });
  await button(page, "Create task").click();
  await expect(page.locator("main .qsuccess")).toContainText(
    /^T-\d+ created and assigned to Neha Iyer\./,
  );
  await expect(isNarrow(page) ? opener(page) : box(page)).toBeFocused();
  const [task] = await stored(admin, "Send proofs");
  expect(task.owner).toBe(neha.membershipId);
  expect(task.assigned_by).toBe(admin.membershipId);
});

// Acceptance criterion 2.
test("a flagged client blocks a Manager from saving until it is chosen", async ({
  page,
}) => {
  const { admin, rahul } = await studio();
  await addClient(admin, "Northstar Diagnostics", [rahul]);
  await openAs(page, rahul, "/home");
  await ask(page, "Northstar homepage review friday");

  await expect(clientField(page)).toHaveValue("");
  await expect(
    preview(page).getByText("We could not tell which client you meant."),
  ).toBeVisible();
  await expect(preview(page).getByRole("status")).toContainText(
    "One needs your attention: client.",
  );
  await expect(
    preview(page).getByLabel(/^Client \(required\)/),
  ).toBeVisible();
  await shot(page, "S29", "flagged-client");

  await button(page, "Create task").click();
  await expect(clientField(page)).toHaveAttribute("aria-invalid", "true");
  await expect(clientField(page)).toBeFocused();
  await expect(preview(page)).toContainText(
    "Choose a client before creating the task.",
  );
  expect(await stored(admin, "Northstar homepage review")).toHaveLength(0);
  await shot(page, "S29", "client-required");

  await clientField(page).selectOption({ label: "Northstar Diagnostics" });
  await button(page, "Create task").click();
  await expect(page.locator("main .qsuccess")).toContainText(
    /created and assigned to you\./,
  );
  const [task] = await stored(admin, "Northstar homepage review");
  expect(task.client).toBe("Northstar Diagnostics");
});

test("an Admin is not blocked by a flagged client, but is by an empty title", async ({
  page,
}) => {
  const { admin } = await studio();
  await addClient(admin, "Northstar Diagnostics");
  await openAs(page, admin, "/home");

  await ask(page, "Friday high");
  await expect(titleField(page)).toHaveValue("");
  await button(page, "Create task").click();
  await expect(titleField(page)).toHaveAttribute("aria-invalid", "true");
  await expect(titleField(page)).toBeFocused();
  await expect(preview(page)).toContainText(
    "Add a title before creating the task.",
  );
  await shot(page, "S29", "empty-title");

  await ask(page, "Northstar homepage review");
  await expect(clientField(page)).toHaveValue("");
  await button(page, "Create task").click();
  await expect(page.locator("main .qsuccess")).toBeVisible();
  const [task] = await stored(admin, "Northstar homepage review");
  expect(task.client).toBeNull();
});

test("a Member sees the owner as text, and an unclear date does not block", async ({
  page,
}) => {
  const { admin, acme } = await studio();
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  await addTasks(admin, [{ title: "Existing", owner: neha, clientId: acme }]);
  await openAs(page, neha, "/home");
  await ask(page, "Send proofs friday monday urgent");

  await expect(ownerField(page)).toHaveCount(0);
  await expect(preview(page)).toContainText("Neha Iyer (you)");
  await expect(preview(page)).toContainText(
    "You can create tasks for yourself only.",
  );
  await expect(dueField(page)).toHaveValue("");
  await expect(
    preview(page).getByText("We could not tell which date you meant."),
  ).toBeVisible();
  await expect(clientField(page).locator("option")).toHaveText([
    "No client (internal work)",
    "Acme Retail",
  ]);
  await shot(page, "S29", "flagged-date");

  await button(page, "Create task").click();
  await expect(page.locator("main .qsuccess")).toContainText(
    /created and assigned to you\./,
  );
  const [task] = await stored(admin, "Send proofs friday monday");
  expect(task.owner).toBe(neha.membershipId);
  expect(task.due).toBeNull();
});

test("the box is on every page for Admin, Manager and Member", async ({
  page,
}) => {
  const { admin, arjun } = await studio();
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  for (const user of [admin, arjun, neha]) {
    await signIn(page, user);
    for (const path of ["/home", "/tasks", "/clients", "/projects", "/people"]) {
      await page.goto(path);
      // People is not on offer to every role: only pages that open count.
      if (await page.locator("main h1").count()) {
        await expect(isNarrow(page) ? opener(page) : box(page)).toBeVisible();
      }
    }
  }
});

// Acceptance criterion 3.
test("a Guest and a Client see no quick add on any page", async ({ page }) => {
  const { admin } = await studio();
  const farah = await addMember(admin, "Farah Khan", "GUEST");
  const asha = await addMember(admin, "Asha Rao", "CLIENT");

  await openAs(page, farah, "/home");
  for (const path of ["/home", "/tasks", "/clients", "/projects", "/people"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await expect(box(page)).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Quick add" }),
    ).toHaveCount(0);
    await expect(button(page, "Preview")).toHaveCount(0);
    await expect(opener(page)).toHaveCount(0);
  }
  await page.goto("/home");
  await expect(page.locator("main h1")).toBeVisible();
  await shot(page, "S29", "guest-no-box");

  await signIn(page, asha);
  for (const path of ["/home", "/tasks"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await expect(box(page)).toHaveCount(0);
  }
});

// E11 S151: folded away on a narrow screen, unchanged on a wider one.
test("on a narrow screen the box opens from one button and folds away again", async ({ page }) => {
  const { admin } = await studio();
  await openAs(page, admin, "/home");

  if (!isNarrow(page)) {
    await expect(box(page)).toBeVisible();
    await expect(opener(page)).toBeHidden();
    await expect(closer(page)).toBeHidden();
    await box(page).press("Escape");
    await expect(box(page)).toBeVisible();
    return;
  }

  await expect(opener(page)).toBeVisible();
  await expect(box(page)).toBeHidden();
  await shot(page, "S151", "closed");

  await openBox(page);
  await expect(box(page)).toBeFocused();
  await expect(opener(page)).toBeHidden();
  await shot(page, "S151", "open");

  // Closing keeps what was typed and gives the focus back to the button.
  await box(page).fill("Half a thought");
  await closer(page).click();
  await expect(box(page)).toBeHidden();
  await expect(opener(page)).toBeFocused();
  await openBox(page);
  await expect(box(page)).toHaveValue("Half a thought");
  await box(page).press("Escape");
  await expect(box(page)).toBeHidden();
  await expect(opener(page)).toBeFocused();

  // An error leaves it open; another page folds it.
  await openBox(page);
  await box(page).fill("");
  await button(page, "Preview").click();
  await expect(box(page)).toHaveAttribute("aria-invalid", "true");
  await shot(page, "S151", "nothing-typed");
  await button(page, "Open menu").click();
  await page.getByRole("link", { name: "Tasks", exact: true }).click();
  await expect(page).toHaveURL(/\/tasks$/);
  await expect(box(page)).toBeHidden();
  await expect(opener(page)).toBeVisible();
});
