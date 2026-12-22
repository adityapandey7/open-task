// S38: the client portal's Home (counts, "Needs your approval", "Recently
// shared"). Mockup states are named in the comments; every check runs at both
// viewports. Times are relative to now, so the month under test is the current
// one in the workspace's time zone.
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addApproval,
  addClientUser,
  addMember,
  addProject,
  addTaskLog,
  addTasks,
  addVersion,
  alert,
  holdNavigation,
  openAs,
  prefetched,
  shot,
  status,
  studio,
} from "./client-work-db";
import { button, heading, isNarrow } from "./helpers";
import { dueShort } from "../src/lib/portal";
import { localWeekdayDay } from "../src/lib/dates";
import { monthStart, monthStartLabel } from "../src/lib/portal-home";
import { addDays, localToday } from "../src/lib/work-day";

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
/** A calendar day relative to the workspace's today, as "2026-12-15". */
const iso = (days: number) =>
  addDays(localToday(new Date()), days).toISOString().slice(0, 10);

async function agency() {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  const anita = await addClientUser(all.admin, "Anita Rao", all.acme);
  const gita = await addClientUser(all.admin, "Gita Rao", all.greenleaf);
  return { ...all, neha, anita, gita };
}
type Agency = Awaited<ReturnType<typeof agency>>;

interface Spec {
  title: string;
  status?: string;
  projectId?: string;
  due?: string;
  /** When it was made Shared, days ago. */
  shared: number;
  /** For a Completed task, when it was completed, days ago. */
  done?: number;
  /** Waits for the client: a request on a shared version, sent this long ago. */
  sent?: { days: number; version?: number };
}

/** A Shared task of Acme with its log entries and (if asked) its request. */
async function share(a: Agency, spec: Spec, clientId = a.acme): Promise<string> {
  const [key] = await addTasks(a.admin, [
    {
      title: spec.title,
      owner: a.neha,
      clientId,
      projectId: spec.projectId,
      status: spec.status ?? "In progress",
      due: spec.due,
      visibility: "SHARED",
    },
  ]);
  await addTaskLog(a.admin, key, "visibility", "SHARED", ago(spec.shared));
  if (spec.done !== undefined) {
    await addTaskLog(a.admin, key, "status", "Completed", ago(spec.done));
  }
  if (spec.sent) {
    const version = spec.sent.version ?? 1;
    const id = await addVersion(a.admin, key, {
      version,
      of: "https://example.com/proof",
      by: a.admin,
      added: ago(spec.sent.days + 1),
      shared: ago(spec.sent.days),
    });
    await addApproval(a.admin, key, id, {
      status: "PENDING",
      requestedBy: a.admin,
      requested: ago(spec.sent.days),
    });
  }
  return key;
}

// By its id: while the page streams in, the loading page's own main is there too.
const main = (page: Page) => page.locator("main#content");
const summary = (page: Page) =>
  page.getByRole("list", { name: "Summary of shared work" });
const card = (page: Page, label: string) =>
  summary(page)
    .locator("li")
    .filter({ has: page.locator(".hlbl", { hasText: new RegExp(`^${label}$`) }) });
const region = (page: Page, name: string) =>
  page.getByRole("region", { name, exact: true });
const rowsOf = (page: Page, name: string) => region(page, name).locator("ul.hrows > li");
const nothingShared = (page: Page) => region(page, "Nothing shared yet");

/** The mockup's default state: work in progress and approvals waiting. */
async function defaultSet(a: Agency) {
  const web = await addProject(a.admin, a.acme, "Website redesign");
  const reminders = await addProject(a.admin, a.acme, "Patient reminder emails");
  const keys = {
    homepage: await share(a, {
      title: "Homepage design, round 2",
      status: "Waiting for client",
      projectId: web,
      due: iso(2),
      shared: 14,
      sent: { days: 1, version: 3 },
    }),
    newsletter: await share(a, {
      title: "Patient newsletter layout",
      status: "Waiting for client",
      projectId: reminders,
      due: iso(6),
      shared: 2,
      sent: { days: 2 },
    }),
    hours: await share(a, { title: "Update opening hours on Google profile", shared: 1 }),
    recall: await share(a, {
      title: "Recall campaign schedule",
      status: "Not started",
      projectId: reminders,
      shared: 5,
    }),
    template: await share(a, {
      title: "Appointment reminder template",
      projectId: reminders,
      shared: 6,
    }),
    photos: await share(a, {
      title: "Photography shot list",
      status: "Waiting for client",
      projectId: web,
      shared: 10,
    }),
    review: await share(a, {
      title: "Sitemap review",
      status: "Under review",
      projectId: web,
      shared: 11,
    }),
    extra: await share(a, { title: "Footer links", projectId: web, shared: 12 }),
    // Completed this month, shared long before: they stay off the recent list.
    done1: await share(a, { title: "Logo files handover", status: "Completed", shared: 20, done: 0 }),
    done2: await share(a, { title: "Brand colour palette", status: "Completed", shared: 21, done: 0.01 }),
    done3: await share(a, { title: "Kick-off notes", status: "Completed", shared: 22, done: 0.02 }),
  };
  return keys;
}

// Acceptance criterion 1, and state 1.
test("Home shows what is in progress, what awaits approval and what was completed this month", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const a = await agency();
  const keys = await defaultSet(a);
  await openAs(page, a.anita, "/portal");

  await expect(page).toHaveTitle("Home - Open Task");
  await expect(heading(page, "Home")).toBeVisible();
  await expect(main(page).locator("p.lead")).toHaveText(
    "Where your work with Brightlane Studio stands.",
  );
  if (!isNarrow(page)) {
    await expect(
      page
        .getByRole("navigation", { name: "Portal", exact: true })
        .getByRole("link", { name: "Home" }),
    ).toHaveAttribute("aria-current", "page");
  }

  // The three cards: number, label, plain explanation and where each leads.
  await expect(card(page, "In progress")).toHaveText(
    "6In progressOpen work in progress",
  );
  await expect(card(page, "Awaiting your approval")).toHaveText(
    "2Awaiting your approvalWaiting for your decision",
  );
  await expect(card(page, "Completed this month")).toHaveText(
    `3Completed this monthSince ${monthStartLabel(new Date())}`,
  );
  await expect(card(page, "In progress").getByRole("link")).toHaveAttribute(
    "href",
    "/portal/projects",
  );
  await expect(card(page, "Awaiting your approval").getByRole("link")).toHaveAttribute(
    "href",
    "/portal/approvals",
  );
  await expect(card(page, "Completed this month").getByRole("link")).toHaveAttribute(
    "href",
    "/portal/projects",
  );
  // Tinted, and still readable without colour: the label says it.
  await expect(card(page, "Awaiting your approval")).toHaveClass("attn");
  await expect(card(page, "In progress")).not.toHaveClass("attn");

  // Needs your approval: newest sent first, each linking to the task.
  const needs = rowsOf(page, "Needs your approval");
  await expect(needs).toHaveCount(2);
  await expect(needs.nth(0)).toContainText(`${keys.homepage} Homepage design, round 2`);
  await expect(needs.nth(0)).toContainText(
    `Version 3 sent ${localWeekdayDay(new Date(Date.now() - DAY))}`,
  );
  await expect(needs.nth(0)).toContainText(`Due ${dueShort(iso(2))}`);
  await expect(needs.nth(1)).toContainText(`${keys.newsletter} Patient newsletter layout`);
  await expect(needs.nth(1)).toContainText(
    `Version 1 sent ${localWeekdayDay(new Date(Date.now() - 2 * DAY))}`,
  );
  await expect(needs.nth(0).getByRole("link")).toHaveAttribute(
    "href",
    `/portal/tasks/${keys.homepage}`,
  );
  await expect(
    region(page, "Needs your approval").getByRole("link", { name: "See all approvals" }),
  ).toHaveAttribute("href", "/portal/approvals");

  // Recently shared: five, most recently shared first, in the client's words.
  const recent = rowsOf(page, "Recently shared");
  await expect(recent).toHaveCount(5);
  await expect(recent.locator(".hrt")).toHaveText([
    `${keys.hours} Update opening hours on Google profile`,
    `${keys.newsletter} Patient newsletter layout`,
    `${keys.recall} Recall campaign schedule`,
    `${keys.template} Appointment reminder template`,
    `${keys.photos} Photography shot list`,
  ]);
  await expect(recent.nth(0)).toContainText("General");
  await expect(recent.nth(0)).toContainText(
    `Shared ${localWeekdayDay(new Date(Date.now() - DAY))}`,
  );
  await expect(recent.nth(0).locator(".pill")).toHaveText("In progress");
  await expect(recent.nth(0).locator(".pill")).toHaveClass(/active/);
  await expect(recent.nth(1)).toContainText("Patient reminder emails");
  await expect(recent.nth(1).locator(".pill")).toHaveText("Awaiting your approval");
  await expect(recent.nth(1).locator(".pill")).toHaveClass(/waiting/);
  await expect(recent.nth(2).locator(".pill")).toHaveText("Not started");
  await expect(recent.nth(4).locator(".pill")).toHaveText("Waiting for client");
  await expect(
    region(page, "Recently shared").getByRole("link", { name: "See all projects" }),
  ).toHaveAttribute("href", "/portal/projects");

  // No staff-only detail: no owner, priority, email or internal notes.
  await expect(main(page)).not.toContainText("Neha");
  await expect(main(page)).not.toContainText("@");
  await expect(main(page)).not.toContainText("URGENT");
  await expect(status(page)).toHaveCount(0);
  await shot(page, "S38", "home");
  expect(errors).toEqual([]);

  // The cards and rows lead where they say.
  await card(page, "Awaiting your approval").getByRole("link").click();
  await expect(page).toHaveURL(/\/portal\/approvals$/);
  await page.goBack();
  await expect(heading(page, "Home")).toBeVisible();
  await rowsOf(page, "Recently shared").nth(2).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/portal/tasks/${keys.recall}$`));
  await expect(heading(page, "Recall campaign schedule")).toBeVisible();
  await page.goBack();
  await card(page, "In progress").getByRole("link").click();
  await expect(page).toHaveURL(/\/portal\/projects$/);
});

// Acceptance criterion 2: Internal and other-company tasks are excluded.
test("Home leaves out Internal tasks, other companies' work and other workspaces", async ({
  page,
}) => {
  const a = await agency();
  const web = await addProject(a.admin, a.acme, "Website redesign");
  await share(a, { title: "Their shared task", projectId: web, shared: 1 });
  await share(a, { title: "Their done task", status: "Completed", shared: 5, done: 0 });
  await share(a, {
    title: "Their request",
    status: "Waiting for client",
    shared: 3,
    sent: { days: 1 },
  });
  // Internal tasks of their own company, in every state that is counted.
  const internal = await addTasks(a.admin, [
    { title: "Internal budget notes", owner: a.neha, clientId: a.acme, status: "In progress" },
    { title: "Internal finished job", owner: a.neha, clientId: a.acme, status: "Completed" },
    { title: "Internal waiting job", owner: a.neha, clientId: a.acme, status: "Waiting for client" },
  ]);
  await addTaskLog(a.admin, internal[1], "status", "Completed", ago(0));
  // Another company's shared work, in the same workspace.
  await share(a, { title: "GreenLeaf shoot plan", shared: 1 }, a.greenleaf);
  await share(a, { title: "GreenLeaf finished", status: "Completed", shared: 4, done: 0 }, a.greenleaf);
  await share(
    a,
    { title: "GreenLeaf request", status: "Waiting for client", shared: 2, sent: { days: 1 } },
    a.greenleaf,
  );
  // Another workspace's company with the same name and a lot of work.
  const other = await agency();
  await share(other, { title: "Other workspace task", shared: 1 });
  await share(other, { title: "Other workspace done", status: "Completed", shared: 3, done: 0 });
  await share(other, {
    title: "Other workspace request",
    status: "Waiting for client",
    shared: 2,
    sent: { days: 1 },
  });

  await openAs(page, a.anita, "/portal");
  await expect(card(page, "In progress")).toContainText("1In progress");
  await expect(card(page, "Awaiting your approval")).toContainText("1Awaiting your approval");
  await expect(card(page, "Completed this month")).toContainText("1Completed this month");
  await expect(rowsOf(page, "Recently shared")).toHaveCount(3);
  await expect(rowsOf(page, "Needs your approval")).toHaveCount(1);
  for (const hidden of [
    "Internal budget notes",
    "Internal finished job",
    "Internal waiting job",
    "GreenLeaf",
    "Other workspace",
  ]) {
    await expect(main(page)).not.toContainText(hidden);
  }
  await shot(page, "S38", "home-isolation");

  // The other company sees only its own three.
  await openAs(page, a.gita, "/portal");
  await expect(card(page, "In progress")).toContainText("1In progress");
  await expect(card(page, "Awaiting your approval")).toContainText("1Awaiting your approval");
  await expect(card(page, "Completed this month")).toContainText("1Completed this month");
  await expect(main(page)).toContainText("GreenLeaf shoot plan");
  await expect(main(page)).not.toContainText("Their shared task");
});

// "Completed this month" is dated by completion time in the workspace's zone.
test("Home counts a completion by the month in Asia/Kolkata", async ({ page }) => {
  const a = await agency();
  const start = monthStart(new Date()).getTime();
  const when = (offset: number) => new Date(start + offset).toISOString();
  const completed = async (title: string, at: string) => {
    const key = await share(a, { title, status: "Completed", shared: 40 });
    await addTaskLog(a.admin, key, "status", "Completed", at);
  };
  // Midnight on the 1st in India is the boundary: a second either side.
  await completed("Just before the month", when(-1000));
  await completed("Just after the month began", when(1000));
  await completed("Long before", when(-40 * DAY));
  await openAs(page, a.anita, "/portal");
  await expect(card(page, "Completed this month")).toContainText("1Completed this month");
  await expect(card(page, "In progress")).toContainText("0In progress");
  // Recently shared still lists every one of them, with the Completed pill.
  await expect(rowsOf(page, "Recently shared")).toHaveCount(3);
  await expect(rowsOf(page, "Recently shared").locator(".pill")).toHaveText([
    "Completed",
    "Completed",
    "Completed",
  ]);
});

// State 4.
test("Home with shared work and nothing awaiting approval says so", async ({ page }) => {
  const a = await agency();
  await share(a, { title: "Hours update", shared: 1 });
  await share(a, { title: "Recall schedule", status: "Not started", shared: 2 });
  await share(a, { title: "Poster", status: "Completed", shared: 8, done: 0 });
  await openAs(page, a.anita, "/portal");
  await expect(card(page, "In progress")).toContainText("2In progress");
  await expect(card(page, "Awaiting your approval")).toContainText("0Awaiting your approval");
  await expect(card(page, "Awaiting your approval")).not.toHaveClass("attn");
  await expect(region(page, "Needs your approval")).toContainText(
    "Nothing is waiting for your approval.",
  );
  await expect(rowsOf(page, "Needs your approval")).toHaveCount(0);
  await expect(
    region(page, "Needs your approval").getByRole("link", { name: "See all approvals" }),
  ).toHaveAttribute("href", "/portal/approvals");
  await expect(rowsOf(page, "Recently shared")).toHaveCount(3);
  await shot(page, "S38", "home-none-waiting");
});

// State 5.
test("Home with only completed work shows zero in progress and the finished tasks", async ({
  page,
}) => {
  const a = await agency();
  const keys = [
    await share(a, { title: "Logo files handover", status: "Completed", shared: 10, done: 0 }),
    await share(a, { title: "Sitemap and navigation", status: "Completed", shared: 17, done: 0.1 }),
    await share(a, { title: "Brand colour palette", status: "Completed", shared: 20, done: 0.2 }),
    await share(a, { title: "Kick-off notes", status: "Completed", shared: 22, done: 0.3 }),
    // Completed before this month: not counted, but still listed.
    await share(a, {
      title: "Old handover",
      status: "Completed",
      shared: 50,
      done: (Date.now() - monthStart(new Date()).getTime()) / DAY + 3,
    }),
  ];
  await openAs(page, a.anita, "/portal");
  await expect(card(page, "In progress")).toContainText("0In progress");
  await expect(card(page, "Awaiting your approval")).toContainText("0Awaiting your approval");
  await expect(card(page, "Completed this month")).toContainText("4Completed this month");
  await expect(rowsOf(page, "Recently shared")).toHaveCount(5);
  await expect(rowsOf(page, "Recently shared").locator(".pill.done")).toHaveCount(5);
  await expect(rowsOf(page, "Recently shared").last()).toContainText(`${keys[4]} Old handover`);
  await shot(page, "S38", "home-completed");
});

// States 2 and 3.
test("Home before anything is shared shows the welcome note once and no counts", async ({
  page,
}) => {
  const a = await agency();
  // Only Internal work, so nothing counts as shared.
  await addTasks(a.admin, [
    { title: "Internal budget notes", owner: a.neha, clientId: a.acme },
  ]);
  await openAs(page, a.anita, "/portal?welcome=1");
  await expect(
    status(page).filter({ hasText: "Welcome to" }),
  ).toHaveText("Welcome to Brightlane Studio. You joined as a client of Acme Retail.");
  await expect(heading(page, "Home")).toBeVisible();
  await expect(nothingShared(page)).toContainText(
    "When the team shares a task or asks for your approval, you will find it under Projects and Approvals.",
  );
  await expect(summary(page)).toHaveCount(0);
  await expect(main(page)).not.toContainText("Needs your approval");
  await expect(main(page)).not.toContainText("Internal budget notes");
  await shot(page, "S38", "home-welcome");

  // State 3: a later visit has no banner.
  await openAs(page, a.anita, "/portal");
  await expect(heading(page, "Home")).toBeVisible();
  await expect(status(page)).toHaveCount(0);
  await expect(nothingShared(page)).toBeVisible();
  await expect(summary(page)).toHaveCount(0);
  await shot(page, "S38", "home-empty");

  // Everything unshared again goes back to this state.
  await share(a, { title: "Poster", shared: 1 });
  await page.reload();
  await expect(summary(page)).toBeVisible();
  await query(
    "UPDATE tasks SET visibility = 'INTERNAL' WHERE workspace_id = $1 AND client_id = $2",
    [a.admin.workspaceId, a.acme],
  );
  await page.reload();
  await expect(nothingShared(page)).toBeVisible();
  await expect(summary(page)).toHaveCount(0);
});

// State 6: counts above 99 read 99+, the lists keep to five.
test("Home caps counts at 99+ and lists five of each", async ({ page }) => {
  test.setTimeout(120_000);
  const a = await agency();
  const bulk = (
    count: number,
    prefix: string,
    category: "In progress" | "Completed",
  ) =>
    query(
      `INSERT INTO tasks (id, workspace_id, number, title, description, client_id,
         owner_id, assigned_by_id, status_id, priority, visibility, updated_at)
       SELECT gen_random_uuid(), $1, n, $2::text || n::text, '', $3, $4, $4,
         (SELECT id FROM task_statuses WHERE workspace_id = $1 AND name = $5),
         'MEDIUM', 'SHARED', now()
       FROM generate_series(
         (SELECT last_task_number FROM workspaces WHERE id = $1) + 1,
         (SELECT last_task_number FROM workspaces WHERE id = $1) + $6) AS n`,
      [a.admin.workspaceId, prefix, a.acme, a.neha.membershipId, category, count],
    ).then(() =>
      query(
        "UPDATE workspaces SET last_task_number = last_task_number + $2 WHERE id = $1",
        [a.admin.workspaceId, count],
      ),
    );
  // The statuses exist once a task has been seeded.
  await share(a, {
    title: "Waiting room poster, A2 print",
    status: "Waiting for client",
    due: iso(-2),
    shared: 30,
    sent: { days: 3, version: 2 },
  });
  await share(a, {
    title: "Review request card",
    status: "Waiting for client",
    shared: 31,
    sent: { days: 6, version: 4 },
  });
  for (let n = 0; n < 21; n++) {
    await share(a, {
      title: `Request ${n}`,
      status: "Waiting for client",
      shared: 32,
      sent: { days: 1 + n / 100 },
    });
  }
  await bulk(100, "Open ", "In progress");
  await bulk(100, "Finished ", "Completed");
  await openAs(page, a.anita, "/portal");

  await expect(card(page, "In progress")).toContainText("99+");
  await expect(card(page, "In progress").locator(".hnum .sr")).toHaveText(
    "(more than 99)",
  );
  await expect(card(page, "Completed this month")).toContainText("99+");
  await expect(card(page, "Awaiting your approval")).toContainText("23Awaiting your approval");
  await expect(rowsOf(page, "Needs your approval")).toHaveCount(5);
  await expect(rowsOf(page, "Recently shared")).toHaveCount(5);
  await expect(
    region(page, "Needs your approval").getByRole("link", { name: "See all 23 approvals" }),
  ).toHaveAttribute("href", "/portal/approvals");
  // Newest sent first.
  await expect(rowsOf(page, "Needs your approval").first()).toContainText(
    "Request 0",
  );
  await shot(page, "S38", "home-many");
});

test("Home flags an overdue request in words", async ({ page }) => {
  const a = await agency();
  await share(a, {
    title: "Waiting room poster, A2 print",
    status: "Waiting for client",
    due: iso(-3),
    shared: 5,
    sent: { days: 2, version: 2 },
  });
  await share(a, {
    title: "Review request card",
    status: "Waiting for client",
    shared: 6,
    sent: { days: 3, version: 4 },
  });
  await openAs(page, a.anita, "/portal");
  const [poster, card2] = [
    rowsOf(page, "Needs your approval").nth(0),
    rowsOf(page, "Needs your approval").nth(1),
  ];
  await expect(poster.locator(".flag")).toHaveText(`Due ${dueShort(iso(-3))}, overdue`);
  await expect(card2).toContainText("No due date");
  await expect(card2.locator(".flag")).toHaveCount(0);
  await expect(card(page, "Awaiting your approval")).toContainText("2Awaiting your approval");
});

// State 7.
test("Home wraps very long names without scrolling sideways", async ({ page }) => {
  const a = await agency();
  const project = await addProject(
    a.admin,
    a.acme,
    "Harbor_and_Pine_Dental_Website_Redesign_Phase_Two_Spring_Campaign_Assets",
  );
  await share(a, {
    title:
      "Homepage_hero_banner_final_FINAL_v3_approved_by_everyone_really_long_filename_without_spaces",
    status: "Waiting for client",
    projectId: project,
    due: iso(2),
    shared: 1,
    sent: { days: 1, version: 3 },
  });
  await share(a, {
    title:
      "A very long task title that keeps going to check how wrapping behaves in a narrow card on a phone screen",
    shared: 2,
    projectId: project,
  });
  await openAs(page, a.anita, "/portal");
  await expect(rowsOf(page, "Recently shared")).toHaveCount(2);
  await expect(main(page)).toContainText(
    "Homepage_hero_banner_final_FINAL_v3_approved_by_everyone_really_long_filename_without_spaces",
  );
  await shot(page, "S38", "home-long");
});

// States 8 and 9.
test("Home shows a loading skeleton, then a calm error with Try again", async ({ page }) => {
  const a = await agency();
  const [key] = [
    await share(a, {
      title: "Banner set",
      status: "Waiting for client",
      due: iso(3),
      shared: 1,
      sent: { days: 1 },
    }),
  ];
  // State 8: the skeleton while Home loads (reached from Projects).
  const ready = prefetched(page, "/portal");
  await openAs(page, a.anita, "/portal/projects");
  const release = await holdNavigation(page, "/portal");
  if (isNarrow(page)) await button(page, "Open menu").click();
  await ready;
  if (isNarrow(page)) {
    await page
      .getByRole("dialog", { name: "Portal menu" })
      .getByRole("link", { name: "Home" })
      .click();
  } else {
    await page
      .getByRole("navigation", { name: "Portal", exact: true })
      .getByRole("link", { name: "Home" })
      .click();
  }
  await expect(status(page)).toHaveText("Loading your summary...");
  await expect(heading(page, "Home")).toBeVisible();
  await expect(summary(page)).toHaveCount(0);
  await expect(main(page)).toContainText("Where your work with Brightlane Studio stands.");
  await shot(page, "S38", "home-loading");
  release();
  await expect(card(page, "Awaiting your approval")).toContainText("1Awaiting your approval");
  await page.unrouteAll({ behavior: "wait" });

  // State 9: a date the app cannot read breaks the summary; the shell stays.
  await query(
    "UPDATE tasks SET due_date = 'infinity' WHERE workspace_id = $1 AND number = $2",
    [a.admin.workspaceId, Number(key.slice(2))],
  );
  await page.reload();
  await expect(alert(page)).toHaveText(
    "We could not load your summary. Check your connection and try again.Try again",
  );
  await expect(heading(page, "Home")).toBeVisible();
  await expect(page.getByRole("banner")).toContainText("Brightlane Studio");
  await expect(main(page)).not.toContainText("Error:");
  await shot(page, "S38", "home-error");
  await query(
    "UPDATE tasks SET due_date = NULL WHERE workspace_id = $1 AND number = $2",
    [a.admin.workspaceId, Number(key.slice(2))],
  );
  await button(page, "Try again").click();
  await expect(card(page, "Awaiting your approval")).toContainText("1Awaiting your approval");
  await expect(alert(page)).toHaveCount(0);
});

// State 10.
test("Home's menu on a phone is the portal menu with Home current", async ({ page }) => {
  const a = await agency();
  await defaultSet(a);
  await openAs(page, a.anita, "/portal");
  if (!isNarrow(page)) {
    // Desktop has the tab bar and no menu button.
    await expect(button(page, "Open menu")).toBeHidden();
    await expect(
      page.getByRole("navigation", { name: "Portal", exact: true }),
    ).toBeVisible();
    return;
  }
  await button(page, "Open menu").click();
  const menu = page.getByRole("dialog", { name: "Portal menu" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("link", { name: "Home" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await shot(page, "S38", "home-menu");
  await menu.getByRole("link", { name: "Approvals" }).click();
  await expect(page).toHaveURL(/\/portal\/approvals$/);
});

// A staff user never sees the portal Home, and a client sees no staff data.
test("Home is for client users only", async ({ page }) => {
  const a = await agency();
  await share(a, { title: "Shared poster", shared: 1 });
  await openAs(page, a.neha, "/portal");
  await expect(page).toHaveURL(/\/home$/);
  await expect(summary(page)).toHaveCount(0);
});
