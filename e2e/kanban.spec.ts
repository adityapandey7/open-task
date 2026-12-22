// S55: the Kanban view of /dashboard and /tasks. One test per acceptance
// criterion (columns in workspace status order for the filtered tasks; a
// permitted move by menu or drag saves; a refused move leaves the card where it
// was, with the reason) plus the mockup's states: Show 50 more with its loading
// and failed states, a Member's greyed menu on a watched task, the view
// switcher's addresses, the empty board, the phone's chip strip and sheet.
// Dates are seeded relative to now.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { addDays, localToday } from "../src/lib/work-day.ts";
import { query } from "./auth-db";
import {
  addClient,
  addMember,
  addProject,
  addTasks,
  addVersion,
  openAs,
  shot,
  statusIds,
  studio,
  viewShot,
  type Member,
} from "./client-work-db";
import { breakServerCalls, holdServerCalls, isNarrow } from "./helpers";

const today = localToday(new Date());
const iso = (offset: number) =>
  addDays(today, offset).toISOString().slice(0, 10);

const ORDER = [
  "Not started",
  "In progress",
  "Under review",
  "Waiting for client",
  "Changes requested",
  "Parked",
  "Completed",
];

const board = (page: Page) =>
  page.getByRole("region", { name: "Kanban board" });
const column = (page: Page, name: string) =>
  board(page).locator("section.kcol").filter({
    has: page.locator(".colhead").getByRole("heading", { name, exact: true }),
  });
const cardIn = (page: Page, name: string, key: string) =>
  column(page, name).locator(`li.kcard[data-key="${key}"]`);
const anyCard = (page: Page, key: string) =>
  board(page).locator(`li.kcard[data-key="${key}"]`);
const count = (page: Page, name: string) =>
  column(page, name).locator(".colhead .gcount");
const switcher = (page: Page) =>
  page.locator("main").getByRole("navigation", { name: "View", exact: true });
const notice = (page: Page) => page.locator("main [data-testid=board-notice]");
const cardMenu = (page: Page, key: string) =>
  board(page).getByRole("menu", {
    name: isNarrow(page) ? `Move ${key}` : "Move to",
  });

/** Waits until the board has stopped scrolling, so no shot is between columns. */
async function settled(page: Page) {
  let before = -1;
  await expect
    .poll(
      async () => {
        const now = await board(page).evaluate((el) => el.scrollLeft);
        const still = now === before;
        before = now;
        return still;
      },
      { intervals: [150] },
    )
    .toBe(true);
}

/**
 * One part of the board as a person sees it. A full-page shot resizes the page,
 * which moves the board sideways, so this one is the size of the screen.
 */
async function boardShot(page: Page, part: Locator, state: string) {
  await part.evaluate((el) => el.scrollIntoView({ block: "center", inline: "center" }));
  await settled(page);
  await expect(part).toBeInViewport({ ratio: 0.95 });
  await viewShot(page, "S122", state);
}

async function openMenu(page: Page, key: string) {
  await anyCard(page, key)
    .getByRole("button", { name: `Actions for ${key}` })
    .click();
  await expect(cardMenu(page, key)).toBeVisible();
  return cardMenu(page, key);
}

async function moveByMenu(page: Page, key: string, status: string) {
  const menu = await openMenu(page, key);
  await menu.getByRole("menuitem", { name: status, exact: true }).click();
  await expect(menu).toBeHidden();
}

async function stored(admin: Member, key: string) {
  const [row] = await query<{ id: string; status: string; version: number }>(
    `SELECT t.id, s.name::text AS status, t.version
       FROM tasks t
       JOIN task_statuses s ON s.workspace_id = t.workspace_id AND s.id = t.status_id
      WHERE t.workspace_id = $1 AND t.number = $2`,
    [admin.workspaceId, Number(key.slice(2))],
  );
  return row;
}

async function statusLog(taskId: string) {
  return query<{ field: string; old_value: string; new_value: string; source: string }>(
    `SELECT field, old_value, new_value, source::text FROM activity_entries
      WHERE entity_id = $1 AND field = 'status' ORDER BY sequence`,
    [taskId],
  );
}

async function agency() {
  const all = await studio();
  const { admin, arjun, acme, greenleaf, northstar } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const [hoarding, calendar, menu, poster, flyer, tagged] = await addTasks(admin, [
    { title: "Hoarding artwork", owner: neha, clientId: acme, status: "In progress", due: iso(1), priority: "HIGH" },
    { title: "Content calendar", owner: neha, clientId: acme, status: "Not started", due: iso(2) },
    { title: "Menu posters", owner: arjun, clientId: acme, status: "Under review", due: iso(-2), priority: "URGENT" },
    { title: "Clinic poster", owner: neha, clientId: northstar, status: "Not started", due: iso(4) },
    { title: "Price flyer", owner: arjun, clientId: greenleaf, status: "Completed", due: iso(-6) },
    { title: "Label proofs", owner: neha, clientId: greenleaf, status: "Waiting for client", due: iso(5), tags: ["print"], approval: "PENDING" },
  ]);
  await addVersion(admin, menu, {
    version: 1,
    of: "https://example.com/menu-posters",
    by: arjun,
    added: new Date().toISOString(),
  });
  return {
    ...all,
    neha,
    key: { hoarding, calendar, menu, poster, flyer, tagged },
  };
}

// Acceptance criterion 1: filtered tasks, Kanban chosen, columns in workspace order.
test("choosing Kanban for filtered tasks shows columns in workspace status order", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { admin, acme, key } = await agency();
  await openAs(page, admin, `/dashboard?client=${acme}`);
  await expect(switcher(page).getByRole("link", { name: "List" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await switcher(page).getByRole("link", { name: "Kanban" }).click();
  await expect(page).toHaveURL(new RegExp(`client=${acme}.*view=kanban`));
  await expect(board(page)).toBeVisible();
  await expect(switcher(page).getByRole("link", { name: "Kanban" })).toHaveAttribute(
    "aria-current",
    "page",
  );

  await expect(board(page).locator(".colhead h3")).toHaveText(ORDER);
  // The filter holds: Acme's three tasks, nothing of the other clients.
  await expect(count(page, "Not started")).toHaveText("1");
  await expect(count(page, "In progress")).toHaveText("1");
  await expect(count(page, "Under review")).toHaveText("1");
  await expect(count(page, "Completed")).toHaveText("0");
  await expect(cardIn(page, "Not started", key.calendar)).toBeVisible();
  await expect(cardIn(page, "In progress", key.hoarding)).toBeVisible();
  await expect(anyCard(page, key.poster)).toHaveCount(0);
  await expect(anyCard(page, key.flyer)).toHaveCount(0);
  await expect(column(page, "Parked")).toContainText("No tasks in this status");
  await expect(page.locator("main .kb-sum")).toHaveText("3 tasks in 7 columns");
  await expect(page.locator("main .tf-count")).toHaveText("3 of 6 tasks match");

  // What a card says: ID, title, client / project, owner, priority, due; overdue in red.
  const menu = cardIn(page, "Under review", key.menu);
  await expect(menu).toContainText(key.menu);
  await expect(menu.getByRole("link", { name: "Menu posters" })).toHaveAttribute(
    "href",
    `/tasks/${key.menu}`,
  );
  await expect(menu.locator(".kmeta")).toHaveText("Acme Retail / No project");
  await expect(menu.locator(".kowner")).toHaveText("Arjun Mehta");
  await expect(menu.locator(".kpri")).toHaveText("Urgent");
  await expect(menu.locator(".due.over")).toContainText("overdue");
  await expect(cardIn(page, "In progress", key.hoarding).locator(".due")).not.toHaveClass(/over/);
  // Group by is the list's; bulk selection stays with the list.
  await expect(page.locator("main button.tg-btn")).toHaveCount(0);
  await expect(board(page).getByRole("checkbox")).toHaveCount(0);
  await shot(page, "S55", "filtered-board");

  // All tasks: every column in order, the counts add up.
  await page.goto("/dashboard?view=kanban");
  await expect(board(page).locator(".colhead h3")).toHaveText(ORDER);
  await expect(page.locator("main .kb-sum")).toHaveText("6 tasks in 7 columns");
  await expect(cardIn(page, "Waiting for client", key.tagged)).toContainText("print");
  await expect(cardIn(page, "Waiting for client", key.tagged)).toContainText("Approval pending");
  if (isNarrow(page)) {
    // One column at a time, with a chip strip to jump between them.
    const chips = page.locator("main").getByRole("navigation", { name: "Columns" });
    await expect(chips.getByRole("button")).toHaveCount(7);
    await expect(chips.getByRole("button").first()).toHaveAttribute("aria-current", "true");
    await shot(page, "S55", "default-board");
    await chips.getByRole("button", { name: /^Completed/ }).click();
    await expect(chips.getByRole("button", { name: /^Completed/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
    await expect(cardIn(page, "Completed", key.flyer)).toBeInViewport();
    await shot(page, "S55", "chip-strip-completed");
  } else {
    await expect(page.locator("main .chipstrip")).toBeHidden();
    await shot(page, "S55", "default-board");
  }
  expect(errors).toEqual([]);
});

// Acceptance criterion 2: a permitted move, by the menu, saves.
test("an Admin moves a card by its menu, and the status saves and is logged", async ({
  page,
}) => {
  const { admin, key } = await agency();
  await openAs(page, admin, "/dashboard?view=kanban");
  const menu = await openMenu(page, key.calendar);
  // The current status is ticked and cannot be chosen; Open task is last.
  await expect(menu.getByRole("menuitem", { name: /Not started/ })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(menu.getByRole("menuitem")).toHaveCount(8);
  await expect(menu.getByRole("menuitem").last()).toHaveText("Open task");
  await shot(page, "S55", "card-menu-open");
  await menu.getByRole("menuitem", { name: "In progress", exact: true }).click();

  await expect(cardIn(page, "In progress", key.calendar)).toBeVisible();
  await expect(cardIn(page, "Not started", key.calendar)).toHaveCount(0);
  await expect(cardIn(page, "In progress", key.calendar).locator(".kmsg.ok")).toHaveText(
    "Moved to In progress",
  );
  await expect(notice(page)).toHaveText(`${key.calendar} moved to In progress.`);
  await expect(count(page, "Not started")).toHaveText("1");
  await expect(count(page, "In progress")).toHaveText("2");
  // Its place follows the due-date order: Hoarding artwork is due first.
  await expect(column(page, "In progress").locator("li.kcard")).toHaveText([
    new RegExp(key.hoarding),
    new RegExp(key.calendar),
  ]);
  await shot(page, "S55", "move-saved");

  const task = await stored(admin, key.calendar);
  expect(task).toMatchObject({ status: "In progress", version: 1 });
  expect(await statusLog(task.id)).toEqual([
    { field: "status", old_value: "Not started", new_value: "In progress", source: "APP" },
  ]);

  // A single move to Completed has no confirmation. By keyboard on a desktop.
  if (isNarrow(page)) {
    await moveByMenu(page, key.calendar, "Completed");
  } else {
    await anyCard(page, key.calendar)
      .getByRole("button", { name: `Actions for ${key.calendar}` })
      .focus();
    await page.keyboard.press("Enter");
    const open = cardMenu(page, key.calendar);
    await expect(open.getByRole("menuitem", { name: "Not started", exact: true })).toBeFocused();
    await page.keyboard.press("End");
    await page.keyboard.press("ArrowUp");
    await expect(open.getByRole("menuitem", { name: "Completed", exact: true })).toBeFocused();
    await shot(page, "S55", "keyboard-menu");
    await page.keyboard.press("Enter");
  }
  await expect(cardIn(page, "Completed", key.calendar)).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await stored(admin, key.calendar)).toMatchObject({
    status: "Completed",
    version: 2,
  });
});

// Acceptance criterion 2: a permitted move, by dragging (desktop with a mouse only).
test("an Admin drags a card to another column on a desktop, and the status saves", async ({
  page,
}) => {
  const { admin, key } = await agency();
  await openAs(page, admin, "/dashboard?view=kanban");
  const card = cardIn(page, "In progress", key.hoarding);
  if (isNarrow(page)) {
    // Phones do not drag: the menu is the way to move.
    await expect(card).not.toHaveAttribute("draggable", "true");
    await expect(card.getByRole("button", { name: `Actions for ${key.hoarding}` })).toBeVisible();
    return;
  }
  await expect(card).toHaveAttribute("draggable", "true");
  // A column in view (the board shows four at 1280 wide).
  const target = column(page, "Not started");
  // Not on the title: a link is not where a card is picked up.
  await card.locator(".kmeta").hover();
  await page.mouse.down();
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 40, { steps: 8 });
  // A second move over the target: Chromium sends dragover on movement.
  await page.mouse.move(box.x + box.width / 2 + 4, box.y + 44);
  await expect(target).toHaveClass(/drop/);
  await expect(target.locator(".droptext")).toHaveText(
    "Drop here to move to Not started",
  );
  await expect(card).toHaveClass(/ghostc/);
  // Only the viewport: a full-page capture resizes the page and ends the drag.
  await page.screenshot({ path: "e2e/__screenshots__/S55-desktop-dragging.png" });
  await page.mouse.move(box.x + box.width / 2, box.y + 48);
  await page.mouse.up();

  await expect(cardIn(page, "Not started", key.hoarding)).toBeVisible();
  await expect(count(page, "Not started")).toHaveText("3");
  await expect(count(page, "In progress")).toHaveText("0");
  expect(await stored(admin, key.hoarding)).toMatchObject({
    status: "Not started",
    version: 1,
  });
  // Dropped back on its own column: nothing happens.
  const moved = cardIn(page, "Not started", key.hoarding);
  await moved.locator(".kmeta").dragTo(column(page, "Not started"));
  await expect(target).not.toHaveClass(/drop/);
  expect(await stored(admin, key.hoarding)).toMatchObject({ version: 1 });
});

// Acceptance criterion 3: a refused move leaves the card where it was, with the reason.
test("a refused move returns the card to its column with a message, and saves nothing", async ({
  page,
}) => {
  const { admin, arjun, key } = await agency();
  await openAs(page, admin, "/dashboard?view=kanban");
  // Under review needs a deliverable, and Content calendar has none.
  await moveByMenu(page, key.calendar, "Under review");
  const card = cardIn(page, "Not started", key.calendar);
  await expect(card).toHaveClass(/refused/);
  await expect(card.getByRole("alert")).toHaveText(
    "Not moved. No deliverable is attached, which Under review needs.",
  );
  await expect(notice(page)).toHaveText(`${key.calendar} was not moved. Nothing was changed.`);
  await expect(count(page, "Not started")).toHaveText("2");
  await expect(count(page, "Under review")).toHaveText("1");
  await shot(page, "S55", "refused-move");
  expect(await stored(admin, key.calendar)).toMatchObject({
    status: "Not started",
    version: 0,
  });

  // A Manager may not complete their own task under review.
  await openAs(page, arjun, "/dashboard?view=kanban");
  await moveByMenu(page, key.menu, "Completed");
  await expect(cardIn(page, "Under review", key.menu).getByRole("alert")).toHaveText(
    `Not moved. ${key.menu} is under review. Only someone who could decide the review can complete it.`,
  );
  expect(await stored(admin, key.menu)).toMatchObject({ status: "Under review", version: 0 });

  // Changed by someone else after the board loaded: refused, and the board catches up.
  await query("UPDATE tasks SET version = version + 1 WHERE workspace_id = $1 AND number = $2", [
    admin.workspaceId,
    Number(key.hoarding.slice(2)),
  ]);
  await moveByMenu(page, key.hoarding, "Parked");
  await expect(anyCard(page, key.hoarding).getByRole("alert")).toContainText(
    `Someone else changed ${key.hoarding}`,
  );
  await expect(cardIn(page, "In progress", key.hoarding)).toBeVisible();
  expect(await stored(admin, key.hoarding)).toMatchObject({ status: "In progress", version: 1 });
  await settled(page);
  await shot(page, "S55", "refused-conflict");
  await boardShot(page, cardIn(page, "In progress", key.hoarding), "refused-conflict");
});

test("the board scrolls sideways to its last column, and long names wrap inside their card", async ({
  page,
}) => {
  const { admin, key } = await agency();
  // No spaces, so nothing to break at but the letters.
  const long = "Reconcile-and-resubmit-the-entire-FY2026-27-vendor-onboarding-bundle";
  const farzana = await addMember(admin, `Farzana ${"Venkataraghavan".repeat(3)}`, "MEMBER");
  const clinics = await addClient(admin, `Northstar-${"Diagnostics".repeat(4)}`);
  const project = await addProject(admin, clinics, `Annual-${"preventive-health-camp-".repeat(3)}`);
  const [longKey] = await addTasks(admin, [
    {
      title: long,
      owner: farzana,
      clientId: clinics,
      projectId: project,
      status: "Completed",
      priority: "URGENT",
      due: iso(3),
      // The longest name a tag may have.
      tags: ["regulatory-compliance-paper-26"],
    },
  ]);
  await openAs(page, admin, "/dashboard?view=kanban");
  // The heading does not repeat the count the line above the board gives (S122).
  await expect(page.locator("main #list-h")).toHaveText("All tasks");
  await expect(page.locator("main .kb-sum")).toHaveText("7 tasks in 7 columns");
  // The board is below the fold on the dashboard: bring it up first.
  await board(page).evaluate((el) => {
    el.scrollIntoView({ block: "start" });
    el.scrollTo({ left: el.scrollWidth });
  });
  await settled(page);
  const card = cardIn(page, "Completed", longKey);
  await expect(card).toBeInViewport();
  await expect(cardIn(page, "Not started", key.calendar)).not.toBeInViewport();
  // Nothing inside the card is wider than the card, and the card not than its column.
  expect(
    await card.evaluate((el) => {
      const edge = el.getBoundingClientRect().right;
      return [...el.querySelectorAll("*")]
        .filter((child) => child.getBoundingClientRect().right > edge + 0.5)
        .map((child) => child.className);
    }),
  ).toEqual([]);
  expect(await card.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await boardShot(page, card, "scrolled-long-names");
});

// Acceptance criterion 3 (permission): a Member's watched task cannot be moved.
test("a Member on /tasks may move their own cards, and a watched task's menu is greyed with the reason", async ({
  page,
}) => {
  const { admin, neha, arjun, acme, key } = await agency();
  const [watched] = await addTasks(admin, [
    { title: "Store signage", owner: arjun, clientId: acme, status: "Under review", due: iso(3) },
  ]);
  await query(
    `INSERT INTO task_watchers (id, workspace_id, task_id, membership_id)
     SELECT gen_random_uuid()::text, workspace_id, id, $2 FROM tasks
      WHERE workspace_id = $1 AND number = $3`,
    [admin.workspaceId, neha.membershipId, Number(watched.slice(2))],
  );
  await openAs(page, neha, "/tasks");
  await switcher(page).getByRole("link", { name: "Kanban" }).click();
  await expect(page).toHaveURL(/\/tasks\?view=kanban$/);
  await expect(board(page).locator(".colhead h2")).toHaveText(ORDER);
  // Own and watched tasks only.
  await expect(anyCard(page, key.menu)).toHaveCount(0);
  const card = cardIn(page, "Under review", watched);
  await expect(card).toContainText("Watching");
  await expect(card).not.toHaveAttribute("draggable", "true");
  const menu = await openMenu(page, watched);
  for (const name of ORDER.filter((one) => one !== "Under review")) {
    await expect(menu.getByRole("menuitem", { name, exact: true })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  }
  await expect(menu).toContainText(
    "You can move only tasks you own. You are watching this one.",
  );
  await shot(page, "S55", "member-watched-menu");
  // Choosing a greyed status does nothing.
  await menu.getByRole("menuitem", { name: "Parked", exact: true }).click({ force: true });
  expect(await stored(admin, watched)).toMatchObject({ status: "Under review", version: 0 });
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  // Her own card moves.
  await moveByMenu(page, key.poster, "In progress");
  await expect(cardIn(page, "In progress", key.poster)).toBeVisible();
  expect(await stored(admin, key.poster)).toMatchObject({ status: "In progress" });
  // No dashboard for a Member, so no board there either.
  await page.goto("/dashboard?view=kanban");
  await expect(board(page)).toHaveCount(0);
});

test("a column over 50 cards shows 50 and appends the rest on Show more, with its loading and failed states", async ({
  page,
}) => {
  const all = await studio();
  const { admin, acme } = all;
  const statuses = await statusIds(admin);
  const [{ first }] = await query<{ first: number }>(
    `UPDATE workspaces SET last_task_number = last_task_number + 55
      WHERE id = $1 RETURNING last_task_number - 54 AS first`,
    [admin.workspaceId],
  );
  await query(
    `INSERT INTO tasks (id, workspace_id, number, title, description, client_id,
       owner_id, assigned_by_id, status_id, priority, due_date, visibility, updated_at)
     SELECT gen_random_uuid()::text, $1, $2 + g - 1, 'Batch task ' || g, '', $3,
       $4, $4, $5, 'MEDIUM'::"Priority", $6::date + g, 'INTERNAL'::"Visibility", now()
       FROM generate_series(1, 55) AS g`,
    [admin.workspaceId, first, acme, admin.membershipId, statuses.get("In progress"), iso(1)],
  );
  await addTasks(admin, [{ title: "Lone task", owner: admin, clientId: acme }]);
  await openAs(page, admin, "/dashboard?view=kanban");
  const progress = column(page, "In progress");
  await expect(count(page, "In progress")).toHaveText("55");
  await expect(progress.locator("li.kcard")).toHaveCount(50);
  await expect(progress.locator(".colmore p")).toHaveText("Showing 50 of 55");
  const more = progress.getByRole("button", { name: "Show 5 more" });
  await expect(column(page, "Not started").locator(".colmore")).toHaveCount(0);

  // Loading: the button waits, the cards stay.
  const release = await holdServerCalls(page);
  await more.click();
  await expect(
    progress.getByRole("button", { name: "Loading 5 more", exact: true }),
  ).toBeDisabled();
  await expect(progress.locator("li.kcard")).toHaveCount(50);
  await progress.locator(".colmore").scrollIntoViewIfNeeded();
  await settled(page);
  await shot(page, "S55", "show-more-loading");
  await boardShot(page, progress.locator(".colmore"), "show-more-loading");
  release();
  await expect(progress.locator("li.kcard")).toHaveCount(55);
  await expect(progress.locator(".colmore")).toHaveCount(0);
  await expect(column(page, "Not started").locator("li.kcard")).toHaveCount(1);

  // Failed: a message in that column only, and Try again.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.reload();
  const again = column(page, "In progress");
  await expect(again.locator("li.kcard")).toHaveCount(50);
  const unbreak = await breakServerCalls(page);
  await again.getByRole("button", { name: "Show 5 more" }).click();
  await expect(again.getByRole("alert")).toHaveText(
    "We could not load more cards. The cards above are unchanged.",
  );
  await expect(again.locator("li.kcard")).toHaveCount(50);
  await expect(column(page, "Not started").getByRole("alert")).toHaveCount(0);
  await again.locator(".colmore").scrollIntoViewIfNeeded();
  await settled(page);
  await shot(page, "S55", "show-more-failed");
  await unbreak();
  await again.getByRole("button", { name: "Try again" }).click();
  await expect(again.locator("li.kcard")).toHaveCount(55);
});

test("a move waits on its card while it saves", async ({ page }) => {
  const { admin, key } = await agency();
  await openAs(page, admin, "/dashboard?view=kanban");
  const release = await holdServerCalls(page);
  await moveByMenu(page, key.calendar, "In progress");
  const card = cardIn(page, "Not started", key.calendar);
  await expect(card.getByRole("status")).toHaveText("Moving to In progress");
  await expect(card.getByRole("button", { name: `Actions for ${key.calendar}` })).toBeDisabled();
  // Counts change only once the server says so.
  await expect(count(page, "Not started")).toHaveText("2");
  await shot(page, "S55", "saving");
  release();
  await expect(cardIn(page, "In progress", key.calendar)).toBeVisible();
  await expect(count(page, "Not started")).toHaveText("1");
});

test("the view switcher keeps filters, a malformed view shows the list with a notice, and an empty board says so", async ({
  page,
}) => {
  const { admin, acme, tidal, key } = await agency();
  await openAs(page, admin, "/tasks?view=gantt");
  await expect(page.locator("main table.tasks")).toBeVisible();
  await expect(board(page)).toHaveCount(0);
  await expect(page.locator("main .tf-notice")).toContainText(
    "Part of this link was not a valid filter and was ignored.",
  );
  await expect(page.locator("main .tf-notice")).toContainText("The view was removed.");
  await expect(switcher(page).getByRole("link", { name: "List" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  // Calendar came with S56: offered, with the same filters.
  await expect(switcher(page).getByRole("link", { name: "Calendar" })).toHaveAttribute(
    "href",
    "/tasks?view=calendar",
  );
  await shot(page, "S55", "malformed-view");

  // Group, page and order are the list's: the board drops them, filters stay.
  await page.goto(`/dashboard?client=${acme}&group=client&order=latest&view=kanban&page=3`);
  await expect(board(page)).toBeVisible();
  await expect(page.locator("main button.tg-btn")).toHaveCount(0);
  await expect(switcher(page).getByRole("link", { name: "List" })).toHaveAttribute(
    "href",
    `/dashboard?client=${acme}`,
  );
  await switcher(page).getByRole("link", { name: "List" }).click();
  await expect(page).toHaveURL(new RegExp(`/dashboard\\?client=${acme}$`));
  await expect(page.locator("main table.tasks")).toContainText("Hoarding artwork");

  // Nothing matches: the empty message, not seven empty columns.
  await page.goto(`/dashboard?client=${tidal}&view=kanban`);
  await expect(board(page)).toHaveCount(0);
  await expect(page.locator("#content")).toContainText("No tasks match these filters");
  await page.locator("#content").getByRole("link", { name: "Clear all filters" }).click();
  await expect(page).toHaveURL(/\/dashboard\?view=kanban$/);
  await expect(anyCard(page, key.calendar)).toBeVisible();
  await page.goto(`/dashboard?client=${tidal}&view=kanban`);
  await expect(page.locator("#content")).toContainText("No tasks match these filters");
  await expect(page.locator("main .tf-bar")).toBeVisible();
  await shot(page, "S55", "empty-board");
});
