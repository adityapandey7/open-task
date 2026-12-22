// S18 to S20: watchers and tags, comments, history.
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addMember,
  addProject,
  addTasks,
  alert,
  dialog,
  newAdmin,
  openAs,
  shot,
  status,
  studio,
} from "./client-work-db";
import { breakServerCalls, button, captureCall, heading } from "./helpers";

const TITLE = "Design Diwali hamper banner set";

/** The mockups' task, as T-1: GreenLeaf Foods, owned by Neha. */
async function seeded() {
  const all = await studio();
  const { admin, greenleaf } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const dev = await addMember(admin, "Dev Patel", "MEMBER");
  const farah = await addMember(admin, "Farah Khan", "GUEST");
  const asha = await addMember(admin, "Asha Rao", "CLIENT");
  const diwali = await addProject(admin, greenleaf, "Diwali campaign");
  await addTasks(admin, [
    {
      title: TITLE,
      description:
        "Three sizes for the website and two for social. Use the approved festive palette.",
      owner: neha,
      clientId: greenleaf,
      projectId: diwali,
      status: "In progress",
      priority: "HIGH",
      start: "2026-12-10",
      due: "2026-12-15",
    },
  ]);
  return { ...all, neha, dev, farah, asha };
}

const panel = (
  page: Page,
  name: "Watchers" | "Tags" | "Comments" | "History",
) => page.locator(`main section[aria-label="${name}"]`);
const chips = (page: Page, name: "Watchers" | "Tags") =>
  panel(page, name).locator(".chip > span");
const comments = (page: Page) => page.locator("main li.comment");
const box = (page: Page) => page.getByLabel("Add a comment");
const radio = (page: Page, name: "Internal" | "Shared") =>
  page.locator("main fieldset.vis label").filter({ hasText: name }).first();
const people = (page: Page) =>
  page.getByRole("listbox", { name: "People to mention" }).getByRole("option");

async function addWatcher(page: Page, label: string) {
  await page.getByLabel("Add a watcher").selectOption({ label });
  await panel(page, "Watchers").getByRole("button", { name: "Add" }).click();
}

async function post(page: Page, text: string) {
  await box(page).fill(text);
  await button(page, "Post comment").click();
  await expect(
    panel(page, "Comments").getByText("Comment posted."),
  ).toBeVisible();
}

const share = (workspaceId: string) =>
  query("UPDATE tasks SET visibility = 'SHARED' WHERE workspace_id = $1", [
    workspaceId,
  ]);

// S18 criterion 1.
test("an Admin adds watchers and tags, and they show on the task", async ({
  page,
}) => {
  const { admin } = await seeded();
  await openAs(page, admin, "/tasks/T-1");
  await expect(panel(page, "Watchers").getByText("No watchers.")).toBeVisible();
  await expect(panel(page, "Tags").getByText("No tags.")).toBeVisible();

  await page.getByLabel("Add a watcher").selectOption({
    label: "Farah Khan (Guest)",
  });
  await expect(panel(page, "Watchers")).toContainText(
    "Farah will be able to read this task. Guests do not see internal comments or history.",
  );
  await panel(page, "Watchers").getByRole("button", { name: "Add" }).click();
  await expect(panel(page, "Watchers")).toContainText(
    "Farah Khan is now watching.",
  );
  await addWatcher(page, "Dev Patel");
  await expect(chips(page, "Watchers")).toHaveText(["Farah Khan", "Dev Patel"]);

  const tag = page.getByLabel("Add a tag");
  for (const name of ["Festive", "Banner"]) {
    await tag.fill(name);
    await tag.press("Enter");
    await expect(panel(page, "Tags")).toContainText(`Tag ${name} added.`);
  }
  await tag.fill("Festive season hamper campaign 2026");
  await panel(page, "Tags").getByRole("button", { name: "Add" }).click();
  await expect(panel(page, "Tags").getByRole("alert")).toHaveText(
    "Use 30 characters or fewer.",
  );
  await tag.fill("");
  await page.reload();
  await expect(chips(page, "Tags")).toHaveText(["Festive", "Banner"]);
  await expect(chips(page, "Watchers")).toHaveText(["Farah Khan", "Dev Patel"]);
  await shot(page, "S18");

  await button(page, "Remove Banner").click();
  await expect(chips(page, "Tags")).toHaveText(["Festive"]);
  await tag.fill("Ban");
  await expect(
    page.getByRole("listbox", { name: "Tags to add" }).getByRole("option"),
  ).toHaveText(["Banner", 'Create "Ban"']);
  await shot(page, "S18", "suggestions");

  const restore = await breakServerCalls(page);
  await tag.press("Enter");
  await expect(panel(page, "Tags").getByRole("alert")).toHaveText(
    "We could not save that. Please try again.",
  );
  await restore();
});

// S111: the suggestions used to close between the press and the click, and the
// button moved from under the pointer.
test("Add stays under the pointer while the tag suggestions are open", async ({ page }) => {
  const { admin } = await seeded();
  await openAs(page, admin, "/tasks/T-1");
  const tag = page.getByLabel("Add a tag");
  const list = page.getByRole("listbox", { name: "Tags to add" });
  const add = panel(page, "Tags").getByRole("button", { name: "Add" });
  await tag.fill("Festive");
  await expect(list).toBeVisible();
  // At the end of the page a shorter list would make the browser scroll.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await add.scrollIntoViewIfNeeded();
  const before = (await add.boundingBox())!;
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await expect(list).toBeVisible();
  expect(await add.boundingBox()).toEqual(before);
  await page.mouse.up();
  await expect(panel(page, "Tags")).toContainText("Tag Festive added.");
  await expect(chips(page, "Tags")).toHaveText(["Festive"]);

  // Leaving the box any other way still closes the list.
  await tag.fill("Ban");
  await expect(list).toBeVisible();
  await tag.press("Tab");
  await expect(list).toHaveCount(0);
});

// S18 criterion 2.
test("a watcher can read the task but gains no edit rights", async ({
  page,
}) => {
  const { admin, dev } = await seeded();
  await openAs(page, admin, "/tasks/T-1");
  await addWatcher(page, "Dev Patel");
  await expect(chips(page, "Watchers")).toHaveText(["Dev Patel"]);

  await openAs(page, dev, "/tasks");
  await expect(page.locator("main tbody tr")).toContainText("Watching");
  await shot(page, "S18", "list");

  await openAs(page, dev, "/tasks/T-1");
  await expect(heading(page, TITLE)).toBeVisible();
  await expect(chips(page, "Watchers")).toHaveText(["Dev Patel (you)"]);
  await expect(
    page.locator("main").getByRole("link", { name: /Edit|Update/ }),
  ).toHaveCount(0);
  await expect(page.getByLabel("Add a watcher")).toHaveCount(0);
  await expect(page.getByLabel("Add a tag")).toHaveCount(0);
  await expect(page.locator("main .chip button")).toHaveCount(0);
  await expect(
    page.locator("main").getByRole("link", { name: "GreenLeaf Foods" }),
  ).toHaveCount(0);
  await shot(page, "S18", "watcher");

  await page.goto("/tasks/T-1/edit");
  // The quick-add box (S29) is a form too, and is on every page for a Member.
  await expect(page.locator("main form.form")).toHaveCount(0);
});

// S18 criterion 3.
test("Clients and outsiders cannot be made watchers", async ({
  page,
  request,
}) => {
  const { admin, asha, farah } = await seeded();
  const outsider = await newAdmin();
  await openAs(page, admin, "/tasks/T-1");
  const options = await page
    .getByLabel("Add a watcher")
    .locator("option")
    .allTextContents();
  expect(options.join()).not.toContain("Asha");
  expect(options).not.toContain("Neha Iyer");

  await page.getByLabel("Add a watcher").selectOption({
    label: "Farah Khan (Guest)",
  });
  const send = await captureCall(
    page,
    panel(page, "Watchers").getByRole("button", { name: "Add" }),
  );
  const cookies = (await page.context().cookies())
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join("; ");
  for (const forged of [asha.membershipId, outsider.membershipId]) {
    const response = await send(request, [admin.membershipId, "T-1", forged], {
      cookie: cookies,
    });
    expect(await response.text()).toContain("cannot-watch");
  }
  expect(
    await query("SELECT 1 FROM task_watchers WHERE membership_id = ANY($1)", [
      [asha.membershipId, outsider.membershipId, farah.membershipId],
    ]),
  ).toHaveLength(0);

  // The Add that follows a deactivation says only that it cannot be done.
  await page.reload();
  await page.getByLabel("Add a watcher").selectOption({
    label: "Farah Khan (Guest)",
  });
  await query("UPDATE memberships SET deactivated_at = now() WHERE id = $1", [
    farah.membershipId,
  ]);
  await panel(page, "Watchers").getByRole("button", { name: "Add" }).click();
  await expect(panel(page, "Watchers").getByRole("alert")).toHaveText(
    "That person cannot watch this task.",
  );
});

test("a Manager unassigned meanwhile is told nothing was saved", async ({
  page,
}) => {
  const { arjun } = await seeded();
  await openAs(page, arjun, "/tasks/T-1");
  await query("DELETE FROM client_managers WHERE membership_id = $1", [
    arjun.membershipId,
  ]);
  await page.getByLabel("Add a tag").fill("Late");
  await panel(page, "Tags").getByRole("button", { name: "Add" }).click();
  await expect(alert(page)).toContainText(
    "That change was not saved. You no longer have permission to edit this task.",
  );
  await expect(button(page, "Reload")).toBeVisible();
});

// S19 criteria 1 and 4.
test("a comment is Internal by default, and an Internal task offers no Shared", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { admin } = await seeded();
  await openAs(page, admin, "/tasks/T-1");
  await expect(
    panel(page, "Comments").getByText("No comments yet."),
  ).toBeVisible();
  await expect(radio(page, "Internal").locator("input")).toBeChecked();
  await expect(radio(page, "Shared").locator("input")).toBeDisabled();
  await expect(radio(page, "Shared")).toContainText(
    "Not available: this task is Internal.",
  );

  await button(page, "Post comment").click();
  await expect(panel(page, "Comments").getByRole("alert")).toHaveText(
    "Write a comment first.",
  );
  await post(page, "<img src=x onerror=alert(1)> as typed");
  await expect(comments(page)).toHaveCount(1);
  await expect(comments(page)).toContainText("Priya Sharma (you)");
  await expect(comments(page)).toContainText("just now");
  await expect(comments(page).locator(".badge")).toHaveText("Internal");
  await expect(comments(page).locator("p")).toHaveText(
    "<img src=x onerror=alert(1)> as typed",
  );
  await expect(page.locator("main img")).toHaveCount(0);
  await expect(box(page)).toHaveValue("");
  expect(
    await query(
      "SELECT visibility::text FROM comments WHERE workspace_id = $1",
      [admin.workspaceId],
    ),
  ).toEqual([{ visibility: "INTERNAL" }]);
  expect(errors).toEqual([]);
});

// S19 criterion 2.
test("a mention offers only people who can see the comment", async ({
  page,
}) => {
  const { admin, farah } = await seeded();
  await share(admin.workspaceId);
  await openAs(page, admin, "/tasks/T-1");
  await addWatcher(page, "Farah Khan (Guest)");
  await addWatcher(page, "Dev Patel");
  await expect(chips(page, "Watchers")).toHaveCount(2);

  await box(page).pressSequentially("@");
  await expect(people(page)).toHaveText([
    "Neha Iyer (owner)",
    "Arjun Mehta (Manager)",
    "Rahul Verma (Manager)",
    "Dev Patel (watching)",
  ]);
  await shot(page, "S19", "mention");
  await box(page).fill("");
  await box(page).pressSequentially("Ask @zo");
  await expect(panel(page, "Comments")).toContainText(
    'No one who can see this matches "zo".',
  );

  await radio(page, "Shared").click();
  await box(page).fill("");
  await box(page).pressSequentially("@fa");
  await expect(people(page)).toHaveText(["Farah Khan (Guest)"]);
  await box(page).press("Enter");
  await expect(box(page)).toHaveValue("@Farah Khan ");
  // Switched back to Internal: the Guest cannot see it.
  await radio(page, "Internal").click();
  await button(page, "Post comment").click();
  await expect(panel(page, "Comments").getByRole("alert")).toHaveText(
    "Farah Khan cannot see this comment. Remove the mention, or choose who can see it again.",
  );
  await expect(box(page)).toHaveValue("@Farah Khan ");

  await radio(page, "Shared").click();
  await button(page, "Post shared comment").click();
  await expect(dialog(page)).toContainText(
    "People at GreenLeaf Foods and Guests on this task will be able to read it. It cannot be edited or deleted.",
  );
  await expect(
    dialog(page).getByRole("button", { name: "Cancel" }),
  ).toBeFocused();
  await shot(page, "S19", "confirm");
  await dialog(page)
    .getByRole("button", { name: "Post shared comment" })
    .click();
  await expect(comments(page).locator(".mention")).toHaveText("@Farah Khan");
  await expect(radio(page, "Internal").locator("input")).toBeChecked();
  expect(
    await query(
      "SELECT membership_id FROM comment_mentions WHERE workspace_id = $1",
      [admin.workspaceId],
    ),
  ).toEqual([{ membership_id: farah.membershipId }]);
});

// S19 criterion 3.
test("a Guest never receives an Internal comment", async ({
  page,
  request,
}) => {
  const { admin, farah } = await seeded();
  await share(admin.workspaceId);
  await openAs(page, admin, "/tasks/T-1");
  await addWatcher(page, "Farah Khan (Guest)");
  await expect(chips(page, "Watchers")).toHaveCount(1);
  await post(page, "SECRET margin is thin");
  await radio(page, "Shared").click();
  await box(page).fill("Drafts will be with you by Friday.");
  await button(page, "Post shared comment").click();
  await dialog(page)
    .getByRole("button", { name: "Post shared comment" })
    .click();
  await expect(comments(page)).toHaveCount(2);
  await shot(page, "S19");

  const payloads: Promise<string>[] = [];
  page.on("response", (response) => {
    if (response.url().includes("/tasks")) {
      payloads.push(response.text().catch(() => ""));
    }
  });
  await openAs(page, farah, "/tasks/T-1");
  await expect(comments(page)).toHaveCount(1);
  await expect(comments(page)).toContainText(
    "Drafts will be with you by Friday.",
  );
  await expect(panel(page, "Comments").locator("h2")).toHaveText("Comments 1");
  await expect(panel(page, "Comments")).toContainText(
    "Only your team can add comments.",
  );
  await expect(box(page)).toHaveCount(0);
  await expect(page.getByRole("tab")).toHaveCount(0);
  expect(await page.content()).not.toContain("SECRET");
  const received = await Promise.all(payloads);
  expect(received.join()).toContain("Drafts will be with you");
  expect(received.join()).not.toContain("SECRET");
  await shot(page, "S19", "guest");

  // A forged request for the comments or the history answers no better.
  await openAs(page, admin, "/tasks/T-1");
  const send = await captureCall(
    page,
    page.getByRole("tab", { name: "History" }),
  );
  await openAs(page, farah, "/tasks/T-1");
  const cookie = (await page.context().cookies())
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
  const response = await send(request, [farah.membershipId, "T-1"], { cookie });
  const answer = await response.text();
  expect(answer).toContain("denied");
  expect(answer).not.toContain("SECRET");
  expect(answer).not.toContain("comment");
});

test("a comment written as access ends is not posted", async ({ page }) => {
  const { admin, dev } = await seeded();
  await openAs(page, admin, "/tasks/T-1");
  await addWatcher(page, "Dev Patel");
  await expect(chips(page, "Watchers")).toHaveCount(1);
  await openAs(page, dev, "/tasks/T-1");
  await box(page).fill("Too late");
  await query("DELETE FROM task_watchers WHERE membership_id = $1", [
    dev.membershipId,
  ]);
  await button(page, "Post comment").click();
  await expect(alert(page)).toContainText(
    "Your comment was not posted. You no longer have access to this task.",
  );
  await expect(
    page.locator("main").getByRole("link", { name: "Go to Tasks" }),
  ).toBeVisible();
});

// S20 criterion 1.
test("history shows who, when, what and source, newest first", async ({
  page,
}) => {
  const { admin, neha } = await seeded();
  await openAs(page, admin, "/tasks/T-1");
  await page.getByRole("tab", { name: "History" }).click();
  await expect(panel(page, "History")).toContainText(
    "No history recorded for this task.",
  );

  await page.getByRole("tab", { name: "Comments" }).click();
  await post(page, "Please keep the logo clear.");
  await addWatcher(page, "Dev Patel");
  await expect(chips(page, "Watchers")).toHaveCount(1);
  await page.getByLabel("Add a tag").fill("Festive");
  await page.getByLabel("Add a tag").press("Enter");
  await expect(chips(page, "Tags")).toHaveCount(1);
  await page.getByRole("link", { name: "Edit task" }).click();
  await page
    .getByLabel("Description")
    .fill("Three sizes for the website only.");
  await button(page, "Save changes").click();
  await expect(
    status(page).filter({ hasText: "Changes saved." }),
  ).toBeVisible();

  await page.getByRole("tab", { name: "History" }).click();
  await expect(page).toHaveURL(/\?tab=history$/);
  const lines = page.locator("main ol.history li");
  await expect(lines.locator(".what")).toHaveText([
    "Priya Sharma changed the description",
    "Priya Sharma added tag Festive",
    "Priya Sharma added watcher Dev Patel",
    /^Priya Sharma added an Internal comment\s*Internal$/,
  ]);
  await expect(lines.first().locator(".when")).toHaveText("just now · via App");
  await lines.first().getByText("Show change").click();
  await expect(lines.first().locator("dd").last()).toHaveText(
    "Three sizes for the website only.",
  );
  await expect(page.locator("main ol.history")).not.toContainText("logo clear");
  await shot(page, "S20");

  // Older entries, from before: 20 at a time.
  const [{ id }] = await query<{ id: string }>(
    "SELECT id FROM tasks WHERE workspace_id = $1",
    [admin.workspaceId],
  );
  await query(
    `INSERT INTO activity_entries (id, workspace_id, entity_type, entity_id,
       actor_id, field, old_value, new_value, source, created_at)
     SELECT gen_random_uuid()::text, $1, 'task', $2, $3, 'title',
       'Title ' || (n - 1), 'Title ' || n, 'WHATSAPP',
       timestamptz '2026-12-08 10:00Z' + n * interval '1 minute'
     FROM generate_series(1, 20) n`,
    [admin.workspaceId, id, neha.membershipId],
  );
  await page.reload();
  await expect(lines).toHaveCount(20);
  await button(page, "Show older changes").click();
  await expect(lines).toHaveCount(24);
  await expect(lines.last()).toContainText(
    "Neha Iyer changed title from Title 0 to Title 1",
  );
  await expect(lines.last()).toContainText(
    "8 Dec 2026, 15:31 · WhatsApp",
  );
  await expect(button(page, "Show older changes")).toHaveCount(0);

  const restore = await breakServerCalls(page);
  await page.getByRole("tab", { name: "Comments" }).click();
  await page.getByRole("tab", { name: "History" }).click();
  await expect(panel(page, "History").getByRole("alert")).toHaveText(
    "We could not load the history.",
  );
  await restore();
  await button(page, "Try again").click();
  await expect(lines).toHaveCount(20);
});

// S20 criterion 2.
test("history is denied to someone without access to the task", async ({
  page,
  request,
}) => {
  const { admin, dev } = await seeded();
  await openAs(page, dev, "/tasks");
  await page.goto("/tasks/T-1?tab=history");
  await expect(heading(page, "Page not found")).toBeVisible();
  await expect(page.locator("main ol.history")).toHaveCount(0);
  expect(await page.content()).not.toContain(TITLE);

  await openAs(page, admin, "/tasks/T-1");
  const send = await captureCall(
    page,
    page.getByRole("tab", { name: "History" }),
  );
  await openAs(page, dev, "/tasks");
  const cookie = (await page.context().cookies())
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
  const response = await send(request, [dev.membershipId, "T-1"], { cookie });
  const answer = await response.text();
  expect(answer).toContain("denied");
  expect(answer).not.toContain("entries");
});
