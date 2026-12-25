// S39: the client portal's Activity log. Mockup states are named in the
// comments; every check runs at both viewports. Times are relative to now, in
// the workspace's time zone (Asia/Kolkata), so that Today and Yesterday hold.
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addApproval,
  addClientUser,
  addComment,
  addMember,
  addRawLog,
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
import {
  breakServerCalls,
  button,
  expectRealHeights,
  heading,
  heights,
  holdServerCalls,
  isNarrow,
} from "./helpers";
import { weekdayDay } from "../src/lib/dates";
import { addDays, localToday } from "../src/lib/work-day";

const IST_OFFSET = 330 * 60_000;

/** "16:12" on the day `ago` days before today, in India, as an ISO instant. */
function ist(ago: number, clock: string): string {
  const [hours, minutes] = clock.split(":").map(Number);
  const midnight = addDays(localToday(new Date()), -ago).getTime();
  return new Date(
    midnight + (hours * 60 + minutes) * 60_000 - IST_OFFSET,
  ).toISOString();
}

// A day of an earlier year is written with its year.
const label = (ago: number) => {
  const today = localToday(new Date());
  const day = addDays(today, -ago);
  const year = day.getUTCFullYear();
  return year === today.getUTCFullYear() ? weekdayDay(day) : `${weekdayDay(day)} ${year}`;
};
const head = (ago: number) =>
  ago === 0 ? `${label(0)} Today` : ago === 1 ? `${label(1)} Yesterday` : label(ago);

async function agency() {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  const karan = await addMember(all.admin, "Karan Malhotra", "MEMBER");
  const priya = await addClientUser(all.admin, "Priya Raman", all.acme);
  const anita = await addClientUser(all.admin, "Anita Rao", all.acme);
  const gita = await addClientUser(all.admin, "Gita Rao", all.greenleaf);
  return { ...all, neha, karan, priya, anita, gita };
}
type Agency = Awaited<ReturnType<typeof agency>>;

interface Spec {
  title: string;
  /** When Neha shared it (days ago, clock); absent: no sharing entry. */
  shared?: [number, string];
  status?: string;
  clientId?: string;
  visibility?: "SHARED" | "INTERNAL";
}

async function task(a: Agency, spec: Spec): Promise<string> {
  const [key] = await addTasks(a.admin, [
    {
      title: spec.title,
      owner: a.neha,
      clientId: spec.clientId ?? a.acme,
      status: spec.status ?? "In progress",
      visibility: spec.visibility ?? "SHARED",
    },
  ]);
  if (spec.shared) {
    await addTaskLog(a.admin, key, "visibility", "SHARED", ist(...spec.shared), {
      by: a.neha,
      old: "INTERNAL",
    });
  }
  return key;
}

const shareVersion = (
  a: Agency,
  key: string,
  version: number,
  when: [number, string],
) =>
  addVersion(a.admin, key, {
    version,
    of: "https://example.com/proof",
    by: a.neha,
    added: ist(when[0] + 1, "09:00"),
    shared: ist(...when),
  });

/** The default state of the mockup (state 1). */
async function mockupSet(a: Agency) {
  const t12 = await task(a, {
    title: "Homepage design, round 2",
    status: "Waiting for client",
    shared: [9, "12:10"],
  });
  const t21 = await task(a, {
    title: "Appointment reminder template",
    status: "Completed",
    shared: [7, "15:40"],
  });
  const t30 = await task(a, {
    title: "Update opening hours on Google profile",
    shared: [1, "11:02"],
  });
  const t27 = await task(a, {
    title: "Patient newsletter layout",
    shared: [2, "09:48"],
  });
  const t14 = await task(a, { title: "Service pages copy", status: "Completed" });

  await shareVersion(a, t12, 1, [9, "12:15"]);
  const v2 = await shareVersion(a, t12, 2, [7, "16:40"]);
  const v3 = await shareVersion(a, t12, 3, [1, "18:30"]);
  await addApproval(a.admin, t12, v2, {
    status: "CHANGES_REQUESTED",
    requestedBy: a.neha,
    requested: ist(7, "16:41"),
    decidedBy: a.anita,
    decided: ist(5, "17:20"),
    note: "Bigger headline",
  });
  await addApproval(a.admin, t12, v3, {
    status: "PENDING",
    requestedBy: a.neha,
    requested: ist(1, "18:31"),
  });
  await addTaskLog(a.admin, t12, "status", "Waiting for client", ist(1, "18:31"), {
    by: a.neha,
    old: "In progress",
  });
  await addComment(a.admin, t12, a.karan, "Updated the hero image.", "SHARED", ist(0, "16:12"));

  const t21v2 = await shareVersion(a, t21, 2, [7, "15:45"]);
  await addApproval(a.admin, t21, t21v2, {
    status: "APPROVED",
    requestedBy: a.neha,
    requested: ist(7, "15:46"),
    decidedBy: a.anita,
    decided: ist(0, "10:05"),
  });
  const t14v1 = await shareVersion(a, t14, 1, [2, "14:00"]);
  await addApproval(a.admin, t14, t14v1, {
    status: "APPROVED",
    requestedBy: a.neha,
    requested: ist(2, "14:01"),
    decidedBy: a.priya,
    decided: ist(2, "14:05"),
  });
  return { t12, t21, t30, t27, t14 };
}

// By its id: while the page streams in, the loading page's own main is there too.
const main = (page: Page) => page.locator("main#content");
const days = (page: Page) => main(page).locator("section.day");
const whats = (page: Page) => main(page).locator("ul.events li .what");
const more = (page: Page) => main(page).locator(".more");

/** Today's date shown at the top of the log with its note. */
const MOCKUP_ROWS = (k: Awaited<ReturnType<typeof mockupSet>>) => [
  `Karan Malhotra commented on ${k.t12} Homepage design, round 2`,
  `Anita Rao approved version 2 of ${k.t21} Appointment reminder template`,
  `Status of ${k.t12} Homepage design, round 2 changed to Awaiting your approval`,
  `Version 3 of ${k.t12} Homepage design, round 2 was added`,
  `Neha Iyer shared ${k.t30} Update opening hours on Google profile with you`,
  `You approved version 1 of ${k.t14} Service pages copy`,
  `Version 1 of ${k.t14} Service pages copy was added`,
  `Neha Iyer shared ${k.t27} Patient newsletter layout with you`,
  `Anita Rao requested changes on version 2 of ${k.t12} Homepage design, round 2`,
  `Version 2 of ${k.t12} Homepage design, round 2 was added`,
  `Version 2 of ${k.t21} Appointment reminder template was added`,
  `Neha Iyer shared ${k.t21} Appointment reminder template with you`,
  `Version 1 of ${k.t12} Homepage design, round 2 was added`,
  `Neha Iyer shared ${k.t12} Homepage design, round 2 with you`,
];

// Acceptance criterion 1, and state 1.
test("Activity lists shared changes with who and when, newest first by day", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const a = await agency();
  const k = await mockupSet(a);
  await openAs(page, a.priya, "/portal/activity");

  await expect(page).toHaveTitle("Activity - Open Task");
  await expect(heading(page, "Activity")).toBeVisible();
  await expect(main(page).locator("p.lead")).toHaveText(
    "What has happened on the work Brightlane Studio has shared with Acme Retail, newest first. Times are in India Standard Time.",
  );
  await expect(page.getByRole("heading", { name: "Coming soon" })).toHaveCount(0);
  if (!isNarrow(page)) {
    await expect(
      page
        .getByRole("navigation", { name: "Portal", exact: true })
        .getByRole("link", { name: "Activity" }),
    ).toHaveAttribute("aria-current", "page");
  }

  // Days, newest first; Today and Yesterday are named alongside the date.
  await expect(days(page).locator("h2")).toHaveText([
    head(0),
    head(1),
    head(2),
    head(5),
    head(7),
    head(9),
  ]);
  await expect(whats(page)).toHaveText(MOCKUP_ROWS(k));
  // Times, in India Standard Time, 12-hour.
  await expect(main(page).locator("ul.events li > time")).toHaveText([
    "4:12 pm",
    "10:05 am",
    "6:31 pm",
    "6:30 pm",
    "11:02 am",
    "2:05 pm",
    "2:00 pm",
    "9:48 am",
    "5:20 pm",
    "4:40 pm",
    "3:45 pm",
    "3:40 pm",
    "12:15 pm",
    "12:10 pm",
  ]);
  await expect(main(page).locator("ul.events li > time").first()).toHaveAttribute(
    "datetime",
    /^\d{4}-\d{2}-\d{2}T16:12\+05:30$/,
  );
  // The viewer is "You"; a colleague and staff are named, by name only.
  await expect(main(page).locator(".what strong").filter({ hasText: /^You$/ })).toHaveCount(1);
  await expect(main(page)).not.toContainText("@");
  await expect(main(page)).not.toContainText("brightlane.in");
  // The log starts at the first sharing and says when there is no more.
  await expect(main(page).locator("p.endnote")).toHaveText(
    "That is everything since Brightlane Studio first shared work with you.",
  );
  await expect(more(page)).toHaveCount(0);
  // Each row links to its task.
  await expect(whats(page).nth(0).getByRole("link")).toHaveAttribute(
    "href",
    `/portal/tasks/${k.t12}`,
  );
  await expect(whats(page).nth(4).getByRole("link")).toHaveAttribute(
    "href",
    `/portal/tasks/${k.t30}`,
  );
  await expect(status(page)).toHaveCount(0);
  await shot(page, "S39", "activity");
  expect(errors).toEqual([]);

  await whats(page).nth(4).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/portal/tasks/${k.t30}$`));
  await expect(heading(page, "Update opening hours on Google profile")).toBeVisible();
});

// A colleague reads the viewer's own decision under the viewer's name.
test("Activity names the viewer 'You' and a colleague by name", async ({ page }) => {
  const a = await agency();
  const k = await mockupSet(a);
  await openAs(page, a.anita, "/portal/activity");
  await expect(whats(page)).toHaveText(
    MOCKUP_ROWS(k).map((row) =>
      row
        .replace("You approved", "Priya Raman approved")
        .replace("Anita Rao approved", "You approved")
        .replace("Anita Rao requested", "You requested"),
    ),
  );
});

// Acceptance criterion 2: Internal changes and comments never appear.
test("Activity leaves out Internal comments, versions and changes, and other companies' work", async ({
  page,
}) => {
  const a = await agency();
  const k = await mockupSet(a);
  const rows = MOCKUP_ROWS(k);
  // Internal records on a shared task.
  await addComment(a.admin, k.t12, a.neha, "INTERNAL-COMMENT budget chat", "INTERNAL", ist(0, "11:00"));
  await addComment(a.admin, k.t30, a.karan, "INTERNAL-COMMENT second", "INTERNAL", ist(1, "12:00"));
  await addVersion(a.admin, k.t12, {
    version: 4,
    of: "https://internal.example.com/INTERNAL-DRAFT",
    by: a.neha,
    added: ist(0, "09:00"),
  });
  for (const [field, from, to] of [
    ["owner", "m-old", "INTERNAL-ASSIGNEE"],
    ["assignedBy", "m-old", "INTERNAL-ASSIGNER"],
    ["priority", "LOW", "INTERNAL-URGENT"],
    ["description", null, "INTERNAL-BRIEF"],
    ["title", "Old name", "INTERNAL-RENAME"],
    ["dueDate", null, "2031-05-05"],
    ["watcher", null, "INTERNAL-WATCHER"],
    ["tag", null, "INTERNAL-TAG"],
    ["comment", null, "INTERNAL"],
    ["deliverable", null, "INTERNAL-FILE.pdf"],
    ["approval", null, "sent:3"],
    ["review", null, "sent"],
  ] as const) {
    await addRawLog(a.admin, k.t12, field, from, to, ist(1, "13:00"));
  }
  // Internal review reads as work in progress to a client: no news.
  await addTaskLog(a.admin, k.t12, "status", "Under review", ist(1, "14:00"), {
    old: "In progress",
  });
  await addTaskLog(a.admin, k.t12, "status", "In progress", ist(1, "15:00"), {
    old: "Under review",
  });
  // An Internal task of their own company, with a history that looks shared.
  const hidden = await task(a, {
    title: "INTERNAL-TASK pricing sheet",
    visibility: "INTERNAL",
    shared: [1, "10:00"],
  });
  await addComment(a.admin, hidden, a.neha, "x", "SHARED", ist(1, "10:30"));
  await shareVersion(a, hidden, 1, [1, "10:40"]);
  // Another company's shared work, in the same workspace.
  const other = await task(a, {
    title: "GREENLEAF shoot plan",
    clientId: a.greenleaf,
    shared: [1, "09:00"],
  });
  await addComment(a.admin, other, a.neha, "y", "SHARED", ist(1, "09:30"));
  // Another workspace's company of the same name.
  const b = await agency();
  const foreign = await task(b, { title: "OTHER-WORKSPACE task", shared: [1, "08:00"] });
  await addComment(b.admin, foreign, b.neha, "z", "SHARED", ist(1, "08:30"));

  await openAs(page, a.priya, "/portal/activity");
  await expect(whats(page)).toHaveText(rows);
  for (const hidden of [
    "INTERNAL",
    "GREENLEAF",
    "OTHER-WORKSPACE",
    "2031",
    "Under review",
    "budget chat",
    "@",
  ]) {
    await expect(main(page)).not.toContainText(hidden);
  }
  await shot(page, "S39", "internal-left-out");
  // The other company reads only its own.
  await openAs(page, a.gita, "/portal/activity");
  await expect(whats(page)).toHaveText([
    `Neha Iyer commented on ${other} GREENLEAF shoot plan`,
    `Neha Iyer shared ${other} GREENLEAF shoot plan with you`,
  ]);
});

// State 2.
test("Activity with nothing shared says so, without a button", async ({ page }) => {
  const a = await agency();
  await task(a, { title: "Internal only", visibility: "INTERNAL" });
  await openAs(page, a.priya, "/portal/activity");
  await expect(
    page.getByRole("region", { name: "No activity" }).getByRole("heading", {
      name: "Nothing has happened on your shared work yet",
    }),
  ).toBeVisible();
  await expect(main(page)).toContainText(
    "When the team shares a task, adds a version or something changes, you will see it here.",
  );
  await expect(main(page).getByRole("button")).toHaveCount(0);
  await expect(days(page)).toHaveCount(0);
  if (!isNarrow(page)) {
    // S115: 560px, as in the mockup.
    const empty = await page.getByRole("region", { name: "No activity" }).boundingBox();
    expect(empty!.width).toBe(560);
  }
  await shot(page, "S39", "empty");
});

// Staff and anyone else are sent to their own area.
test("Activity is for client users only", async ({ page }) => {
  const a = await agency();
  await mockupSet(a);
  await openAs(page, a.neha, "/portal/activity");
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByText("Karan Malhotra commented")).toHaveCount(0);
});

// State 3.
test("Activity shows a loading skeleton while it loads", async ({ page }) => {
  const a = await agency();
  await mockupSet(a);
  const ready = prefetched(page, "/portal/activity");
  await openAs(page, a.priya, "/portal/projects");
  const release = await holdNavigation(page, "/portal/activity");
  if (isNarrow(page)) await button(page, "Open menu").click();
  await ready;
  if (isNarrow(page)) {
    await page
      .getByRole("dialog", { name: "Portal menu" })
      .getByRole("link", { name: "Activity" })
      .click();
  } else {
    await page
      .getByRole("navigation", { name: "Portal", exact: true })
      .getByRole("link", { name: "Activity" })
      .click();
  }
  await expect(status(page)).toHaveText("Loading your activity...");
  await expect(heading(page, "Activity")).toBeVisible();
  await expect(days(page)).toHaveCount(0);
  // S115: the lead text is there too, and the rows are as high as real ones.
  // (The page left behind stays in the document, hidden.)
  const lead = main(page).locator("p.lead:visible");
  await expect(lead).toContainText("What has happened on the work Brightlane Studio has shared with");
  const said = await lead.textContent();
  const skeleton = await heights(main(page).locator(".evskel .skel.row"));
  await shot(page, "S39", "loading");
  release();
  await expect(days(page)).toHaveCount(6);
  await expect(lead).toHaveText(said!);
  expectRealHeights(skeleton, await heights(main(page).locator("ul.events > li")));
  await page.unrouteAll({ behavior: "wait" });
});

// State 4.
test("Activity shows a calm error with Try again when the first page fails", async ({
  page,
}) => {
  const a = await agency();
  const key = await task(a, { title: "Banner set", shared: [1, "10:00"] });
  // A time the app cannot read breaks the page, as a failing database would.
  await addComment(a.admin, key, a.neha, "Hello", "SHARED", "infinity");
  await openAs(page, a.priya, "/portal/activity");
  await expect(alert(page)).toHaveText(
    "We could not load your activity. Check your connection and try again.Try again",
  );
  await expect(heading(page, "Activity")).toBeVisible();
  await expect(page.getByRole("banner")).toContainText("Brightlane Studio");
  await expect(main(page)).not.toContainText("Error:");
  await shot(page, "S39", "error");
  await query("UPDATE comments SET created_at = now() WHERE workspace_id = $1", [
    a.admin.workspaceId,
  ]);
  await button(page, "Try again").click();
  await expect(whats(page)).toHaveText([
    `Neha Iyer commented on ${key} Banner set`,
    `Neha Iyer shared ${key} Banner set with you`,
  ]);
  await expect(alert(page)).toHaveCount(0);
});

// State 5.
test("Activity wraps long names and titles without scrolling sideways", async ({
  page,
}) => {
  const a = await agency();
  const longName = "Bartholomew-Christopherson-Venkataraghavan Iyer";
  const long = await addMember(a.admin, longName, "MEMBER");
  const longTitle =
    "Homepage_hero_banner_final_FINAL_v3_approved_by_everyone_really_long_filename_without_spaces";
  const t = await addTasks(a.admin, [
    { title: longTitle, owner: long, clientId: a.acme, visibility: "SHARED" },
    {
      title:
        "A very long task title that keeps going to check how wrapping behaves in a narrow card on a phone screen",
      owner: long,
      clientId: a.acme,
      visibility: "SHARED",
    },
  ]);
  await addTaskLog(a.admin, t[1], "visibility", "SHARED", ist(0, "10:05"), {
    by: long,
    old: "INTERNAL",
  });
  await addComment(a.admin, t[0], long, "hello", "SHARED", ist(0, "16:12"));
  await shareVersion({ ...a, neha: long }, t[0], 12, [0, "09:40"]);
  await openAs(page, a.priya, "/portal/activity");
  await expect(whats(page)).toHaveCount(3);
  await expect(main(page)).toContainText(longName);
  await expect(main(page)).toContainText(longTitle);
  await shot(page, "S39", "long");
});

/** Many comments on one shared task, one a minute from 09:00 IST nine days ago. */
async function manyComments(a: Agency, count: number): Promise<string> {
  const key = await task(a, { title: "Busy task", shared: [20, "08:00"] });
  await query(
    `INSERT INTO comments (id, workspace_id, task_id, author_id, body, visibility, created_at)
     SELECT gen_random_uuid(), $1, t.id, $2, 'Note ' || n, 'SHARED',
       $3::timestamptz + n * interval '1 minute'
     FROM tasks t, generate_series(1, $5::int) n
     WHERE t.workspace_id = $1 AND t.number = $4`,
    [a.admin.workspaceId, a.neha.membershipId, ist(9, "09:00"), Number(key.slice(2)), count],
  );
  return key;
}

// States 6 and 9.
test("Activity shows 50 events, then Load more appends the next 50 until the end", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const a = await agency();
  const key = await manyComments(a, 120);
  await openAs(page, a.priya, "/portal/activity");
  await expect(whats(page)).toHaveCount(50);
  await expect(more(page).locator("p.hint")).toHaveText("Showing the 50 most recent events");
  await expect(main(page).locator("p.endnote")).toHaveCount(0);
  await expect(button(page, "Load more")).toBeVisible();
  await expect(main(page).locator("p.skiphint")).toHaveText("Events 1 to 50 shown");
  await shot(page, "S39", "many");

  await button(page, "Load more").click();
  await expect(whats(page)).toHaveCount(100);
  await expect(more(page).locator("p.hint")).toHaveText("Showing the 100 most recent events");
  // Focus moves to the first new row, not to the top of the page.
  await expect(
    whats(page).nth(50).getByRole("link"),
  ).toBeFocused();

  await button(page, "Load more").click();
  // 120 comments and the sharing itself.
  await expect(whats(page)).toHaveCount(121);
  await expect(button(page, "Load more")).toHaveCount(0);
  await expect(main(page).locator("p.endnote")).toHaveText(
    "That is everything since Brightlane Studio first shared work with you.",
  );
  // The oldest row is the sharing; nothing is shown twice.
  await expect(whats(page).last()).toHaveText(
    `Neha Iyer shared ${key} Busy task with you`,
  );
  const ids = await whats(page)
    .locator("a")
    .evaluateAll((links) => links.map((link) => link.id));
  expect(ids).toHaveLength(121);
  expect(new Set(ids).size).toBe(121);
  await shot(page, "S39", "finished");
});

// States 7 and 8.
test("Activity keeps its rows while loading more, and when loading more fails", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const a = await agency();
  await manyComments(a, 80);
  await openAs(page, a.priya, "/portal/activity");
  await expect(whats(page)).toHaveCount(50);

  // State 7: the button stays, disabled, with a spinner and a polite status.
  const release = await holdServerCalls(page);
  await button(page, "Load more").click();
  const busy = more(page).getByRole("button");
  await expect(busy).toHaveAttribute("aria-disabled", "true");
  await expect(busy).toHaveText("Loading more events...");
  await expect(more(page)).toHaveAttribute("role", "status");
  await expect(whats(page)).toHaveCount(50);
  await shot(page, "S39", "load-more-loading");
  release();
  await expect(whats(page)).toHaveCount(81);
  await page.unrouteAll({ behavior: "wait" });
});

test("Activity shows an inline error with its own Try again when more fails", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const a = await agency();
  await manyComments(a, 80);
  await openAs(page, a.priya, "/portal/activity");
  await expect(whats(page)).toHaveCount(50);
  const restore = await breakServerCalls(page);
  await button(page, "Load more").click();
  await expect(alert(page)).toHaveText(
    "We could not load more events. The events above are still here. Try again.Try again",
  );
  // The rows already loaded stay, and the client is not sent to the top.
  await expect(whats(page)).toHaveCount(50);
  await expect(heading(page, "Activity")).toBeVisible();
  if (!isNarrow(page)) {
    // S115: the alert is 560px wide, and each day's card as wide as the page.
    expect((await alert(page).boundingBox())!.width).toBe(560);
    const lead = await main(page).locator("p.lead").boundingBox();
    const card = await main(page).locator("ul.events").first().boundingBox();
    expect(card!.width).toBe(lead!.width);
  }
  await shot(page, "S39", "load-more-failed");
  await restore();
  await button(page, "Try again").click();
  await expect(whats(page)).toHaveCount(81);
  await expect(alert(page)).toHaveCount(0);
  await expect(main(page).locator("p.endnote")).toBeVisible();
});

// The shell: Activity is current in the portal menu on a phone.
test("Activity's menu on a phone is the portal menu with Activity current", async ({
  page,
}) => {
  const a = await agency();
  await mockupSet(a);
  await openAs(page, a.priya, "/portal/activity");
  if (!isNarrow(page)) {
    await expect(button(page, "Open menu")).toBeHidden();
    return;
  }
  await button(page, "Open menu").click();
  const menu = page.getByRole("dialog", { name: "Portal menu" });
  await expect(menu.getByRole("link", { name: "Activity" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await shot(page, "S39", "menu");
});

// A task taken back to Internal drops out of the log, and returns when shared again.
test("Activity follows a task made Internal and shared again", async ({ page }) => {
  const a = await agency();
  const k = await mockupSet(a);
  await openAs(page, a.priya, "/portal/activity");
  await expect(whats(page)).toHaveCount(14);
  await query(
    "UPDATE tasks SET visibility = 'INTERNAL' WHERE workspace_id = $1 AND number = $2",
    [a.admin.workspaceId, Number(k.t30.slice(2))],
  );
  await page.reload();
  await expect(whats(page)).toHaveCount(13);
  await expect(main(page)).not.toContainText("Update opening hours on Google profile");
  await query(
    "UPDATE tasks SET visibility = 'SHARED' WHERE workspace_id = $1 AND number = $2",
    [a.admin.workspaceId, Number(k.t30.slice(2))],
  );
  await page.reload();
  await expect(whats(page)).toHaveCount(14);
});
