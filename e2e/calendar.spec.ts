// S56: the Calendar view of /dashboard and /tasks. One test per acceptance
// criterion (tasks with due dates appear on those dates by month; the calendar
// respects the filters and the viewer's scope) plus the mockup's states: the
// "+N more" popover and its failure, the phone's day list, month changes and
// their loading state, an empty month, a malformed month, long names and
// keyboard navigation. Dates are seeded relative to the workspace's today.
import { expect, test, type Page } from "@playwright/test";
import {
  addMonths,
  currentMonth,
  dayHeading,
  dayHeadingYear,
  longDay,
  monthGrid,
  monthLabel,
} from "../src/lib/calendar.ts";
import { localToday } from "../src/lib/work-day.ts";
import {
  addMember,
  addTasks,
  holdNavigation,
  openAs,
  shot,
  studio,
} from "./client-work-db";
import { breakServerCalls, isNarrow } from "./helpers";

const now = new Date();
const todayIso = localToday(now).toISOString().slice(0, 10);
const month = currentMonth(now);
const prev = addMonths(month, -1);
const next = addMonths(month, 1);
const todayDate = Number(todayIso.slice(8, 10));
/** A day of the current month that is not today. */
const other = (wanted: number) =>
  `${month}-${String(todayDate === wanted ? wanted + 1 : wanted).padStart(2, "0")}`;
const day3 = other(3);
const day20 = other(20);

const switcher = (page: Page) =>
  page.locator("main").getByRole("navigation", { name: "View", exact: true });
const grid = (page: Page) => page.locator("main [data-testid=calendar-grid]");
const cell = (page: Page, iso: string) => grid(page).locator(`[data-day="${iso}"]`);
const chip = (page: Page, key: string) => grid(page).locator(`a.dchip[data-key="${key}"]`);
const phone = (page: Page) => page.locator("main .mcal");
const phoneDay = (page: Page, iso: string) => phone(page).locator(`button[data-day="${iso}"]`);
const agenda = (page: Page) => page.locator("main .mcal .agenda");
const card = (page: Page, key: string) => agenda(page).locator(`a.acard[data-key="${key}"]`);
const heading = (page: Page) => page.locator("main .calhead .calmonth");
const summary = (page: Page) => page.locator("main .calbody > .calsum");
const note = (page: Page) => page.locator("main .calbody > .calnote");
const popover = (page: Page) => grid(page).getByRole("dialog");

/** Whether a task is shown on the month, on a phone or a desktop. */
async function expectShown(page: Page, key: string, iso: string) {
  if (isNarrow(page)) {
    await phoneDay(page, iso).click();
    await expect(card(page, key)).toBeVisible();
  } else {
    await expect(cell(page, iso).locator(`a.dchip[data-key="${key}"]`)).toBeVisible();
  }
}

async function agency() {
  const all = await studio();
  const { admin, arjun, acme, greenleaf, northstar } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const today = await addTasks(admin, [
    { title: "Schedule week 50 social posts", owner: arjun, clientId: greenleaf, status: "In progress", due: todayIso },
    { title: "Caption review for launch carousel", owner: neha, clientId: acme, status: "In progress", due: todayIso },
    { title: "Pack-shot colour correction", owner: arjun, clientId: greenleaf, status: "Waiting for client", due: todayIso },
    { title: "Client call notes to the team", owner: neha, clientId: acme, status: "Not started", due: todayIso },
    { title: "Approve festive menu card", owner: neha, clientId: acme, status: "Under review", due: todayIso },
    { title: "Export Diwali recap reel", owner: arjun, clientId: greenleaf, status: "Completed", due: todayIso },
    { title: "Book photographer for health camp", owner: neha, clientId: northstar, status: "Parked", due: todayIso },
  ]);
  const [early, late, overdue, ahead] = await addTasks(admin, [
    { title: "Store launch hoarding artwork", owner: neha, clientId: acme, status: "Not started", due: day3 },
    { title: "Renew studio software licences", owner: arjun, status: "In progress", due: day20 },
    { title: "Approve menu posters for the Pune launch", owner: neha, clientId: acme, status: "In progress", due: `${prev}-15` },
    { title: "Resize hamper banners for stories", owner: arjun, clientId: northstar, status: "Not started", due: `${next}-15` },
  ]);
  await addTasks(admin, [
    { title: "Undated brief", owner: neha, clientId: acme },
    { title: "Undated idea", owner: arjun, clientId: northstar },
  ]);
  return { ...all, neha, today, key: { early, late, overdue, ahead } };
}

// Acceptance criterion 1: tasks with due dates, Calendar chosen, on those dates by month.
test("choosing Calendar shows tasks on their due dates, by month", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const { admin, today, key } = await agency();
  await openAs(page, admin, "/dashboard");
  await switcher(page).getByRole("link", { name: "Calendar" }).click();
  // The current month is the default and is left out of the address.
  await expect(page).toHaveURL(/\/dashboard\?view=calendar$/);
  await expect(switcher(page).getByRole("link", { name: "Calendar" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(heading(page)).toHaveText(monthLabel(month));
  await expect(page.locator("main .calhead .caltoday")).toBeDisabled();
  await expect(page.locator("main .calhead .tz")).toContainText("Weeks start Monday. Today is");
  await expect(summary(page)).toHaveText(`9 tasks due in ${monthLabel(month)}`);
  await expect(note(page)).toContainText(
    "2 tasks have no due date and cannot appear on the calendar.",
  );

  if (isNarrow(page)) {
    // A compact month with a dot per task, and today's tasks as cards below.
    await expect(grid(page)).toBeHidden();
    const todayButton = phoneDay(page, todayIso);
    await expect(todayButton).toHaveAttribute("aria-pressed", "true");
    await expect(todayButton).toHaveAttribute("aria-label", `${longDay(todayIso)}, 7 tasks due`);
    await expect(todayButton.locator(".dots i")).toHaveCount(3);
    await expect(todayButton.locator(".dots b")).toHaveText("+4");
    await expect(agenda(page).getByRole("heading")).toContainText(dayHeading(todayIso));
    await expect(agenda(page).getByRole("heading")).toContainText("7 tasks due");
    await expect(agenda(page).locator("a.acard")).toHaveCount(5);
    await expect(card(page, today[0])).toContainText(
      `${today[0]} · GreenLeaf Foods · Arjun Mehta · In progress`,
    );
    await shot(page, "S56", "default-month");
    await agenda(page).getByRole("button", { name: "Show 2 more" }).click();
    await expect(agenda(page).locator("a.acard")).toHaveCount(7);
    await expect(agenda(page).getByRole("link", { name: "Open these 7 in the list" })).toHaveAttribute(
      "href",
      `/dashboard?dueFrom=${todayIso}&dueTo=${todayIso}`,
    );
    await shot(page, "S56", "day-expanded");
    // Another day's tasks are read when it is chosen.
    await phoneDay(page, day3).click();
    await expect(phoneDay(page, day3)).toHaveAttribute("aria-pressed", "true");
    await expect(agenda(page).locator("a.acard")).toHaveCount(1);
    await expect(card(page, key.early)).toContainText("Store launch hoarding artwork");
  } else {
    await expect(phone(page)).toBeHidden();
    const todayCell = cell(page, todayIso);
    await expect(todayCell).toHaveAttribute("aria-current", "date");
    await expect(todayCell).toHaveAttribute("aria-label", `${longDay(todayIso)}, 7 tasks due`);
    // Three chips, by number, then "+4 more".
    await expect(todayCell.locator("a.dchip")).toHaveCount(3);
    await expect(todayCell.locator("a.dchip .tt")).toHaveText([
      "Schedule week 50 social posts",
      "Caption review for launch carousel",
      "Pack-shot colour correction",
    ]);
    await expect(chip(page, today[0])).toHaveAttribute("href", `/tasks/${today[0]}`);
    await expect(chip(page, today[0])).toHaveAttribute(
      "aria-label",
      new RegExp(`^${today[0]} Schedule week 50 social posts, GreenLeaf Foods, In progress, due `),
    );
    await expect(chip(page, today[2])).toHaveClass(/\bwait\b/);
    await expect(cell(page, day3).locator("a.dchip")).toHaveCount(1);
    await expect(cell(page, day20).locator("a.dchip")).toHaveText(/Renew studio software licences/);
    await expect(page.locator("main .legend li")).toHaveCount(6);
    await shot(page, "S56", "default-month");

    // "+4 more": the whole day in a popover, and the same filters in the List view.
    const more = todayCell.getByRole("button", { name: /^4 more tasks due/ });
    await more.click();
    await expect(more).toHaveAttribute("aria-expanded", "true");
    const pop = popover(page);
    await expect(pop).toHaveAccessibleName(dayHeadingYear(todayIso));
    await expect(pop.locator("a.dchip")).toHaveCount(7);
    await expect(pop.locator("a.dchip.done")).toHaveCount(1);
    await expect(pop.locator("a.dchip.parked")).toHaveCount(1);
    await expect(pop).toContainText("7 tasks due. Everything due this day, not capped.");
    await shot(page, "S56", "day-popover");
    await page.keyboard.press("Escape");
    await expect(pop).toBeHidden();
    await expect(more).toBeFocused();
    await more.click();
    await popover(page).getByRole("link", { name: "Open these 7 in the list" }).click();
    await expect(page).toHaveURL(new RegExp(`/dashboard\\?dueFrom=${todayIso}&dueTo=${todayIso}$`));
    await expect(page.locator("main table.tasks tbody tr")).toHaveCount(7);
    await page.goBack();
    await expect(grid(page)).toBeVisible();
  }

  // The month before: the overdue task is red.
  await page.locator("main .calhead").getByRole("button", { name: /^Previous month/ }).click();
  await expect(page).toHaveURL(new RegExp(`view=calendar&month=${prev}$`));
  await expect(heading(page)).toHaveText(monthLabel(prev));
  await expect(page.locator("main .calhead .caltoday")).toBeEnabled();
  await expect(summary(page)).toHaveText(`1 task due in ${monthLabel(prev)}`);
  if (isNarrow(page)) {
    // Not this month: the day list opens on the month's first day with tasks.
    await expect(phoneDay(page, `${prev}-15`)).toHaveAttribute("aria-pressed", "true");
    await expect(card(page, key.overdue)).toHaveClass(/\bover\b/);
    await expect(card(page, key.overdue)).toContainText("overdue");
  } else {
    await expect(chip(page, key.overdue)).toHaveClass(/\bover\b/);
  }
  // Two months on: next month, with its task on its date.
  const nextButton = page.locator("main .calhead").getByRole("button", { name: /^Next month/ });
  await nextButton.click();
  await expect(heading(page)).toHaveText(monthLabel(month));
  await expect(page).toHaveURL(/\/dashboard\?view=calendar$/);
  await nextButton.click();
  await expect(page).toHaveURL(new RegExp(`view=calendar&month=${next}$`));
  await expect(heading(page)).toHaveText(monthLabel(next));
  await expectShown(page, key.ahead, `${next}-15`);
  await shot(page, "S56", "another-month");
  // Today comes back to the current month.
  await page.locator("main .calhead .caltoday").click();
  await expect(page).toHaveURL(/\/dashboard\?view=calendar$/);
  await expect(heading(page)).toHaveText(monthLabel(month));
  expect(errors).toEqual([]);
});

// Acceptance criterion 2: filters applied, the calendar respects them (and the viewer's scope).
test("the calendar shows only what the filters and the viewer's access match", async ({ page }) => {
  const { admin, arjun, acme, tidal, today, key } = await agency();
  const inReview = today[4];
  await openAs(page, admin, `/tasks?client=${acme}&view=calendar`);
  await expect(heading(page)).toHaveText(monthLabel(month));
  // Acme's tasks this month: two today and one on day 3; one undated.
  await expect(summary(page)).toHaveText(`4 tasks due in ${monthLabel(month)}`);
  await expect(page.locator("main .tf-count")).toHaveText("6 of 13 tasks match");
  await expect(note(page)).toContainText(
    "1 task matching these filters has no due date and cannot appear on the calendar.",
  );
  if (isNarrow(page)) {
    await expect(agenda(page).locator("a.acard")).toHaveCount(3);
    await expect(card(page, today[0])).toHaveCount(0);
  } else {
    await expect(cell(page, todayIso).locator("a.dchip")).toHaveCount(3);
    await expect(cell(page, todayIso).getByRole("button", { name: /more tasks due/ })).toHaveCount(0);
    await expect(chip(page, today[0])).toHaveCount(0);
    await expect(cell(page, day20).locator("a.dchip")).toHaveCount(0);
  }
  await expectShown(page, key.early, day3);
  await shot(page, "S56", "filtered");

  // Narrowed further by the due filter: today's three only, and no undated task.
  await page.goto(`/tasks?client=${acme}&view=calendar&due=today`);
  await expect(summary(page)).toHaveText(`3 tasks due in ${monthLabel(month)}`);
  await expect(note(page)).toContainText("Every task matching these filters has a due date");
  if (!isNarrow(page)) {
    await expect(cell(page, day3).locator("a.dchip")).toHaveCount(0);
    await expect(cell(page, todayIso).locator(`a.dchip[data-key="${inReview}"]`)).toBeVisible();
  }

  // An empty month: the grid stays, with a message and Clear all.
  await page.goto(`/dashboard?client=${tidal}&view=calendar&month=${next}`);
  await expect(page.locator("main .calempty")).toContainText(
    `No tasks due in ${monthLabel(next)} match these filters`,
  );
  await expect(summary(page)).toHaveText(`0 tasks due in ${monthLabel(next)}`);
  await expect(
    isNarrow(page) ? phone(page).locator("tbody tr").first() : grid(page).getByRole("row").nth(1),
  ).toBeVisible();
  // The message is above the month, and nothing says "every task is on the
  // calendar" or counts them again (S122).
  const said = (await page.locator("main .calempty").boundingBox())!;
  const head = (await page.locator("main .calhead").boundingBox())!;
  expect(said.y + said.height).toBeLessThanOrEqual(head.y);
  await expect(note(page)).toHaveCount(0);
  await expect(page.locator("main #list-h .count")).toHaveCount(0);
  await shot(page, "S56", "empty-month");
  await shot(page, "S122", "empty-month");
  await page.locator("main .calempty").getByRole("link", { name: "Clear all" }).click();
  await expect(page).toHaveURL(new RegExp(`/dashboard\\?view=calendar&month=${next}$`));
  await expectShown(page, key.ahead, `${next}-15`);

  // A Manager sees only the assigned clients' tasks (Acme, GreenLeaf), on days and in counts.
  await openAs(page, arjun, "/tasks?view=calendar");
  await expect(summary(page)).toHaveText(`7 tasks due in ${monthLabel(month)}`);
  await expect(note(page)).toContainText("1 task has no due date");
  if (isNarrow(page)) {
    await expect(phoneDay(page, todayIso)).toHaveAttribute("aria-label", `${longDay(todayIso)}, 6 tasks due`);
    await expect(phoneDay(page, day20)).toHaveAttribute("aria-label", `${longDay(day20)}, no tasks due`);
  } else {
    await expect(cell(page, todayIso)).toHaveAttribute("aria-label", `${longDay(todayIso)}, 6 tasks due`);
    // Northstar's and the client-less task are not on any day.
    await expect(cell(page, day20).locator("a.dchip")).toHaveCount(0);
    await cell(page, todayIso).getByRole("button", { name: /^3 more tasks due/ }).click();
    await expect(popover(page).locator("a.dchip")).toHaveCount(6);
    await expect(popover(page)).not.toContainText("Book photographer for health camp");
  }
  await shot(page, "S56", "manager-scope");
});

test("a malformed month falls back to this month with a notice, and a day that cannot load says so", async ({
  page,
}) => {
  const { admin, arjun } = await agency();
  // Day 20 gets five tasks: more than its chips, and not the day already read.
  await addTasks(
    admin,
    ["Proof the winter menu photos", "Cut health camp reel", "Confirm reel music licence", "Upload December invoices"].map(
      (title) => ({ title, owner: arjun, due: day20 }),
    ),
  );
  await openAs(page, admin, "/dashboard?view=calendar&month=2026-13");
  await expect(heading(page)).toHaveText(monthLabel(month));
  await expect(page.locator("main .tf-notice")).toContainText(
    "Part of this link was not a valid filter and was ignored.",
  );
  await expect(page.locator("main .tf-notice")).toContainText("The month was removed.");
  await expect(summary(page)).toHaveText(`13 tasks due in ${monthLabel(month)}`);
  await shot(page, "S56", "malformed-month");

  // The day's list cannot be read: a message and Try again, the month unchanged.
  const unbreak = await breakServerCalls(page);
  if (isNarrow(page)) {
    await phoneDay(page, day3).click();
    await expect(agenda(page).getByRole("alert")).toHaveText("We could not load this day's tasks.");
    // The list is still a way to them (S122).
    await expect(
      agenda(page).getByRole("link", { name: "Open this one in the list" }),
    ).toHaveAttribute("href", new RegExp(`dueFrom=${day3}&dueTo=${day3}`));
    await shot(page, "S56", "day-failed");
    await shot(page, "S122", "day-failed");
    await unbreak();
    await agenda(page).getByRole("button", { name: "Try again" }).click();
    await expect(agenda(page).locator("a.acard")).toHaveCount(1);
  } else {
    await cell(page, day20).getByRole("button", { name: /^2 more tasks due/ }).click();
    await expect(popover(page).getByRole("alert")).toHaveText("We could not load this day's tasks.");
    await expect(cell(page, day20).locator(":scope > a.dchip")).toHaveCount(3);
    await shot(page, "S56", "day-failed");
    await unbreak();
    await popover(page).getByRole("button", { name: "Try again" }).click();
    await expect(popover(page).locator("a.dchip")).toHaveCount(5);
  }
});

test("a task due on a spill-over day shows in the grid of the month beside it", async ({
  page,
}) => {
  const { admin, neha, acme } = await agency();
  // The first month from here on whose grid runs into the next one.
  let shown = next;
  while (monthGrid(shown).weeks.at(-1)![6].inMonth) shown = addMonths(shown, 1);
  const first = `${addMonths(shown, 1)}-01`;
  const [spill] = await addTasks(admin, [
    { title: "Plan the new month", owner: neha, clientId: acme, status: "In progress", due: first },
  ]);
  for (const path of ["/tasks", "/dashboard"]) {
    await openAs(page, admin, `${path}?view=calendar&month=${shown}`);
    await expect(heading(page)).toHaveText(monthLabel(shown));
    await expectShown(page, spill, first);
    // The month's own line does not count it (January 15 has the agency's task).
    await expect(summary(page)).toHaveText(
      `${shown === next ? "1 task" : "0 tasks"} due in ${monthLabel(shown)}`,
    );
    if (!isNarrow(page)) {
      // Its date and month name are the same grey on both pages.
      await expect(cell(page, first)).toHaveClass(/\bout\b/);
      await expect(cell(page, first).locator(".mlabel")).toHaveCSS("color", "rgb(82, 96, 92)");
    }
    await shot(page, "S122", `spill-over-day${path.replace("/", "-")}`);
  }
});

test("changing the month shows the new month's name at once and placeholders until it arrives", async ({
  page,
}) => {
  const { admin, key } = await agency();
  await openAs(page, admin, "/dashboard?view=calendar");
  const release = await holdNavigation(page, "/dashboard");
  await page.locator("main .calhead").getByRole("button", { name: /^Next month/ }).click();
  await expect(heading(page)).toHaveText(monthLabel(next));
  await expect(page.locator("main .calview > .calsum")).toHaveText(
    `Loading tasks for ${monthLabel(next)}`,
  );
  await expect(page.locator("main .calview [data-testid=calendar-loading]")).toBeVisible();
  await expect(page.locator("main .calbody")).toHaveCount(0);
  await expect(page.locator("main .calhead .tg-spin")).toBeVisible();
  await shot(page, "S56", "loading-month");
  release();
  await expect(page.locator("main .calview [data-testid=calendar-loading]")).toHaveCount(0);
  await expect(summary(page)).toHaveText(`1 task due in ${monthLabel(next)}`);
  await expectShown(page, key.ahead, `${next}-15`);
});

test("long names are cut to one line on a chip, whole in its name and on a phone card", async ({ page }) => {
  const { admin, northstar } = await studio();
  const long =
    "Reconcile-and-resubmit-the-entire-FY2026-27-vendor-onboarding-documentation-bundle-with-signed-annexures";
  const person = await addMember(admin, "Priya Subramanian-Venkataraghavan", "MEMBER");
  const [first] = await addTasks(admin, [
    { title: long, owner: person, clientId: northstar, status: "Waiting for client", due: day3 },
    { title: "Négociation du contrat de licence musicale pour la campagne", owner: person, clientId: northstar, status: "Completed", due: day3 },
    { title: "A", owner: person, clientId: northstar, due: day20 },
  ]);
  await openAs(page, admin, "/dashboard?view=calendar");
  if (isNarrow(page)) {
    await phoneDay(page, day3).click();
    await expect(card(page, first).locator("b")).toHaveText(long);
    await expect(card(page, first)).toContainText("Priya Subramanian-Venkataraghavan");
  } else {
    const title = chip(page, first).locator(".tt");
    await expect(chip(page, first)).toHaveAttribute("title", long);
    await expect(chip(page, first)).toHaveAttribute("aria-label", new RegExp(`^${first} ${long}, Northstar Clinics`));
    // One line, cut with an ellipsis: the text is wider than its box.
    expect(await title.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    const box = (await chip(page, first).boundingBox())!;
    expect(box.height).toBeLessThan(30);
  }
  await shot(page, "S56", "long-names");
});

test("the grid is one tab stop: arrows move by day, Home and End by week, Page Down changes month, Enter opens a day", async ({
  page,
}) => {
  test.skip(isNarrow(page), "Phones choose a day by tapping it; the grid keys are for a keyboard.");
  const { admin } = await agency();
  await openAs(page, admin, "/dashboard?view=calendar");
  const todayCell = cell(page, todayIso);
  await expect(grid(page).locator('[role="gridcell"][tabindex="0"]')).toHaveCount(1);
  await expect(todayCell).toHaveAttribute("tabindex", "0");
  await todayCell.focus();
  // Inside today's cell, the chips and "+4 more" are next in the tab order.
  await page.keyboard.press("Tab");
  await expect(todayCell.locator("a.dchip").first()).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(todayCell).toBeFocused();

  // Arrows: a day sideways, a week up or down; Home and End: the week's Monday and Sunday.
  const weekday = (new Date(`${todayIso}T00:00:00Z`).getUTCDay() + 6) % 7;
  const shift = (days: number) =>
    new Date(Date.parse(`${todayIso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  await page.keyboard.press("Home");
  await expect(cell(page, shift(-weekday))).toBeFocused();
  await page.keyboard.press("End");
  await expect(cell(page, shift(6 - weekday))).toBeFocused();
  await expect(cell(page, shift(6 - weekday))).toHaveAttribute("tabindex", "0");
  // On a Sunday End lands on today's own cell, which then is the tab stop.
  if (weekday !== 6) await expect(todayCell).toHaveAttribute("tabindex", "-1");
  await page.keyboard.press("Home");
  for (let i = 0; i < weekday; i++) await page.keyboard.press("ArrowRight");
  await expect(todayCell).toBeFocused();
  await shot(page, "S56", "keyboard-focus");

  // Enter on a day with tasks opens its list; Escape gives focus back to the day.
  await page.keyboard.press("Enter");
  await expect(popover(page)).toBeVisible();
  await expect(popover(page).locator("a.dchip")).toHaveCount(7);
  await page.keyboard.press("Escape");
  await expect(popover(page)).toBeHidden();
  await expect(todayCell).toBeFocused();

  // Page Down: the next month, focus on the same date in it.
  await page.keyboard.press("PageDown");
  await expect(heading(page)).toHaveText(monthLabel(next));
  await expect(page).toHaveURL(new RegExp(`month=${next}$`));
  const sameDate = `${next}-${String(Math.min(todayDate, 28)).padStart(2, "0")}`;
  if (todayDate <= 28) await expect(cell(page, sameDate)).toBeFocused();
  await page.keyboard.press("PageUp");
  await expect(heading(page)).toHaveText(monthLabel(month));
  if (todayDate <= 28) await expect(todayCell).toBeFocused();
});
