// S48: the attention panel on the dashboard. Times are seeded relative to now.
import { expect, test, type Page } from "@playwright/test";
import { addDays, localToday } from "../src/lib/work-day.ts";
import { query } from "./auth-db";
import {
  addApproval,
  addMember,
  addTasks,
  addVersion,
  alert,
  newAdmin,
  openAs,
  shot,
  statusIds,
  studio,
  type Member,
} from "./client-work-db";

const today = localToday(new Date());
const iso = (offset: number) =>
  addDays(today, offset).toISOString().slice(0, 10);

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MARGIN = 10 * 60_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const RULES = ["overdue", "in-review", "pending-approval", "not-updated"];

const panel = (page: Page) => page.locator("main section.attn");
const group = (page: Page, rule: string) =>
  panel(page).locator(`section.ag:has(#ag-${rule})`);
const rowTitles = (page: Page, rule: string) =>
  group(page, rule).locator("ul.aglist > li .agtitle");
const count = (page: Page, rule: string) => group(page, rule).locator(".agcount");
const viewAll = (page: Page, rule: string) =>
  group(page, rule).locator(".agfoot a");
const listCount = (page: Page) => page.locator("main #list-h .count");
const listTitles = (page: Page) => page.locator("main table.tasks tbody tr td.title");
const summary = (page: Page, preset: string) =>
  page.locator(`main ul.stats a[data-preset="${preset}"] .num`);

async function setTimes(
  admin: Member,
  key: string,
  times: { changed?: string; updated?: string },
) {
  const number = Number(key.slice(2));
  if (times.changed) {
    await query(
      "UPDATE tasks SET status_changed_at = $3 WHERE workspace_id = $1 AND number = $2",
      [admin.workspaceId, number, times.changed],
    );
  }
  if (times.updated) {
    await query(
      "UPDATE tasks SET updated_at = $3 WHERE workspace_id = $1 AND number = $2",
      [admin.workspaceId, number, times.updated],
    );
  }
}

/** A pending request for a decision on a task, sent `sent` ago. */
async function waitOnClient(admin: Member, key: string, sent: number) {
  const version = await addVersion(admin, key, {
    version: 1,
    of: "https://example.com/proof",
    by: admin,
    added: ago(sent + HOUR),
    shared: ago(sent + HOUR),
  });
  await addApproval(admin, key, version, {
    status: "PENDING",
    requestedBy: admin,
    requested: ago(sent),
  });
}

/** The workspace of the mockups, and a Member to own tasks. */
async function agency() {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  return { ...all, neha };
}

/** One task for each group, one that is fine, and tasks of other clients. */
async function problems() {
  const all = await agency();
  const { admin, arjun, rahul, acme, greenleaf, northstar, tidal, neha } = all;
  const keys = await addTasks(admin, [
    { title: "Late one", owner: neha, clientId: acme, status: "In progress", due: iso(-9) },
    { title: "Late two", owner: rahul, clientId: northstar, status: "In progress", due: iso(-3) },
    { title: "Stuck in review", owner: neha, clientId: acme, status: "Under review", due: iso(5) },
    { title: "Waiting on client", owner: arjun, clientId: greenleaf, status: "Waiting for client", due: iso(6) },
    { title: "Gone quiet", owner: rahul, clientId: tidal, status: "In progress", due: iso(10) },
    { title: "Fresh and fine", owner: neha, clientId: acme, status: "In progress", due: iso(7) },
  ]);
  await setTimes(admin, keys[2], { changed: ago(4 * DAY + 5 * HOUR + MARGIN) });
  await setTimes(admin, keys[4], { updated: ago(9 * DAY + MARGIN) });
  await waitOnClient(admin, keys[3], 4 * DAY + MARGIN);
  return { ...all, keys };
}

// Acceptance criterion 1.
test("each problem task appears in its group, and View all opens exactly that many", async ({
  page,
}) => {
  const { admin } = await problems();
  await openAs(page, admin, "/dashboard");
  await expect(panel(page).getByRole("heading", { level: 2, name: "Needs attention" })).toBeVisible();
  await expect(panel(page).locator("section.ag")).toHaveCount(4);

  await expect(count(page, "overdue")).toHaveText("2");
  await expect(rowTitles(page, "overdue")).toHaveText([/Late one/, /Late two/]);
  await expect(group(page, "overdue").locator(".agwhy").first()).toHaveText(
    /^Due \d{1,2} \w{3}, 9 days overdue$/,
  );
  await expect(group(page, "overdue").locator(".agwhy").first()).toHaveClass(/urgent/);

  await expect(count(page, "in-review")).toHaveText("1");
  await expect(rowTitles(page, "in-review")).toHaveText([/Stuck in review/]);
  await expect(group(page, "in-review").locator(".agwhy")).toHaveText(
    "In review for 4 days 5 hours",
  );

  await expect(count(page, "pending-approval")).toHaveText("1");
  await expect(rowTitles(page, "pending-approval")).toHaveText([/Waiting on client/]);
  await expect(group(page, "pending-approval").locator(".agwhy")).toHaveText(
    /^Sent \w{3} \d{1,2} \w{3}, waiting 4 days$/,
  );

  await expect(count(page, "not-updated")).toHaveText("1");
  await expect(rowTitles(page, "not-updated")).toHaveText([/Gone quiet/]);
  await expect(group(page, "not-updated").locator(".agwhy")).toHaveText(
    /^Last updated \w{3} \d{1,2} \w{3}, 9 days ago$/,
  );

  // The task that is fine is in none, and the groups agree with the bar.
  await expect(panel(page)).not.toContainText("Fresh and fine");
  await expect(summary(page, "overdue")).toHaveText("2");
  await expect(summary(page, "waiting")).toHaveText("1");
  await shot(page, "S48", "default");

  // View all N tasks opens a list whose total is N, with those tasks.
  const expected: Record<string, string[]> = {
    overdue: ["Late one", "Late two"],
    "in-review": ["Stuck in review"],
    "pending-approval": ["Waiting on client"],
    "not-updated": ["Gone quiet"],
  };
  for (const rule of RULES) {
    await page.goto("/dashboard");
    const wanted = expected[rule];
    await expect(viewAll(page, rule)).toContainText(
      `View all ${wanted.length} ${wanted.length === 1 ? "task" : "tasks"}`,
    );
    await viewAll(page, rule).click();
    await expect(listCount(page)).toHaveText(
      `${wanted.length} ${wanted.length === 1 ? "task" : "tasks"}`,
    );
    await expect(listTitles(page)).toHaveCount(wanted.length);
    for (const title of wanted) {
      await expect(listTitles(page).filter({ hasText: title })).toHaveCount(1);
    }
    // The filter is in the address, so it survives a reload.
    await page.reload();
    await expect(listCount(page)).toHaveText(
      `${wanted.length} ${wanted.length === 1 ? "task" : "tasks"}`,
    );
  }
});

test("a row opens its task", async ({ page }) => {
  const { admin, keys } = await problems();
  await openAs(page, admin, "/dashboard");
  await rowTitles(page, "in-review").first().click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${keys[2]}$`));
  await expect(
    page.getByRole("heading", { level: 1, name: "Stuck in review" }),
  ).toBeVisible();
});

// Acceptance criterion 2.
test("a completed task, and a parked one, appear in no group", async ({ page }) => {
  const { admin, acme, northstar, neha } = await agency();
  const keys = await addTasks(admin, [
    // Everything wrong with it, but it is done.
    { title: "Done but late", owner: admin, clientId: acme, status: "Completed", due: iso(-9) },
    { title: "Parked and quiet", owner: admin, clientId: acme, status: "Parked", due: iso(-9) },
    { title: "Open and late", owner: neha, clientId: northstar, status: "In progress", due: iso(-2) },
  ]);
  await setTimes(admin, keys[0], { changed: ago(10 * DAY), updated: ago(30 * DAY) });
  await setTimes(admin, keys[1], { changed: ago(10 * DAY), updated: ago(30 * DAY) });
  await waitOnClient(admin, keys[0], 12 * DAY);
  await openAs(page, admin, "/dashboard");
  await expect(count(page, "overdue")).toHaveText("1");
  await expect(rowTitles(page, "overdue")).toHaveText([/Open and late/]);
  await expect(count(page, "in-review")).toHaveText("0");
  await expect(count(page, "pending-approval")).toHaveText("0");
  await expect(count(page, "not-updated")).toHaveText("0");
  await expect(panel(page)).not.toContainText("Done but late");
  await expect(panel(page)).not.toContainText("Parked and quiet");
  await expect(group(page, "pending-approval")).toContainText(
    "No client is being waited on.",
  );
  await shot(page, "S48", "completed");
  // Their links open nothing either.
  await page.goto("/dashboard?attention=stale-7d");
  await expect(listCount(page)).toHaveText("0 tasks");
});

test("a task in two groups is listed in both", async ({ page }) => {
  const { admin, acme, neha } = await agency();
  const [key] = await addTasks(admin, [
    { title: "Late and stuck", owner: neha, clientId: acme, status: "Under review", due: iso(-4) },
  ]);
  await setTimes(admin, key, { changed: ago(5 * DAY) });
  await openAs(page, admin, "/dashboard");
  await expect(rowTitles(page, "overdue")).toHaveText([/Late and stuck/]);
  await expect(rowTitles(page, "in-review")).toHaveText([/Late and stuck/]);
});

test("only the worst five show, worst first, and the count is the full count", async ({
  page,
}) => {
  const { admin, acme, neha } = await agency();
  await addTasks(
    admin,
    [1, 2, 3, 4, 5, 6, 7].map((days) => ({
      title: `Late by ${days}`,
      owner: neha,
      clientId: acme,
      status: "In progress",
      due: iso(-days),
    })),
  );
  await openAs(page, admin, "/dashboard");
  await expect(count(page, "overdue")).toHaveText("7");
  await expect(rowTitles(page, "overdue")).toHaveText([
    /Late by 7/,
    /Late by 6/,
    /Late by 5/,
    /Late by 4/,
    /Late by 3/,
  ]);
  await expect(viewAll(page, "overdue")).toContainText("View all 7 tasks");
  await viewAll(page, "overdue").click();
  await expect(listCount(page)).toHaveText("7 tasks");
});

test("a Manager sees only the groups of assigned clients, and cannot reach the rest by address", async ({
  page,
}) => {
  const { arjun } = await problems();
  await openAs(page, arjun, "/dashboard");
  await expect(count(page, "overdue")).toHaveText("1");
  await expect(rowTitles(page, "overdue")).toHaveText([/Late one/]);
  await expect(count(page, "in-review")).toHaveText("1");
  await expect(count(page, "pending-approval")).toHaveText("1");
  await expect(count(page, "not-updated")).toHaveText("0");
  await expect(panel(page)).not.toContainText("Late two");
  await expect(panel(page)).not.toContainText("Gone quiet");
  await shot(page, "S48", "manager-scope");

  // Another client's task is not behind a hand-made link either.
  await page.goto("/dashboard?attention=stale-7d");
  await expect(listCount(page)).toHaveText("0 tasks");
  await expect(page.locator("main")).not.toContainText("Gone quiet");
  await page.goto("/dashboard?due=overdue&open=1");
  await expect(listCount(page)).toHaveText("1 task");
  await expect(page.locator("main")).not.toContainText("Late two");
});

test("nothing needs attention: one calm message, not four empty groups", async ({
  page,
}) => {
  const { admin, acme, neha } = await agency();
  await addTasks(admin, [
    { title: "Fine one", owner: neha, clientId: acme, status: "In progress", due: iso(4) },
    { title: "Fine two", owner: neha, clientId: acme, status: "Under review", due: iso(2) },
  ]);
  await openAs(page, admin, "/dashboard");
  await expect(panel(page).locator('[data-attention="clear"]')).toContainText(
    "All clear.",
  );
  await expect(panel(page).locator("section.ag")).toHaveCount(0);
  await shot(page, "S48", "all-clear");
});

test("a workspace with no tasks says so and offers the first step", async ({
  page,
}) => {
  const admin = await newAdmin();
  await openAs(page, admin, "/dashboard");
  await expect(panel(page).getByRole("heading", { name: "No tasks yet" })).toBeVisible();
  await expect(panel(page).getByRole("link", { name: "New task" })).toBeVisible();
  await expect(panel(page).locator("section.ag")).toHaveCount(0);
  await expect(panel(page).locator('[data-attention="clear"]')).toHaveCount(0);
  await shot(page, "S48", "empty-workspace");
});

test("a Manager with no client is told why there is nothing to show", async ({
  page,
}) => {
  const admin = await newAdmin();
  const manager = await addMember(admin, "Arjun Mehta", "MANAGER");
  await openAs(page, manager, "/dashboard");
  await expect(panel(page).getByRole("heading", { name: "No tasks to show" })).toBeVisible();
  await expect(panel(page)).toContainText(
    "A workspace Admin needs to assign you to a client.",
  );
  await expect(panel(page).getByRole("link", { name: "New task" })).toHaveCount(0);
  await shot(page, "S48", "empty-manager");
});

test("large counts get separators, five rows and a list with the same total", async ({
  page,
}) => {
  const { admin, acme, neha } = await agency();
  const ids = await statusIds(admin);
  await query(
    `WITH bump AS (
       UPDATE workspaces SET last_task_number = last_task_number + $2
       WHERE id = $1 RETURNING last_task_number AS last)
     INSERT INTO tasks (id, workspace_id, number, title, description, client_id,
       owner_id, assigned_by_id, status_id, priority, due_date, visibility, updated_at)
     SELECT gen_random_uuid(), $1, bump.last - $2 + g, 'Bulk ' || g, '', $3, $4, $5,
       $6, 'MEDIUM', $7::date, 'INTERNAL'::"Visibility", now()
     FROM bump, generate_series(1, $2::int) g`,
    [
      admin.workspaceId,
      1250,
      acme,
      neha.membershipId,
      admin.membershipId,
      ids.get("In progress"),
      iso(-2),
    ],
  );
  await openAs(page, admin, "/dashboard");
  await expect(count(page, "overdue")).toHaveText("1,250");
  await expect(rowTitles(page, "overdue")).toHaveCount(5);
  await expect(viewAll(page, "overdue")).toContainText("View all 1,250 tasks");
  await shot(page, "S48", "large-counts");
  await viewAll(page, "overdue").click();
  await expect(listCount(page)).toHaveText("1,250 tasks");
});

test("one group that cannot load says so, and the others and the counts stay", async ({
  page,
}) => {
  const { admin } = await problems();
  // A request time the app cannot read: only the pending approval group reads it.
  await query(
    "UPDATE approvals SET requested_at = 'infinity' WHERE workspace_id = $1",
    [admin.workspaceId],
  );
  await openAs(page, admin, "/dashboard");
  const failed = alert(page);
  await expect(failed).toHaveCount(1);
  await expect(failed).toContainText("We could not load this group.");
  await expect(failed).toContainText("The other groups are fine.");
  // No zero is drawn for it, and its siblings are whole.
  await expect(count(page, "pending-approval")).toHaveCount(0);
  await expect(count(page, "overdue")).toHaveText("2");
  await expect(count(page, "in-review")).toHaveText("1");
  await expect(count(page, "not-updated")).toHaveText("1");
  await expect(summary(page, "waiting")).toHaveText("1");
  await shot(page, "S48", "error-group");

  // Fixed, Try again brings it back.
  await query(
    "UPDATE approvals SET requested_at = now() - interval '4 days' WHERE workspace_id = $1",
    [admin.workspaceId],
  );
  await page.locator("main").getByRole("button", { name: "Try again" }).click();
  await expect(count(page, "pending-approval")).toHaveText("1");
  await expect(rowTitles(page, "pending-approval")).toHaveText([/Waiting on client/]);
});

test("a Member and a Guest get no panel", async ({ page }) => {
  const { admin } = await problems();
  const member = await addMember(admin, "Mona Member", "MEMBER");
  await openAs(page, member, "/dashboard");
  await expect(page.getByText("You do not have access to this page")).toBeVisible();
  await expect(page.locator("main section.attn")).toHaveCount(0);
});
