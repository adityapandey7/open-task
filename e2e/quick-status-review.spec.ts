// S27: one-tap status, send for review, and a manager's decision.
import { expect, test, type Page } from "@playwright/test";
import { addDays, localToday } from "../src/lib/work-day.ts";
import { query } from "./auth-db";
import {
  addMember,
  addTasks,
  dialog,
  openAs,
  shot,
  signIn,
  studio,
  type Member,
} from "./client-work-db";
import { breakServerCalls, button, captureCall, heading } from "./helpers";

const today = localToday(new Date());
const iso = (offset: number) =>
  addDays(today, offset).toISOString().slice(0, 10);

const statusButton = (page: Page, key: string) =>
  page
    .locator("main")
    .getByRole("button", { name: new RegExp(`^${key}\\. Status: `) });
const item = (page: Page, name: string) =>
  page.getByRole("menuitemradio", { name, exact: true });
// The page left behind by a client-side move stays in the document, hidden.
const notice = (page: Page) => page.locator('[data-testid="page-notice"]:visible');
const panel = (page: Page, name: string) =>
  page
    .locator("main section.panel")
    .filter({ has: page.getByRole("heading", { name, exact: true }) });
const numberOf = (key: string) => Number(key.slice(2));

async function addDeliverable(admin: Member, key: string, by: Member) {
  await query(
    `INSERT INTO deliverables (id, workspace_id, task_id, kind, url, added_by_id)
     SELECT gen_random_uuid()::text, workspace_id, id, 'LINK'::"DeliverableKind",
            'https://example.com/work', $3
     FROM tasks WHERE workspace_id = $1 AND number = $2`,
    [admin.workspaceId, numberOf(key), by.membershipId],
  );
}

const stored = (admin: Member, key: string) =>
  query<{ status: string; version: number }>(
    `SELECT s.name::text AS status, t.version FROM tasks t
     JOIN task_statuses s ON s.id = t.status_id
     WHERE t.workspace_id = $1 AND t.number = $2`,
    [admin.workspaceId, numberOf(key)],
  ).then(([row]) => row);

const logged = (admin: Member, key: string) =>
  query<{ field: string; old_value: string | null; new_value: string | null }>(
    `SELECT a.field, a.old_value, a.new_value FROM activity_entries a
     JOIN tasks t ON t.id = a.entity_id
     WHERE t.workspace_id = $1 AND t.number = $2 ORDER BY a.sequence`,
    [admin.workspaceId, numberOf(key)],
  );

async function agency() {
  const all = await studio();
  const { admin, greenleaf } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const farah = await addMember(admin, "Farah Khan", "GUEST");
  const [plain, ready, review, other, guest] = await addTasks(admin, [
    {
      title: "Draft Diwali hamper banner concepts",
      owner: neha,
      clientId: greenleaf,
      status: "Not started",
      due: iso(0),
    },
    {
      title: "Week 50 social posts, final copy",
      owner: neha,
      clientId: greenleaf,
      status: "In progress",
      due: iso(2),
    },
    {
      title: "Hamper packaging proof",
      owner: neha,
      clientId: greenleaf,
      status: "Under review",
      due: iso(3),
    },
    {
      title: "Hamper flyer proof",
      owner: neha,
      clientId: greenleaf,
      status: "Under review",
      due: iso(4),
    },
    {
      title: "Guest's proof",
      owner: farah,
      clientId: greenleaf,
      status: "Under review",
      due: iso(1),
    },
  ]);
  await addDeliverable(admin, ready, neha);
  await addDeliverable(admin, review, neha);
  await addDeliverable(admin, other, neha);
  await addDeliverable(admin, guest, farah);
  return { ...all, neha, farah, plain, ready, review, other, guest };
}

// Acceptance criterion 1.
test("I change my own task's status from My Work in one tap, and it is logged", async ({
  page,
}) => {
  const { admin, neha, plain } = await agency();
  await openAs(page, neha, "/home");
  const trigger = statusButton(page, plain);
  await expect(trigger).toHaveAccessibleName(
    `${plain}. Status: Not started. Change status`,
  );
  await expect(trigger).toHaveAttribute("aria-haspopup", "menu");

  await trigger.click();
  await expect(page.getByRole("menu", { name: "Set status" })).toBeVisible();
  await expect(page.getByRole("menuitemradio")).toHaveCount(7);
  await expect(item(page, "Not started Current")).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(item(page, "In progress")).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await shot(page, "S27", "menu");

  await item(page, "In progress").click();
  // The refreshed row, not only the notice.
  await expect(trigger).toHaveAccessibleName(
    `${plain}. Status: In progress. Change status`,
  );
  await expect(notice(page)).toHaveText(`${plain} is now In progress.`);
  await expect(heading(page, "My Work")).toBeVisible();
  await shot(page, "S27", "saved");

  expect(await stored(admin, plain)).toEqual({
    status: "In progress",
    version: 1,
  });
  expect(await logged(admin, plain)).toEqual([
    { field: "status", old_value: "Not started", new_value: "In progress" },
  ]);
  // Reload: it is what is stored.
  await page.reload();
  await expect(statusButton(page, plain)).toHaveAccessibleName(
    `${plain}. Status: In progress. Change status`,
  );
});

test("the status menu works from the keyboard", async ({ page }) => {
  const { neha, plain } = await agency();
  await openAs(page, neha, "/home");
  const trigger = statusButton(page, plain);
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(item(page, "Not started Current")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await expect(item(page, "In progress")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(trigger).toHaveAccessibleName(
    `${plain}. Status: In progress. Change status`,
  );
});

test("the same menu changes the status on the task page", async ({ page }) => {
  const { admin, neha, plain } = await agency();
  await openAs(page, neha, `/tasks/${plain}`);
  await expect(panel(page, "Status")).toBeVisible();
  await statusButton(page, plain).click();
  await item(page, "Parked").click();
  await expect(statusButton(page, plain)).toHaveAccessibleName(
    `${plain}. Status: Parked. Change status`,
  );
  await expect(panel(page, "Status")).toContainText(`${plain} is now Parked.`);
  expect((await stored(admin, plain)).status).toBe("Parked");
  await shot(page, "S27", "task-status");
});

test("a change someone else made meanwhile is not overwritten", async ({
  page,
}) => {
  const { admin, neha, plain } = await agency();
  await openAs(page, neha, "/home");
  await query(
    `UPDATE tasks SET version = version + 1,
       status_id = (SELECT id FROM task_statuses WHERE workspace_id = $1 AND name = 'Under review')
     WHERE workspace_id = $1 AND number = $2`,
    [admin.workspaceId, numberOf(plain)],
  );
  const trigger = statusButton(page, plain);
  await trigger.click();
  await item(page, "Parked").click();
  await expect(trigger).toHaveAccessibleName(
    `${plain}. Status: Under review. Change status`,
  );
  await expect(notice(page)).toHaveText(
    `${plain} changed. Showing the latest.`,
  );
  expect((await stored(admin, plain)).status).toBe("Under review");
});

test("a change that cannot be saved says so and can be tried again", async ({
  page,
}) => {
  const { admin, neha, plain } = await agency();
  await openAs(page, neha, "/home");
  const unbreak = await breakServerCalls(page);
  const trigger = statusButton(page, plain);
  await trigger.click();
  await item(page, "In progress").click();
  const message = page.getByRole("alert").filter({ hasText: "did not save" });
  await expect(message).toHaveText(
    `${plain} did not save. Its status is still Not started. Try again`,
  );
  await expect(trigger).toHaveAccessibleName(
    `${plain}. Status: Not started. Change status`,
  );
  await shot(page, "S27", "failed");
  await unbreak();
  await message.getByRole("button", { name: "Try again" }).click();
  await expect(trigger).toHaveAccessibleName(
    `${plain}. Status: In progress. Change status`,
  );
  await expect(message).toHaveCount(0);
  expect((await stored(admin, plain)).status).toBe("In progress");
});

// Acceptance criterion 2.
test("I send a task that has a deliverable for review, and it moves to Under review", async ({
  page,
}) => {
  const { admin, neha, ready, arjun } = await agency();
  await openAs(page, neha, `/tasks/${ready}`);
  const status = panel(page, "Status");
  await expect(status).toContainText(
    "Moves this task to Under review so a Manager can decide.",
  );
  await shot(page, "S27", "send");
  await button(page, "Send for review").click();
  await expect(statusButton(page, ready)).toHaveAccessibleName(
    `${ready}. Status: Under review. Change status`,
  );
  await expect(status).toContainText(`${ready} is now Under review.`);
  await expect(button(page, "Send for review")).toHaveCount(0);
  expect((await stored(admin, ready)).status).toBe("Under review");
  expect((await logged(admin, ready)).map((row) => row.field)).toEqual([
    "status",
    "review",
  ]);
  await shot(page, "S27", "sent");

  // The Manager now finds it under To review, and is told who sent it.
  await openAs(page, arjun, "/home");
  await expect(
    page.locator("main section.mw-sec").filter({ hasText: "To review" }),
  ).toContainText("Week 50 social posts, final copy");
  await openAs(page, arjun, `/tasks/${ready}`);
  await expect(panel(page, "Review decision")).toContainText(
    "Neha Iyer sent this for review on",
  );
});

test("Send for review is disabled until the task has a deliverable", async ({
  page,
}) => {
  const { admin, neha, plain } = await agency();
  await openAs(page, neha, `/tasks/${plain}`);
  const send = button(page, "Send for review");
  await expect(send).toHaveAttribute("aria-disabled", "true");
  await expect(panel(page, "Status")).toContainText("Add a deliverable first.");
  await expect(send).toHaveAccessibleDescription("Add a deliverable first.");
  await shot(page, "S27", "no-deliverable");
  // Disabled for the person, so the click has to be forced.
  await send.click({ force: true });
  await expect(statusButton(page, plain)).toHaveAccessibleName(
    `${plain}. Status: Not started. Change status`,
  );
  // The menu says the same.
  await statusButton(page, plain).click();
  const blocked = page.getByRole("menuitemradio", { name: /^Under review/ });
  await expect(blocked).toHaveAttribute("aria-disabled", "true");
  await expect(blocked).toContainText("Add a deliverable first.");
  await blocked.click({ force: true });
  await expect(blocked).toBeVisible();
  expect((await stored(admin, plain)).status).toBe("Not started");
});

// Acceptance criterion 3.
// S114: a reason is for what cannot be chosen, not for the status it has.
test("a task under review without a deliverable shows its status as current, with no reason", async ({
  page,
}) => {
  const { admin, neha, greenleaf } = await agency();
  const [bare] = await addTasks(admin, [
    { title: "Hamper label", owner: neha, clientId: greenleaf, status: "Under review", due: iso(1) },
  ]);
  await openAs(page, neha, `/tasks/${bare}`);
  await statusButton(page, bare).click();
  const current = page.getByRole("menuitemradio", { name: /^Under review/ });
  await expect(current).toHaveText("Under reviewCurrent");
  await expect(current).toHaveAttribute("aria-checked", "true");
  await expect(current).not.toHaveAttribute("aria-disabled", "true");
  await expect(page.getByRole("menu")).not.toContainText("Add a deliverable first.");
  await shot(page, "S114");
  await current.click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  expect(await stored(admin, bare)).toEqual({ status: "Under review", version: 0 });
});

test("a Manager approves with a note and the owner sees it", async ({
  page,
}) => {
  const { admin, arjun, neha, review } = await agency();
  await openAs(page, arjun, "/home");
  // The To review row opens the task.
  await page
    .getByRole("link", { name: `Approve ${review}, opens the task` })
    .click();
  await expect(heading(page, "Hamper packaging proof")).toBeVisible();
  const decision = panel(page, "Review decision");
  await expect(decision).toContainText(
    "Approve to complete it, or request changes with a note.",
  );
  await shot(page, "S27", "decision");

  await decision.getByRole("button", { name: "Approve" }).click();
  await expect(dialog(page)).toContainText("Status will change to Completed.");
  await expect(dialog(page).getByLabel("Note (optional)")).toBeVisible();
  await shot(page, "S27", "approve");
  await dialog(page).getByLabel("Note (optional)").fill("Approved. Ship it.");
  await dialog(page).getByRole("button", { name: "Approve" }).click();

  await expect(statusButton(page, review)).toHaveAccessibleName(
    `${review}. Status: Completed. Change status`,
  );
  await expect(notice(page)).toHaveText(
    `${review} approved. It is now Completed.`,
  );
  await expect(panel(page, "Review decision")).toHaveCount(0);
  expect(await stored(admin, review)).toMatchObject({ status: "Completed" });
  expect((await logged(admin, review)).map((row) => row.field)).toEqual([
    "status",
    "review",
    "comment",
  ]);

  // The owner reads the note on the task.
  await openAs(page, neha, `/tasks/${review}`);
  await expect(page.locator("main")).toContainText("Approved. Ship it.");
});

test("a Manager requests changes with a required note, and the owner can send it again", async ({
  page,
}) => {
  const { admin, arjun, neha, other } = await agency();
  await openAs(page, arjun, `/tasks/${other}`);
  await panel(page, "Review decision")
    .getByRole("button", { name: "Request changes" })
    .click();
  await expect(dialog(page)).toContainText(
    "Status will change to Changes requested. Neha Iyer sees your note on the task.",
  );
  const submit = dialog(page).getByRole("button", {
    name: "Request changes",
    exact: true,
  });
  await submit.click();
  await expect(dialog(page).getByRole("alert")).toHaveText(
    "! Add a note so Neha knows what to change.",
  );
  await expect(dialog(page).getByLabel("Note for Neha (required)")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await shot(page, "S27", "changes-error");
  expect((await stored(admin, other)).status).toBe("Under review");

  await dialog(page)
    .getByLabel("Note for Neha (required)")
    .fill("Hashtags on post 3 are wrong. Please fix and resend.");
  await submit.click();
  await expect(statusButton(page, other)).toHaveAccessibleName(
    `${other}. Status: Changes requested. Change status`,
  );
  await expect(notice(page)).toHaveText(
    `Changes requested on ${other}. It is now Changes requested.`,
  );
  expect(await stored(admin, other)).toMatchObject({
    status: "Changes requested",
  });
  expect((await logged(admin, other)).map((row) => row.field)).toEqual([
    "status",
    "review",
    "comment",
  ]);
  const [comment] = await query<{ body: string; visibility: string }>(
    `SELECT c.body, c.visibility::text FROM comments c
     JOIN tasks t ON t.id = c.task_id
     WHERE t.workspace_id = $1 AND t.number = $2`,
    [admin.workspaceId, numberOf(other)],
  );
  expect(comment).toEqual({
    body: "Hashtags on post 3 are wrong. Please fix and resend.",
    visibility: "INTERNAL",
  });

  // The owner sees the note, and can fix it and send it again.
  await openAs(page, neha, `/tasks/${other}`);
  await expect(page.locator("main")).toContainText(
    "Hashtags on post 3 are wrong. Please fix and resend.",
  );
  await expect(statusButton(page, other)).toHaveAccessibleName(
    `${other}. Status: Changes requested. Change status`,
  );
  await expect(button(page, "Send for review")).toBeEnabled();
  await shot(page, "S27", "owner-note");
  await button(page, "Send for review").click();
  await expect(statusButton(page, other)).toHaveAccessibleName(
    `${other}. Status: Under review. Change status`,
  );
});

test("a decision on a task that changed meanwhile is not applied", async ({
  page,
}) => {
  const { admin, arjun, review } = await agency();
  await openAs(page, arjun, `/tasks/${review}`);
  await panel(page, "Review decision")
    .getByRole("button", { name: "Approve" })
    .click();
  await query(
    `UPDATE tasks SET version = version + 1,
       status_id = (SELECT id FROM task_statuses WHERE workspace_id = $1 AND name = 'Parked')
     WHERE workspace_id = $1 AND number = $2`,
    [admin.workspaceId, numberOf(review)],
  );
  await dialog(page).getByRole("button", { name: "Approve" }).click();
  await expect(dialog(page)).toContainText(
    `${review} changed. Showing the latest.`,
  );
  await shot(page, "S27", "changed");
  await dialog(page).getByRole("button", { name: "Close" }).click();
  await expect(statusButton(page, review)).toHaveAccessibleName(
    `${review}. Status: Parked. Change status`,
  );
  await expect(panel(page, "Review decision")).toHaveCount(0);
  expect((await stored(admin, review)).status).toBe("Parked");
});

test("a decision that cannot be saved keeps the note and the dialog", async ({
  page,
}) => {
  const { admin, arjun, other } = await agency();
  await openAs(page, arjun, `/tasks/${other}`);
  await panel(page, "Review decision")
    .getByRole("button", { name: "Request changes" })
    .click();
  await dialog(page).getByLabel("Note for Neha (required)").fill("Please redo.");
  const unbreak = await breakServerCalls(page);
  await dialog(page)
    .getByRole("button", { name: "Request changes", exact: true })
    .click();
  await expect(dialog(page).getByRole("alert")).toContainText(
    `${other} did not save. Its status is still Under review and your note is kept below.`,
  );
  await expect(dialog(page).getByLabel("Note for Neha (required)")).toHaveValue(
    "Please redo.",
  );
  await unbreak();
  expect((await stored(admin, other)).status).toBe("Under review");
});

// Acceptance criterion 4.
test("a Member or Guest has no decision controls, and a direct attempt is refused", async ({
  page,
}) => {
  const { admin, arjun, neha, farah, review, guest } = await agency();

  // Their own tasks under review: status, but nothing to decide.
  await openAs(page, neha, `/tasks/${review}`);
  await expect(statusButton(page, review)).toBeVisible();
  await expect(panel(page, "Review decision")).toHaveCount(0);
  await expect(button(page, "Approve")).toHaveCount(0);
  await expect(button(page, "Request changes")).toHaveCount(0);
  await shot(page, "S27", "member-view");
  await openAs(page, farah, `/tasks/${guest}`);
  await expect(statusButton(page, guest)).toBeVisible();
  await expect(panel(page, "Review decision")).toHaveCount(0);
  await expect(button(page, "Approve")).toHaveCount(0);

  // A forged call, as a stale page would send it.
  await openAs(page, arjun, `/tasks/${review}`);
  await panel(page, "Review decision")
    .getByRole("button", { name: "Approve" })
    .click();
  const decide = await captureCall(
    page,
    dialog(page).getByRole("button", { name: "Approve", exact: true }),
  );
  for (const person of [neha, farah]) {
    await signIn(page, person);
    const reply = await decide(page.request, [
      person.membershipId,
      review,
      0,
      "approve",
      "Sneaky",
    ]);
    expect(await reply.text()).toContain('"status":"denied"');
  }
  expect(await stored(admin, review)).toEqual({
    status: "Under review",
    version: 0,
  });
  expect(
    await query("SELECT 1 FROM comments WHERE workspace_id = $1", [
      admin.workspaceId,
    ]),
  ).toHaveLength(0);
});

test("a Manager cannot decide on a task they own", async ({ page }) => {
  const { admin, arjun, greenleaf } = await agency();
  const [mine] = await addTasks(admin, [
    {
      title: "Q1 content plan outline",
      owner: arjun,
      clientId: greenleaf,
      status: "Under review",
    },
  ]);
  await openAs(page, arjun, `/tasks/${mine}`);
  await expect(panel(page, "Review decision")).toContainText(
    "You own this task, so you cannot decide on it. Another Manager or an Admin can approve it or request changes.",
  );
  await expect(button(page, "Approve")).toHaveCount(0);
  await expect(button(page, "Request changes")).toHaveCount(0);
  await shot(page, "S27", "own-task");
});
