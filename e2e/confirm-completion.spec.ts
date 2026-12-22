// E10 S86: confirming or dismissing a reported "Done". A task is made through the
// app's own form so that its owner is sent a real notification; the owner then
// replies "Done" to that email (the fake inbound provider, as in S85), which
// raises the flag. What the confirmers and the reporter do next goes through the
// screens. One test per acceptance criterion plus the mockup's states
// (screenshots S86-*). Every test runs at both viewports.
import { randomBytes } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addClientUser,
  addMember,
  addTasks,
  openAs,
  shot,
  signIn,
  studio,
  type Member,
} from "./client-work-db";
import { breakServerCalls, button, holdServerCalls, isNarrow, openBefore } from "./helpers";
import { postInbound } from "./helpers/inbound";

const hex = () => randomBytes(8).toString("hex");

async function agency() {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  const dev = await addMember(all.admin, "Dev Patel", "MEMBER");
  const meera = await addClientUser(all.admin, "Meera Kapoor", all.acme);
  return { ...all, neha, dev, meera };
}
type Agency = Awaited<ReturnType<typeof agency>>;

interface Reported {
  key: string;
  title: string;
  taskId: string;
  replyTo: string;
  subject: string;
}

/** Creates a task from /tasks/new as the Admin; its owner is sent the assigned email. */
async function notified(
  page: Page,
  a: Agency,
  owner: string,
  over: { client?: string } = {},
): Promise<Reported> {
  const title = `Festive banner ${hex()}`;
  await openAs(page, a.admin, "/tasks/new");
  const main = page.locator("main");
  await main.getByLabel("Title").fill(title);
  await main.getByLabel("Client").selectOption({ label: over.client ?? "Acme Retail" });
  await main.getByLabel("Owner").selectOption({ label: owner });
  await main.getByLabel("Due date").fill("2026-12-23");
  await button(page, "Create task").click();
  await expect(main.getByRole("status").filter({ hasText: "created" })).toContainText("created");
  const [task] = await query<{ id: string; number: number }>(
    "SELECT id, number FROM tasks WHERE workspace_id = $1 AND title = $2",
    [a.admin.workspaceId, title],
  );
  const [mail] = await query<{ headers: Record<string, string>; subject: string }>(
    "SELECT headers, subject FROM outbound_emails WHERE workspace_id = $1 AND task_id = $2",
    [a.admin.workspaceId, task.id],
  );
  return {
    key: `T-${task.number}`,
    title,
    taskId: task.id,
    replyTo: mail.headers["Reply-To"],
    subject: mail.subject,
  };
}

async function say(page: Page, n: Reported, from: Member, text: string) {
  const response = await postInbound(page.request, {
    to: n.replyTo,
    from: from.email,
    subject: `Re: ${n.subject}`,
    text,
    messageId: hex(),
  });
  expect(response.status()).toBe(200);
}

/** A task its owner has reported done by email. */
async function reported(
  page: Page,
  a: Agency,
  owner: Member = a.neha,
  over: { client?: string } = {},
): Promise<Reported> {
  const n = await notified(page, a, owner.name ?? "Neha Iyer", over);
  await say(page, n, owner, "Done");
  return n;
}

const row = async (n: Reported) => {
  const [found] = await query<{
    status: string;
    reported: string | null;
    reporter: string | null;
    version: number;
  }>(
    `SELECT s.name AS status, t.reported_done_at::text AS reported,
            t.reported_done_by_id AS reporter, t.version
     FROM tasks t JOIN task_statuses s ON s.id = t.status_id WHERE t.id = $1`,
    [n.taskId],
  );
  return found;
};

const banner = (page: Page) =>
  page.getByRole("region", { name: "Reported done, needs confirmation" });
const marker = (page: Page) => page.locator("main .er-marker").first();
const notice = (page: Page) => page.getByTestId("page-notice");
const history = (page: Page) => page.locator('main section[aria-label="History"]');
const dlg = (page: Page) => page.getByRole("dialog");
const confirmButton = (page: Page, label = "Confirm and complete") =>
  banner(page).getByRole("button", { name: label });

/** A dialog's screenshot is the viewport: the scrim covers the viewport only. */
async function viewportShot(page: Page, state: string) {
  await page.screenshot({
    path: `e2e/__screenshots__/S86-${test.info().project.name}-${state}.png`,
  });
}

async function openHistory(page: Page, user: Member, key: string) {
  await openAs(page, user, `/tasks/${key}?tab=history`);
  await expect(page.getByRole("tab", { name: "History" })).toHaveAttribute("aria-selected", "true");
}

const statusId = async (a: Agency, name: string) =>
  (
    await query<{ id: string }>(
      "SELECT id FROM task_statuses WHERE workspace_id = $1 AND name = $2",
      [a.admin.workspaceId, name],
    )
  )[0].id;

// ---- Criterion 1: an emailed Done keeps the task open and shows up for the confirmer ----

test("an emailed Done leaves the task open with a banner and appears in the confirmer's My Work, the list and the bell", async ({
  page,
}) => {
  const a = await agency();
  const n = await reported(page, a);
  const before = await row(n);
  expect(before.reporter).toBe(a.neha.membershipId);
  expect(before.status).not.toBe("Completed");

  // The Admin's task page: the banner with its two buttons, nothing closed.
  await openAs(page, a.admin, `/tasks/${n.key}`);
  await expect(banner(page)).toContainText("Reported done by email, waiting for confirmation.");
  await expect(banner(page)).toContainText('Neha Iyer replied "Done"');
  await expect(banner(page)).toContainText("Nothing has been closed until you decide.");
  await expect(confirmButton(page)).toBeVisible();
  await expect(banner(page).getByRole("button", { name: "Dismiss" })).toBeVisible();
  await expect(page.locator("main .phead").getByText("Reported done")).toBeVisible();
  await shot(page, "S86", "banner");

  // My Work: a To confirm section, with the report and a Review link.
  await openAs(page, a.admin, "/home");
  const section = page.locator('main [data-section="confirm"]');
  await expect(section.getByRole("heading", { name: "To confirm" })).toBeVisible();
  await expect(section).toContainText(n.title);
  await expect(section).toContainText("Reported by Neha Iyer");
  // One card, its number in a box (S131).
  await expect(section).toHaveClass(/mw-card/);
  await expect(section.locator("header .badge.warn")).toHaveText("1");
  await expect(section.getByRole("link", { name: `Review ${n.key}, opens the task` })).toBeVisible();
  await shot(page, "S86", "find");
  // The client's Manager sees it too; the reporter, a Member, has no such section.
  await openAs(page, a.arjun, "/home");
  await expect(page.locator('main [data-section="confirm"]')).toContainText(n.title);
  await openAs(page, a.neha, "/home");
  await expect(page.locator('main [data-section="confirm"]')).toHaveCount(0);

  // The task list: the chip with its count, and the list it filters to.
  await openAs(page, a.admin, "/tasks");
  const chip = page.getByRole("link", { name: /^Awaiting confirmation/ });
  await expect(chip).toContainText("1");
  await chip.click();
  await expect(page.getByRole("link", { name: /^Awaiting confirmation/ })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(page.locator("main .tasks tr", { hasText: n.title })).toContainText(
    "Reported by Neha Iyer",
  );
  await shot(page, "S86", "list-chip");

  // The bell: the Admin is told, the reporter is not.
  await openAs(page, a.admin, "/notifications");
  await expect(page.locator("main")).toContainText(`Neha Iyer reported ${n.key}`);
  await expect(page.locator("main")).toContainText("done by email. Needs your confirmation.");
  await shot(page, "S86", "notify-arrived");
  await openAs(page, a.neha, "/notifications");
  await expect(page.locator("main")).not.toContainText("Needs your confirmation");
});

// ---- Criterion 2: Confirm completes the task and logs both people ----

test("Confirm completes the task through the dialog, logs the reporter and the confirmer and tells the reporter", async ({
  page,
}) => {
  const a = await agency();
  const n = await reported(page, a);
  await openAs(page, a.admin, `/tasks/${n.key}`);
  await confirmButton(page).click();
  await expect(dlg(page)).toContainText(`Confirm Neha Iyer's report on ${n.key}`);
  await expect(dlg(page)).toContainText("Saved in History. Internal: Clients never see it.");
  await expect(dlg(page)).toContainText("Completed");
  // On a phone it stands on the bottom edge, its two buttons side by side (S131).
  if (isNarrow(page)) {
    const box = (await dlg(page).boundingBox())!;
    expect(Math.round(box.x)).toBe(0);
    expect(Math.round(box.y + box.height)).toBe(page.viewportSize()!.height);
    const cancel = (await dlg(page).getByRole("button", { name: "Cancel" }).boundingBox())!;
    const confirm = (await dlg(page).getByRole("button", { name: "Confirm and complete" }).boundingBox())!;
    expect(Math.round(cancel.y)).toBe(Math.round(confirm.y));
  }
  await viewportShot(page, "confirm-open");
  await dlg(page).getByLabel("Note (optional)").fill("Checked on the live site");
  await dlg(page).getByRole("button", { name: "Confirm and complete" }).click();

  // The page says so, and has changed.
  await expect(notice(page)).toContainText(`${n.key} confirmed and completed.`);
  await expect(notice(page)).toContainText("Neha Iyer is told.");
  await expect(notice(page).locator(".alert-done svg")).toBeVisible();
  await expect(page.locator("main .phead")).toContainText("Completed");
  await expect(banner(page)).toHaveCount(0);
  await expect(page.locator("main .phead").getByText("Reported done")).toHaveCount(0);
  const after = await row(n);
  expect(after.status).toBe("Completed");
  expect(after.reported).toBeNull();
  await shot(page, "S86", "after-confirm");

  // History names the confirmer and the reporter, with the Email mark and the reply link.
  await openHistory(page, a.admin, n.key);
  const entry = history(page).locator("li").filter({ hasText: "confirmed report from" });
  await expect(entry).toContainText("Priya Sharma");
  await expect(entry).toContainText("Neha Iyer");
  await expect(entry.locator(".emailmark")).toBeVisible();
  await expect(entry).toContainText("Checked on the live site");
  await expect(entry.locator(".dot.accent svg")).toBeVisible();
  await expect(entry.getByRole("button", { name: "View reply" })).toBeVisible();
  await expect(history(page).locator("li").filter({ hasText: "Completed" }).first()).toBeVisible();
  await shot(page, "S86", "history-confirmed");
  // The note is History and notification only: no comment.
  expect(
    (await query<{ n: string }>("SELECT count(*)::text AS n FROM comments WHERE task_id = $1", [n.taskId]))[0].n,
  ).toBe("0");

  // The reporter's page: a closable notice, and the notification.
  await openAs(page, a.neha, `/tasks/${n.key}`);
  const outcome = page.locator("main .er-marker");
  await expect(outcome).toContainText("Priya Sharma confirmed your report.");
  await expect(outcome).toContainText("Checked on the live site");
  await expect(outcome.getByRole("button")).toHaveCount(1);
  await shot(page, "S86", "reporter-confirmed");
  await outcome.getByRole("button", { name: "Close" }).click();
  await expect(page.locator("main .er-marker")).toHaveCount(0);
  await page.reload();
  await expect(page.locator("main h1")).toBeVisible();
  await expect(page.locator("main .er-marker")).toHaveCount(0);
  await openAs(page, a.neha, "/notifications");
  await expect(page.locator("main")).toContainText(`Priya Sharma confirmed your report on ${n.key}.`);
  await shot(page, "S86", "notify-decided");
});

// ---- Criterion 3: Dismiss clears the flag and leaves the status ----

test("Dismiss clears the flag, leaves the status, keeps the note in History and the reporter's notice, and a new Done raises it again", async ({
  page,
}) => {
  const a = await agency();
  const n = await reported(page, a);
  const before = await row(n);
  await openAs(page, a.admin, `/tasks/${n.key}`);
  await banner(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(dlg(page)).toContainText(`Dismiss Neha Iyer's report on ${n.key}`);
  await expect(dlg(page)).toContainText("Reported done flag is removed");
  await viewportShot(page, "dismiss-open");
  await dlg(page).getByLabel("Note for Neha (optional)").fill("The footer still shows 2026");
  await dlg(page).getByRole("button", { name: "Dismiss report" }).click();

  await expect(notice(page)).toContainText("Report dismissed.");
  await expect(notice(page)).toContainText(`${n.key} is still ${before.status}.`);
  await expect(banner(page)).toHaveCount(0);
  const after = await row(n);
  expect(after.status).toBe(before.status);
  expect(after.reported).toBeNull();
  expect(after.version).toBe(before.version);
  await shot(page, "S86", "after-dismiss");

  await openHistory(page, a.admin, n.key);
  const entry = history(page).locator("li").filter({ hasText: "dismissed report from" });
  await expect(entry).toContainText("Neha Iyer");
  await expect(entry).toContainText("The footer still shows 2026");
  await expect(entry).toContainText("status unchanged");
  await expect(entry.locator(".emailmark")).toBeVisible();
  await shot(page, "S86", "history-dismissed");
  expect(
    (await query<{ n: string }>("SELECT count(*)::text AS n FROM comments WHERE task_id = $1", [n.taskId]))[0].n,
  ).toBe("0");

  // The reporter sees the outcome and the note.
  await openAs(page, a.neha, `/tasks/${n.key}`);
  await expect(marker(page)).toContainText("Priya Sharma dismissed your report.");
  await expect(marker(page)).toContainText("The footer still shows 2026");
  await shot(page, "S86", "reporter-dismissed");
  await openAs(page, a.neha, "/notifications");
  const told1 = page.locator("main .nitem").filter({ hasText: n.key }).filter({ hasText: "dismissed your report" });
  await expect(told1).toContainText("Priya Sharma");
  await expect(told1).toContainText("The footer still shows 2026");
  await expect(told1.locator(".nico.warn")).toBeVisible();
  await shot(page, "S131", "notify-dismissed");

  // A later emailed Done raises it again, and tells the confirmers again.
  await say(page, n, a.neha, "Done");
  expect((await row(n)).reported).not.toBeNull();
  const [{ n: told }] = await query<{ n: string }>(
    `SELECT count(*)::text AS n FROM notifications
     WHERE task_id = $1 AND event = 'REPORT_ARRIVED' AND recipient_id = $2`,
    [n.taskId, a.admin.membershipId],
  );
  expect(told).toBe("2");
  await openAs(page, a.admin, `/tasks/${n.key}`);
  await expect(banner(page)).toBeVisible();
});

// ---- Criterion 4: a Client may not ----

test("a Client sees nothing of a reported Done and cannot reach the staff task page", async ({
  page,
}) => {
  const a = await agency();
  const n = await reported(page, a);
  await query("UPDATE tasks SET visibility = 'SHARED' WHERE id = $1", [n.taskId]);
  await openAs(page, a.meera, `/portal/tasks/${n.key}`);
  for (const word of ["Reported done", "reported", "Confirm", "Dismiss", "by email", "Neha Iyer replied"]) {
    await expect(page.locator("main")).not.toContainText(word);
  }
  await expect(page.getByRole("button", { name: /Confirm|Dismiss/ })).toHaveCount(0);
  await shot(page, "S86", "client");
  // The staff page is not theirs: they are sent to the portal.
  await page.goto(`/tasks/${n.key}`);
  await expect(page).toHaveURL(/\/portal/);
  // After a confirmation the portal shows Completed like any completion, naming no one.
  await openAs(page, a.admin, `/tasks/${n.key}`);
  await confirmButton(page).click();
  await dlg(page).getByRole("button", { name: "Confirm and complete" }).click();
  await expect(notice(page)).toContainText("confirmed and completed");
  await openAs(page, a.meera, `/portal/tasks/${n.key}`);
  await expect(page.locator("main")).toContainText("Completed");
  await expect(page.locator("main")).not.toContainText("confirmed");
  await expect(page.locator("main")).not.toContainText("Priya Sharma");
});

// ---- Who sees what ----

test("the reporter and a Member who may not decide see no buttons, and are told who can", async ({
  page,
}) => {
  const a = await agency();
  const n = await reported(page, a);
  await query("UPDATE tasks SET visibility = 'SHARED', owner_id = $2 WHERE id = $1", [
    n.taskId,
    a.neha.membershipId,
  ]);
  // The reporter.
  await openAs(page, a.neha, `/tasks/${n.key}`);
  await expect(marker(page)).toContainText('You replied "Done"');
  await expect(marker(page)).toContainText("The task is still open until");
  await expect(marker(page)).toContainText("Arjun Mehta (Manager)");
  // The client has a Manager, so the Admin is not named (an Admin confirms only when there is none).
  await expect(marker(page)).not.toContainText("Priya Sharma");
  // Their own reply can be read from here (S131); nothing can be decided.
  await expect(marker(page).getByRole("button")).toHaveText(["View reply"]);
  await shot(page, "S86", "reporter");
  // A Member who watches the task: sees the flag, no buttons, and who can.
  await query(
    "INSERT INTO task_watchers (id, workspace_id, task_id, membership_id) VALUES (gen_random_uuid(), $1, $2, $3)",
    [a.admin.workspaceId, n.taskId, a.dev.membershipId],
  );
  await openAs(page, a.dev, `/tasks/${n.key}`);
  await expect(marker(page)).toContainText('Neha Iyer replied "Done"');
  await expect(marker(page)).toContainText("can confirm or dismiss it. You cannot.");
  await expect(marker(page).getByRole("button")).toHaveCount(0);
  await shot(page, "S86", "member");
});

test("nobody can confirm when the reporter is the only Admin and the client has no Manager", async ({
  page,
}) => {
  const a = await agency();
  // Tidal Fitness has no Manager; Priya is the only Admin and reports it herself.
  const n = await notified(page, a, "Neha Iyer", { client: "Tidal Fitness" });
  await say(page, n, a.admin, "Done");
  await openAs(page, a.admin, `/tasks/${n.key}`);
  await expect(marker(page)).toContainText("Reported done by email, but nobody can confirm it.");
  await expect(marker(page)).toContainText("you cannot confirm your own report");
  await expect(marker(page).getByRole("link", { name: "People" })).toBeVisible();
  await expect(marker(page).getByRole("button")).toHaveCount(0);
  await shot(page, "S86", "nobody");
});

// ---- The ways a press can end ----

test("a confirmer who was second is told who confirmed first, and nothing is written twice", async ({
  page,
  browser,
}) => {
  const a = await agency();
  const n = await reported(page, a);
  await openAs(page, a.admin, `/tasks/${n.key}`);
  await confirmButton(page).click();
  await expect(dlg(page)).toBeVisible();

  // Arjun confirms first, in another browser.
  const other = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const second = await other.newPage();
  await openAs(second, a.arjun, `/tasks/${n.key}`);
  await second.locator("main").getByRole("button", { name: "Confirm and complete" }).click();
  await second.getByRole("dialog").getByRole("button", { name: "Confirm and complete" }).click();
  await expect(second.getByTestId("page-notice")).toContainText("confirmed and completed");
  await other.close();

  await dlg(page).getByRole("button", { name: "Confirm and complete" }).click();
  const alertBox = dlg(page).getByRole("status");
  await expect(alertBox).toContainText("Arjun Mehta already confirmed this report");
  await expect(alertBox).toContainText(`${n.key} is Completed. You did not change anything.`);
  await viewportShot(page, "conflict");
  await dlg(page).getByRole("button", { name: "Close and show latest" }).click();
  await expect(banner(page)).toHaveCount(0);
  await expect(page.locator("main .phead")).toContainText("Completed");
  expect(
    (await query<{ n: string }>(
      "SELECT count(*)::text AS n FROM activity_entries WHERE entity_id = $1 AND field = 'reportDecision'",
      [n.taskId],
    ))[0].n,
  ).toBe("1");
});

test("a task edited meanwhile says so, keeps the report, and confirms on the second press", async ({
  page,
}) => {
  const a = await agency();
  const n = await reported(page, a);
  await openAs(page, a.admin, `/tasks/${n.key}`);
  await confirmButton(page).click();
  await expect(dlg(page)).toBeVisible();
  // Someone moves it to Not started after the page was drawn.
  await query("UPDATE tasks SET version = version + 1, status_id = $2 WHERE id = $1", [
    n.taskId,
    await statusId(a, "Not started"),
  ]);
  await dlg(page).getByRole("button", { name: "Confirm and complete" }).click();
  const alertBox = dlg(page).getByRole("status");
  await expect(alertBox).toContainText(`${n.key} changed. Showing the latest.`);
  await expect(alertBox).toContainText("The report is still waiting.");
  await expect(dlg(page).locator(".outcome")).toContainText("Not started");
  await viewportShot(page, "changed");
  expect((await row(n)).reported).not.toBeNull();
  await dlg(page).getByRole("button", { name: "Confirm and complete" }).click();
  await expect(notice(page)).toContainText("confirmed and completed");
  expect((await row(n)).status).toBe("Completed");
});

test("open subtasks are warned about every time, and Complete anyway finishes the task", async ({
  page,
}) => {
  const a = await agency();
  const n = await reported(page, a);
  await addTasks(a.admin, [
    { title: "Update email header", owner: a.neha, clientId: a.acme, status: "In progress", parent: n.key },
    { title: "Check gift cards page", owner: a.dev, clientId: a.acme, status: "Not started", parent: n.key },
  ]);
  await openAs(page, a.admin, `/tasks/${n.key}`);
  await confirmButton(page).click();
  await dlg(page).getByRole("button", { name: "Confirm and complete" }).click();
  const alertBox = dlg(page).getByRole("status");
  await expect(alertBox).toContainText("2 subtasks are still open.");
  await expect(alertBox).toContainText("Update email header");
  await expect(alertBox).toContainText("Check gift cards page");
  await viewportShot(page, "subtasks");
  expect((await row(n)).status).not.toBe("Completed");
  await dlg(page).getByRole("button", { name: "Complete anyway" }).click();
  await expect(notice(page)).toContainText("confirmed and completed");
  await expect(notice(page)).toContainText("2 subtasks are still open.");
  expect((await row(n)).status).toBe("Completed");
});

test("a save that fails keeps the note and the report, and Try again works", async ({ page }) => {
  const a = await agency();
  const n = await reported(page, a);
  await openAs(page, a.admin, `/tasks/${n.key}`);
  await confirmButton(page).click();
  await dlg(page).getByLabel("Note (optional)").fill("Checked on the live site");
  const unbreak = await breakServerCalls(page);
  await dlg(page).getByRole("button", { name: "Confirm and complete" }).click();
  const failed = dlg(page).getByRole("alert").filter({ hasText: "did not save" });
  await expect(failed).toContainText(`${n.key} did not save.`);
  await expect(failed).toContainText("Your note is kept below");
  await expect(dlg(page).getByLabel("Note (optional)")).toHaveValue("Checked on the live site");
  await viewportShot(page, "confirm-error");
  expect((await row(n)).reported).not.toBeNull();
  await unbreak();
  await dlg(page).getByRole("button", { name: "Try again" }).click();
  await expect(notice(page)).toContainText("confirmed and completed");
});

test("while it saves the buttons are off and the note is read only", async ({ page }) => {
  const a = await agency();
  const n = await reported(page, a);
  await openAs(page, a.admin, `/tasks/${n.key}`);
  await banner(page).getByRole("button", { name: "Dismiss" }).click();
  await dlg(page).getByLabel("Note for Neha (optional)").fill("The footer still shows 2026");
  const release = await holdServerCalls(page);
  await dlg(page).getByRole("button", { name: "Dismiss report" }).click();
  await expect(dlg(page).getByRole("button", { name: "Saving…" })).toBeDisabled();
  await expect(dlg(page).getByRole("button", { name: "Cancel" })).toBeDisabled();
  await expect(dlg(page).getByLabel("Note for Neha (optional)")).toHaveAttribute("readonly", "");
  await viewportShot(page, "dismiss-saving");
  release();
  await expect(notice(page)).toContainText("Report dismissed.");
});

test("a note over 1,000 characters is refused in the dialog with its length, and a dismiss that fails keeps the note", async ({
  page,
}) => {
  const a = await agency();
  const n = await reported(page, a);
  await openAs(page, a.admin, `/tasks/${n.key}`);
  await banner(page).getByRole("button", { name: "Dismiss" }).click();
  const field = dlg(page).getByLabel("Note for Neha (optional)");
  await field.fill("x".repeat(1142));
  await dlg(page).getByRole("button", { name: "Dismiss report" }).click();
  await expect(dlg(page).getByRole("alert").filter({ hasText: "1,000 characters" })).toContainText(
    "Use 1,000 characters or fewer. This note is 1,142.",
  );
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await viewportShot(page, "dismiss-long");
  expect((await row(n)).reported).not.toBeNull();
  // A network failure keeps the note too.
  await field.fill("Short note");
  const unbreak = await breakServerCalls(page);
  await dlg(page).getByRole("button", { name: "Dismiss report" }).click();
  await expect(dlg(page).getByRole("alert").filter({ hasText: "did not save" })).toContainText(
    "your note is kept below",
  );
  await expect(field).toHaveValue("Short note");
  await unbreak();
});

test("a page left open shows that someone else decided, and Show latest brings it up to date", async ({
  page,
  browser,
}) => {
  const a = await agency();
  const n = await reported(page, a);
  await openAs(page, a.admin, `/tasks/${n.key}`);
  await expect(confirmButton(page)).toBeVisible();
  const other = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const second = await other.newPage();
  await openAs(second, a.arjun, `/tasks/${n.key}`);
  await second.locator("main").getByRole("button", { name: "Dismiss" }).click();
  await second.getByRole("dialog").getByRole("button", { name: "Dismiss report" }).click();
  await expect(second.getByTestId("page-notice")).toContainText("Report dismissed.");
  await other.close();
  // The person comes back to the page.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const stale = page.locator("main .er-marker").filter({ hasText: "dismissed this report" });
  await expect(stale).toContainText("Arjun Mehta dismissed this report");
  await expect(stale).toContainText("no longer waiting for confirmation");
  await expect(stale.getByRole("button", { name: "Show latest" })).toBeVisible();
  await shot(page, "S86", "stale");
  await stale.getByRole("button", { name: "Show latest" }).click();
  await expect(page.locator("main .er-marker")).toHaveCount(0);
});

test("completing the task any other way clears the report and says so in History", async ({
  page,
}) => {
  const a = await agency();
  const n = await reported(page, a);
  await query("UPDATE tasks SET status_id = $2, version = version + 1 WHERE id = $1", [
    n.taskId,
    await statusId(a, "Not started"),
  ]);
  // Elena-style: the status control on the task page.
  await openAs(page, a.admin, `/tasks/${n.key}`);
  await page.getByRole("button", { name: "Change status" }).click();
  await page.getByRole("menuitemradio", { name: "Completed" }).click();
  await expect(page.locator("main .phead")).toContainText("Completed");
  await expect(banner(page)).toHaveCount(0);
  expect((await row(n)).reported).toBeNull();
  await openHistory(page, a.admin, n.key);
  const entry = history(page).locator("li").filter({ hasText: "Report from" });
  await expect(entry).toContainText("Neha Iyer cleared: task completed by Priya Sharma");
  await expect(entry).toContainText("no confirmation was needed");
  await shot(page, "S86", "history-cleared");
  // Nobody is told as if it had been decided.
  const [{ n: decided }] = await query<{ n: string }>(
    "SELECT count(*)::text AS n FROM notifications WHERE task_id = $1 AND event = 'REPORT_DECIDED'",
    [n.taskId],
  );
  expect(decided).toBe("0");
});

// ---- Under review, and waiting for the client ----

test("under review the client's Manager confirms and approves; the Manager who owns it cannot, but may dismiss", async ({
  page,
}) => {
  const a = await agency();
  const n = await reported(page, a);
  await query("UPDATE tasks SET status_id = $2, version = version + 1 WHERE id = $1", [
    n.taskId,
    await statusId(a, "Under review"),
  ]);
  await openAs(page, a.arjun, `/tasks/${n.key}`);
  await expect(banner(page)).toContainText(`${n.key} is Under review, so confirming also approves the review.`);
  await confirmButton(page, "Confirm and approve").click();
  await expect(dlg(page)).toContainText("The task is Under review; you may decide the review.");
  await expect(dlg(page).locator(".outcome")).toContainText("History records the review approval");
  await viewportShot(page, "review");
  await dlg(page).getByRole("button", { name: "Confirm and approve" }).click();
  await expect(notice(page)).toContainText("confirmed and completed");
  expect((await row(n)).status).toBe("Completed");
  await openHistory(page, a.admin, n.key);
  await expect(history(page)).toContainText("approved the review");
});

test("a Manager who owns an under-review task cannot confirm it (button off, with the reason) but can dismiss", async ({
  page,
}) => {
  const a = await agency();
  const n = await notified(page, a, "Arjun Mehta");
  await say(page, n, a.admin, "Done");
  await query("UPDATE tasks SET status_id = $2, version = version + 1 WHERE id = $1", [
    n.taskId,
    await statusId(a, "Under review"),
  ]);
  await openAs(page, a.arjun, `/tasks/${n.key}`);
  const off = banner(page).getByRole("button", { name: "Confirm and approve" });
  await expect(off).toHaveAttribute("aria-disabled", "true");
  await expect(banner(page)).toContainText("you cannot approve your own task.");
  await expect(banner(page)).toContainText("You can still dismiss the report.");
  // aria-disabled, not disabled: it stays focusable, and pressing it opens nothing.
  await off.click({ force: true });
  await expect(dlg(page)).toHaveCount(0);
  await shot(page, "S86", "review-own");
  expect((await row(n)).status).toBe("Under review");
  await banner(page).getByRole("button", { name: "Dismiss" }).click();
  await dlg(page).getByRole("button", { name: "Dismiss report" }).click();
  await expect(notice(page)).toContainText("Report dismissed.");
});

test("while the task waits for the client, Confirm is off with the reason and Dismiss stays", async ({
  page,
}) => {
  const a = await agency();
  const n = await reported(page, a);
  await query("UPDATE tasks SET status_id = $2, version = version + 1 WHERE id = $1", [
    n.taskId,
    await statusId(a, "Waiting for client"),
  ]);
  await openAs(page, a.admin, `/tasks/${n.key}`);
  await expect(confirmButton(page)).toHaveAttribute("aria-disabled", "true");
  await expect(banner(page)).toContainText("this task is waiting for the client's decision.");
  await expect(banner(page).getByRole("button", { name: "Dismiss" })).toBeEnabled();
  await shot(page, "S86", "client-wait");
});

// ---- Empty states of the places that find reports ----

test("the chip's list and My Work say nothing is waiting once the last report is decided", async ({
  page,
}) => {
  const a = await agency();
  const n = await reported(page, a);
  await openAs(page, a.admin, `/tasks/${n.key}`);
  await banner(page).getByRole("button", { name: "Dismiss" }).click();
  await dlg(page).getByRole("button", { name: "Dismiss report" }).click();
  await expect(notice(page)).toContainText("Report dismissed.");
  await openAs(page, a.admin, "/tasks?email=confirm");
  await expect(page.getByRole("heading", { name: "Nothing is waiting for confirmation" })).toBeVisible();
  await shot(page, "S86", "list-empty");
  await openAs(page, a.admin, "/home");
  const section = page.locator('main [data-section="confirm"]');
  await expect(section.getByRole("heading", { name: "Nothing to confirm" })).toBeVisible();
  await shot(page, "S86", "find-empty");
});

// ---- S131: the states that had no screenshot, and View reply on the banner ----

const s131 = (page: Page, state: string) =>
  page.screenshot({
    path: `e2e/__screenshots__/S131-${test.info().project.name}-${state}.png`,
  });

/** Runs `act` as another person in a browser of their own. */
async function meanwhile(
  browser: Browser,
  user: Member,
  path: string,
  act: (page: Page) => Promise<void>,
) {
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  const second = await context.newPage();
  await openAs(second, user, path);
  await act(second);
  await context.close();
}

test("View reply on the banner opens the message under History, and Close goes back to it", async ({
  page,
}) => {
  const a = await agency();
  const n = await reported(page, a);
  await openAs(page, a.admin, `/tasks/${n.key}`);
  const view = banner(page).getByRole("button", { name: "View reply" });
  await view.click();
  await expect(page.getByRole("tab", { name: "History" })).toHaveAttribute("aria-selected", "true");
  const reply = page.getByRole("region", { name: "Original reply" });
  await expect(reply.getByLabel("Reply text")).toHaveText("Done");
  await shot(page, "S131", "view-reply");
  await reply.getByRole("button", { name: "Close" }).click();
  await expect(reply).toHaveCount(0);
  await expect(view).toBeFocused();
});

test("a confirmer whose dialog is open is told when someone else dismissed the report", async ({
  page,
  browser,
}) => {
  const a = await agency();
  const n = await reported(page, a);
  await openAs(page, a.admin, `/tasks/${n.key}`);
  await confirmButton(page).click();
  await expect(dlg(page)).toBeVisible();
  await meanwhile(browser, a.arjun, `/tasks/${n.key}`, async (second) => {
    await banner(second).getByRole("button", { name: "Dismiss" }).click();
    await dlg(second).getByRole("button", { name: "Dismiss report" }).click();
    await expect(notice(second)).toContainText("Report dismissed.");
  });
  await dlg(page).getByRole("button", { name: "Confirm and complete" }).click();
  const gone = dlg(page).getByRole("status");
  await expect(gone).toContainText("Arjun Mehta dismissed this report");
  await expect(gone.locator("svg")).toBeVisible();
  await s131(page, "already-dismissed");
  expect((await row(n)).status).not.toBe("Completed");
});

test("a confirmer whose dialog is open is told when the task was completed another way", async ({
  page,
  browser,
}) => {
  const a = await agency();
  const n = await reported(page, a);
  await openAs(page, a.admin, `/tasks/${n.key}`);
  await confirmButton(page).click();
  await expect(dlg(page)).toBeVisible();
  await meanwhile(browser, a.arjun, `/tasks/${n.key}`, async (second) => {
    await second.getByRole("button", { name: "Change status" }).click();
    await second.getByRole("menuitemradio", { name: "Completed" }).click();
    await expect(second.locator("main .phead")).toContainText("Completed");
  });
  await dlg(page).getByRole("button", { name: "Confirm and complete" }).click();
  await expect(dlg(page).getByRole("status")).toContainText("Arjun Mehta");
  await expect(dlg(page).getByRole("status")).toContainText("completed");
  await s131(page, "completed-elsewhere");
});

test("a Manager who lost the client while the dialog was open changes nothing and is told so", async ({
  page,
}) => {
  const a = await agency();
  const n = await reported(page, a);
  // Arjun still sees the task as its follower, but no longer manages the client.
  await query(
    "INSERT INTO task_watchers (id, workspace_id, task_id, membership_id) VALUES (gen_random_uuid(), $1, $2, $3)",
    [a.admin.workspaceId, n.taskId, a.arjun.membershipId],
  );
  await openAs(page, a.arjun, `/tasks/${n.key}`);
  await confirmButton(page).click();
  await expect(dlg(page)).toBeVisible();
  await query("DELETE FROM client_managers WHERE workspace_id = $1 AND membership_id = $2", [
    a.admin.workspaceId,
    a.arjun.membershipId,
  ]);
  await dlg(page).getByRole("button", { name: "Confirm and complete" }).click();
  const denied = dlg(page).getByRole("alert");
  await expect(denied).toContainText("Nothing was changed. You no longer have permission");
  await expect(denied.locator("svg")).toBeVisible();
  await s131(page, "right-lost");
  expect((await row(n)).reported).not.toBeNull();
});

test("To confirm shows placeholders in its card while it loads", async ({ page }) => {
  const a = await agency();
  await reported(page, a);
  await signIn(page, a.admin);
  await openBefore(page, "/home", 'data-section="confirm"');
  const section = page.locator('main [data-section="confirm"][aria-busy="true"]');
  await expect(section.getByRole("heading", { name: "To confirm" })).toBeVisible();
  await expect(section.locator(".mw-skel")).toHaveCount(2);
  await shot(page, "S131", "find-loading");
});

test("To confirm that fails to load says so in its card and the other sections stay", async ({
  page,
}) => {
  const a = await agency();
  // Given by Arjun, so that it is in no other section of the Admin's.
  const [key] = await addTasks(a.admin, [
    { title: `Unreadable ${hex()}`, owner: a.neha, assignedBy: a.arjun, clientId: a.acme, status: "In progress" },
  ]);
  // A time that cannot be written as a date breaks only the section that shows it.
  await query(
    `UPDATE tasks SET reported_done_at = 'infinity', reported_done_by_id = $2, reported_done_via = 'EMAIL'
     WHERE workspace_id = $1 AND number = $3`,
    [a.admin.workspaceId, a.neha.membershipId, Number(key.slice(2))],
  );
  await openAs(page, a.admin, "/home");
  const failed = page.locator("main section.mw-card", {
    has: page.getByRole("heading", { name: "To confirm" }),
  });
  await expect(failed.getByRole("alert")).toContainText("We could not load tasks to confirm.");
  await expect(failed.getByRole("alert").locator("svg")).toBeVisible();
  await expect(page.locator("main .mw-err")).toHaveCount(1);
  await shot(page, "S131", "find-failed");
});
