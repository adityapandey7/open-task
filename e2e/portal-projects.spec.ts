// S33: the client portal's Projects and shared task view, a client's own
// comments, and (carried over from S34) the version history a client sees.
// Mockup states are named in the comments; every check runs at both viewports.
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addApproval,
  addClientUser,
  addComment,
  addMember,
  addProject,
  addTasks,
  addVersion,
  alert,
  holdNavigation,
  openAs,
  prefetched,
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
} from "./helpers";
import { dueFull, dueShort } from "../src/lib/portal";
import { addDays, localToday } from "../src/lib/work-day";

/** A calendar day relative to the workspace's today, as "2026-12-15". */
const iso = (days: number) =>
  addDays(localToday(new Date()), days).toISOString().slice(0, 10);

/** The workspace of the mockups, with Acme Retail's and GreenLeaf's client users. */
async function agency() {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  const anita = await addClientUser(all.admin, "Anita Rao", all.acme);
  const karan = await addClientUser(all.admin, "Karan Malhotra", all.acme);
  const gita = await addClientUser(all.admin, "Gita Rao", all.greenleaf);
  return { ...all, neha, anita, karan, gita };
}
type Agency = Awaited<ReturnType<typeof agency>>;

const group = (page: Page, name: string) =>
  page.locator(`main section.proj[aria-label="${name}"]`);
const rows = (page: Page, name: string) =>
  group(page, name).locator("tbody tr");
const panel = (page: Page, name: string) =>
  page.locator(`main :is(section, aside)[aria-label="${name}"]`);
const comment = (page: Page) => panel(page, "Comments").locator("ol.thread > li");
const composer = (page: Page) =>
  page.locator('main form[aria-label="Add a comment"]');
const field = (page: Page) => composer(page).getByLabel("Add a comment");
const versions = (page: Page) => panel(page, "Deliverable").locator("ol.vers > li");
const versionTitles = (page: Page) =>
  versions(page).getByRole("heading", { level: 3 });
const notFound = (page: Page) => heading(page, "Page not found");

async function goToProjects(page: Page) {
  if (isNarrow(page)) {
    const menu = page.getByRole("dialog", { name: "Portal menu" });
    if (!(await menu.isVisible())) await button(page, "Open menu").click();
    await menu.getByRole("link", { name: "Projects" }).click();
  } else {
    await page
      .getByRole("navigation", { name: "Portal", exact: true })
      .getByRole("link", { name: "Projects" })
      .click();
  }
}

// Acceptance criterion 1, and states 2, 3.
test("Projects lists the shared tasks of the company by project, with status and due date", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const a = await agency();
  const { admin, neha, acme, greenleaf } = a;
  const web = await addProject(admin, acme, "Website redesign");
  const brand = await addProject(admin, acme, "brand refresh");
  const shared = { owner: neha, clientId: acme, visibility: "SHARED" as const };
  const [late, review, copy, sitemap, recall, hours] = await addTasks(admin, [
    { ...shared, title: "Photography shot list", projectId: web, status: "Waiting for client", due: iso(-2), priority: "URGENT" },
    { ...shared, title: "Homepage design, round 2", projectId: web, status: "Under review", due: iso(2) },
    { ...shared, title: "Service pages copy", projectId: web, status: "In progress", due: iso(7) },
    { ...shared, title: "Sitemap and navigation", projectId: web, status: "Completed", due: iso(-12) },
    { ...shared, title: "Recall campaign schedule", projectId: brand },
    { ...shared, title: "Update opening hours", status: "In progress", due: iso(0) },
    { owner: neha, clientId: acme, title: "Internal budget notes", projectId: web },
    { ...shared, clientId: greenleaf, title: "GreenLeaf shoot plan" },
  ]);
  await openAs(page, a.anita, "/portal/projects");

  // State 3: projects A to Z ignoring case, General last, counts in words.
  await expect(heading(page, "Projects")).toBeVisible();
  await expect(page).toHaveTitle("Projects - Open Task");
  await expect(page.locator("main p.lead")).toHaveText(
    "Work Brightlane Studio has shared with Acme Retail.",
  );
  await expect(page.locator("main section.proj h2")).toHaveText([
    "brand refresh",
    "Website redesign",
    "General",
  ]);
  await expect(group(page, "brand refresh").locator(".count")).toHaveText("1 task");
  await expect(group(page, "Website redesign").locator(".count")).toHaveText("4 tasks");

  // Open tasks by due date, Completed last; the review status reads In progress.
  const web4 = rows(page, "Website redesign");
  await expect(web4.getByRole("link")).toHaveText([
    "Photography shot list",
    "Homepage design, round 2",
    "Service pages copy",
    "Sitemap and navigation",
  ]);
  const cell = (row: number, label: string) =>
    web4.nth(row).locator(`td[data-l="${label}"]`);
  await expect(cell(0, "Status")).toHaveText("Waiting for client");
  await expect(cell(0, "Due")).toHaveText(`${dueShort(iso(-2))} Overdue`);
  await expect(cell(0, "Due").locator(".flag")).toHaveCount(2);
  await expect(cell(1, "Status")).toHaveText("In progress");
  await expect(cell(1, "Due")).toHaveText(dueShort(iso(2)));
  await expect(cell(2, "Status")).toHaveText("In progress");
  await expect(cell(3, "Status")).toHaveText("Completed");
  // Completed is never overdue.
  await expect(cell(3, "Due")).toHaveText(dueShort(iso(-12)));
  await expect(cell(3, "Due").locator(".flag")).toHaveCount(0);
  await expect(rows(page, "brand refresh").locator('td[data-l="Due"]')).toHaveText(
    "No due date",
  );
  await expect(rows(page, "brand refresh").locator('td[data-l="Status"]')).toHaveText(
    "Not started",
  );
  await expect(rows(page, "General").getByRole("link")).toHaveText([
    "Update opening hours",
  ]);
  await expect(rows(page, "General").locator('td[data-l="Due"]')).toHaveText(
    dueShort(iso(0)),
  );
  await expect(
    group(page, "Website redesign").getByRole("table", {
      name: "Shared tasks in Website redesign",
    }),
  ).toBeVisible();
  void [late, review, copy, sitemap, recall, hours];

  // Only Shared tasks of this company, and nothing of the team's own.
  const content = await page.content();
  for (const hidden of [
    "Internal budget notes",
    "GreenLeaf",
    "Neha Iyer",
    "URGENT",
    "Urgent",
    "@brightlane.in",
  ]) {
    expect(content, hidden).not.toContain(hidden);
  }
  if (!isNarrow(page)) {
    await expect(
      page
        .getByRole("navigation", { name: "Portal", exact: true })
        .getByRole("link", { name: "Projects" }),
    ).toHaveAttribute("aria-current", "page");
  }
  await shot(page, "S33", "projects");

  // State 2: the skip link appears on focus and moves focus to the content.
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
  await shot(page, "S33", "projects-skip-link");
  await page.keyboard.press("Enter");
  await expect(page.locator("main#content")).toBeFocused();

  // A task title opens its page.
  await page.getByRole("link", { name: "Update opening hours" }).click();
  await expect(page).toHaveURL(`/portal/tasks/${hours}`);
  await expect(heading(page, "Update opening hours")).toBeVisible();
  expect(errors).toEqual([]);
});

// State 4.
test("Projects says nothing has been shared yet, also when everything was unshared", async ({
  page,
}) => {
  const a = await agency();
  const { admin, neha, acme } = a;
  await addTasks(admin, [
    { title: "Still internal", owner: neha, clientId: acme },
  ]);
  await openAs(page, a.anita, "/portal/projects");
  await expect(heading(page, "Projects")).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: "Nothing has been shared with you yet" }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "When Brightlane Studio shares a task with you, it will appear here.",
    ),
  ).toBeVisible();
  await expect(page.locator("main table")).toHaveCount(0);
  await expect(page.getByText("Still internal")).toHaveCount(0);
  await shot(page, "S33", "projects-empty");

  // Unsharing the only task brings the same page back.
  const [key] = await addTasks(admin, [
    { title: "Shared for now", owner: neha, clientId: acme, visibility: "SHARED" },
  ]);
  await page.reload();
  await expect(page.getByText("Shared for now")).toBeVisible();
  await query(
    "UPDATE tasks SET visibility = 'INTERNAL' WHERE workspace_id = $1 AND number = $2",
    [admin.workspaceId, Number(key.slice(2))],
  );
  await page.reload();
  await expect(page.getByText("Nothing has been shared with you yet")).toBeVisible();
  await expect(page.getByText("Shared for now")).toHaveCount(0);
});

// State 7.
test("long names and unbroken text stay inside the cards", async ({ page }) => {
  const a = await agency();
  const { admin, neha, acme } = a;
  const long =
    "Spring-promotion-and-seasonal-campaign-landing-pages-for-all-three-clinic-locations-2027";
  const project = await addProject(admin, acme, long);
  await addTasks(admin, [
    {
      title:
        "Brochure_artwork_final_FINAL_v7_approved-by-reception_print-ready_with-bleed_300dpi_CMYK_updated-phone-number",
      owner: neha,
      clientId: acme,
      projectId: project,
      visibility: "SHARED",
      due: iso(3),
    },
    {
      title:
        "https://example.com/a-very-long-link-with-no-spaces-in-it/that-keeps-going-and-going/and-going/and-going",
      owner: neha,
      clientId: acme,
      visibility: "SHARED",
    },
  ]);
  await openAs(page, a.anita, "/portal/projects");
  await expect(group(page, long)).toBeVisible();
  await shot(page, "S33", "projects-long");
});

// States 5 and 6.
test("Projects shows loading, and says so when the list cannot load", async ({
  page,
}) => {
  const a = await agency();
  const { admin, neha, acme } = a;
  const [key] = await addTasks(admin, [
    { title: "Banner set", owner: neha, clientId: acme, visibility: "SHARED" },
  ]);
  const ready = prefetched(page, "/portal/projects");
  await openAs(page, a.anita, "/portal");
  const release = await holdNavigation(page, "/portal/projects");
  if (isNarrow(page)) await button(page, "Open menu").click();
  await ready;
  await goToProjects(page);
  await expect(status(page)).toHaveText("Loading your projects...");
  await expect(heading(page, "Projects")).toBeVisible();
  await shot(page, "S33", "projects-loading");
  release();
  // Scoped to the list: Home, which this starts on, also names the task.
  await expect(page.locator("main table.tasks").getByText("Banner set")).toBeVisible();
  await page.unrouteAll({ behavior: "wait" });

  // A date the app cannot read breaks only this list; the shell stays.
  await query(
    "UPDATE tasks SET due_date = 'infinity' WHERE workspace_id = $1 AND number = $2",
    [admin.workspaceId, Number(key.slice(2))],
  );
  await page.reload();
  await expect(alert(page)).toHaveText(
    "We could not load your projects. Check your connection and try again.Try again",
  );
  await expect(heading(page, "Projects")).toBeVisible();
  await expect(page.getByRole("banner")).toContainText("Brightlane Studio");
  await expect(page.locator("main")).not.toContainText("Error:");
  await shot(page, "S33", "projects-error");
  await query(
    "UPDATE tasks SET due_date = NULL WHERE workspace_id = $1 AND number = $2",
    [admin.workspaceId, Number(key.slice(2))],
  );
  await button(page, "Try again").click();
  await expect(page.getByText("Banner set")).toBeVisible();
  await expect(alert(page)).toHaveCount(0);
});

/** The task of the mockup's default state: file deliverable, four comments. */
async function homepageTask(a: Agency, extra: { due?: string } = {}) {
  const { admin, neha, acme } = a;
  const web = await addProject(admin, acme, "Website redesign");
  const [key] = await addTasks(admin, [
    {
      title: "Homepage design, round 2",
      description:
        "Second round of the homepage design for the new website.\nPlease review the layout and the team photo.",
      owner: neha,
      clientId: acme,
      projectId: web,
      status: "Waiting for client",
      priority: "URGENT",
      due: extra.due ?? iso(-2),
      visibility: "SHARED",
    },
  ]);
  await addVersion(admin, key, {
    version: 1,
    of: "Homepage-design-round-2.pdf",
    by: admin,
    added: "2026-12-04T10:00:00Z",
    shared: "2026-12-04T11:00:00Z",
  });
  await addComment(admin, key, admin, "Round 2 is attached.", "SHARED", "2026-12-07T10:12:00Z");
  await addComment(admin, key, a.anita, "Could the team photo be larger?", "SHARED", "2026-12-07T16:40:00Z");
  await addComment(admin, key, a.karan, "Agree with Anita.", "SHARED", "2026-12-08T08:55:00Z");
  await addComment(admin, key, neha, "INTERNAL-ONLY budget is tight", "INTERNAL", "2026-12-08T09:00:00Z");
  return key;
}

// Acceptance criterion 2, and states 8 and 11.
test("a shared task shows only shared fields, deliverables and comments, with nothing to edit", async ({
  page,
}) => {
  const a = await agency();
  const key = await homepageTask(a);
  await openAs(page, a.anita, `/portal/tasks/${key}`);

  await expect(page).toHaveTitle("Task - Open Task");
  await expect(heading(page, "Homepage design, round 2")).toBeVisible();
  await expect(page.locator("main .thead .tid")).toHaveText(key);
  await expect(page.locator("main p.crumb")).toHaveText("Projects / Website redesign");
  await expect(page.locator("main p.crumb a")).toHaveAttribute("href", "/portal/projects");

  const details = panel(page, "Details");
  await expect(details.locator("dt")).toHaveText(["Status", "Due date", "Project"]);
  await expect(details.locator("dd").nth(0)).toHaveText("Waiting for client");
  await expect(details.locator("dd").nth(1)).toHaveText(`${dueFull(iso(-2))} · Overdue`);
  await expect(details.locator("dd").nth(2)).toHaveText("Website redesign");
  await expect(details).toContainText(
    "Brightlane Studio keeps status and dates up to date.",
  );
  await expect(panel(page, "Description")).toContainText(
    "Second round of the homepage design for the new website.",
  );
  await expect(panel(page, "Description")).toContainText(
    "Please review the layout and the team photo.",
  );

  // Deliverable: the shared version, from the S34 history.
  await expect(panel(page, "Deliverable").getByRole("heading", { level: 2 })).toHaveText(
    "Deliverable 1 version",
  );
  await expect(versionTitles(page)).toHaveText(["Version 1 (current)"]);
  await expect(versions(page).locator(".vfile")).toHaveText("Homepage-design-round-2.pdf");
  await expect(versions(page).locator(".vmeta")).toHaveText(
    "PDF, 4.2 MB. Shared by Priya Sharma on 4 Dec 2026, 11:00 UTC.",
  );

  // Comments: shared ones only, oldest first, staff by name, own marked.
  await expect(panel(page, "Comments").getByRole("heading", { level: 2 })).toHaveText(
    "Comments 3",
  );
  await expect(comment(page).locator("p")).toHaveText([
    "Round 2 is attached.",
    "Could the team photo be larger?",
    "Agree with Anita.",
  ]);
  await expect(comment(page).locator(".by strong")).toHaveText([
    "Priya Sharma",
    "Anita Rao",
    "Karan Malhotra",
  ]);
  await expect(comment(page).locator(".by .badge")).toHaveText([
    "Brightlane Studio",
    "You",
    "Acme Retail",
  ]);
  await expect(comment(page).nth(1)).toHaveClass(/mine/);
  await expect(comment(page).nth(0)).not.toHaveClass(/mine/);

  // No editing of status or dates, and none of the team's fields.
  await expect(page.locator("main select")).toHaveCount(0);
  await expect(page.locator("main input")).toHaveCount(0);
  await expect(page.locator("main form")).toHaveCount(1);
  await expect(page.getByRole("link", { name: /edit/i })).toHaveCount(0);
  await expect(button(page, "Edit task")).toHaveCount(0);
  await expect(page.getByRole("tab")).toHaveCount(0);
  const content = await page.content();
  for (const hidden of [
    "INTERNAL-ONLY",
    "Neha Iyer",
    "Urgent",
    "URGENT",
    "Watchers",
    "Tags",
    "History",
    "Owner",
    "@brightlane.in",
  ]) {
    expect(content, hidden).not.toContain(hidden);
  }
  if (!isNarrow(page)) {
    await expect(
      page
        .getByRole("navigation", { name: "Portal", exact: true })
        .getByRole("link", { name: "Projects" }),
    ).toHaveAttribute("aria-current", "page");
  }
  await shot(page, "S33", "task");
});

// States 9, 10, 12, 13 and 15.
test("a task reads well as a link, with no project, completed, empty, or with long text", async ({
  page,
}) => {
  const a = await agency();
  const { admin, neha, acme } = a;
  const web = await addProject(admin, acme, "Website redesign");
  const long =
    "Spring-promotion-and-seasonal-campaign-landing-pages-for-all-three-clinic-locations-2027";
  const bigProject = await addProject(admin, acme, long);
  const shared = { owner: neha, clientId: acme, visibility: "SHARED" as const };
  const [link, general, done, empty, big] = await addTasks(admin, [
    { ...shared, title: "Homepage prototype", projectId: web, status: "In progress", due: iso(5) },
    { ...shared, title: "Update opening hours", status: "In progress", description: "Public holiday hours." },
    { ...shared, title: "Sitemap and navigation", projectId: web, status: "Completed", due: iso(-12), description: "Agreed page structure." },
    { ...shared, title: "Recall campaign schedule", projectId: web },
    {
      ...shared,
      title: "Brochure_artwork_final_FINAL_v7_approved-by-reception_print-ready_with-bleed_300dpi_CMYK",
      projectId: bigProject,
      description: `Artwork: ${"A".repeat(110)}`,
      due: iso(3),
    },
  ]);
  await addVersion(admin, link, {
    version: 1,
    of: "https://www.figma.com/proto/example",
    by: admin,
    added: "2026-12-04T10:00:00Z",
    shared: "2026-12-04T11:00:00Z",
  });
  await addVersion(admin, done, {
    version: 1,
    of: "Sitemap-v3.pdf",
    by: admin,
    added: "2026-11-23T10:00:00Z",
    shared: "2026-11-23T10:30:00Z",
  });
  await addVersion(admin, big, {
    version: 1,
    of: "Brochure_artwork_final_FINAL_v7_approved-by-reception_print-ready_with-bleed_300dpi_CMYK.pdf",
    by: admin,
    added: "2026-12-04T10:00:00Z",
    shared: "2026-12-04T11:00:00Z",
  });
  await addComment(admin, big, admin, `Please see https://drive.example.com/folders/${"1AbCdEf".repeat(20)}`, "SHARED", "2026-12-08T09:30:00Z");
  await addComment(admin, general, admin, "Can you confirm the new Saturday opening time?", "SHARED", "2026-12-08T14:20:00Z");

  // State 9: a link opens in a new tab and says so; it is never fetched here.
  await openAs(page, a.anita, `/portal/tasks/${link}`);
  const open = panel(page, "Deliverable").getByRole("link", { name: /^Open/ });
  await expect(open).toHaveAttribute("href", "https://www.figma.com/proto/example");
  await expect(open).toHaveAttribute("target", "_blank");
  await expect(open).toHaveAttribute("rel", /noopener/);
  await expect(open).toHaveAttribute("rel", /noreferrer/);
  await expect(open.locator(".sr")).toHaveText(
    " (opens in a new tab, on another website)",
  );
  await expect(versions(page).locator(".vmeta")).toHaveText(
    "Link on www.figma.com. Opens in a new tab. Shared by Priya Sharma on 4 Dec 2026, 11:00 UTC.",
  );
  await shot(page, "S33", "task-link");

  // State 10: no project reads General; a comment from the team only.
  await page.goto(`/portal/tasks/${general}`);
  await expect(heading(page, "Update opening hours")).toBeVisible();
  await expect(page.locator("main p.crumb")).toHaveText("Projects / General");
  await expect(panel(page, "Details").locator("dd").nth(2)).toHaveText("General");
  await expect(panel(page, "Details").locator("dd").nth(1)).toHaveText("No due date");
  await expect(panel(page, "Deliverable").locator("p.muted")).toHaveText(
    "Nothing has been shared on this task yet.",
  );
  await expect(comment(page)).toHaveCount(1);
  await shot(page, "S33", "task-general");

  // State 12: completed; commenting stays open.
  await page.goto(`/portal/tasks/${done}`);
  await expect(heading(page, "Sitemap and navigation")).toBeVisible();
  await expect(panel(page, "Details").locator("dd").nth(0)).toHaveText("Completed");
  await expect(panel(page, "Details").locator("dd").nth(1)).toHaveText(dueFull(iso(-12)));
  await expect(panel(page, "Details").locator(".flag")).toHaveCount(0);
  await expect(field(page)).toBeEditable();
  await shot(page, "S33", "task-completed");

  // State 13: no description, no deliverable, no comments.
  await page.goto(`/portal/tasks/${empty}`);
  await expect(heading(page, "Recall campaign schedule")).toBeVisible();
  await expect(panel(page, "Description").locator("p")).toHaveText("No description.");
  await expect(panel(page, "Deliverable").locator("p")).toHaveText(
    "Nothing has been shared on this task yet.",
  );
  await expect(panel(page, "Comments").getByRole("heading", { level: 2 })).toHaveText(
    "Comments 0",
  );
  await expect(panel(page, "Comments").locator("p.muted")).toHaveText(
    "No comments yet. Be the first to add one.",
  );
  await expect(panel(page, "Details").locator("dd").nth(1)).toHaveText("No due date");
  await shot(page, "S33", "task-empty");

  // State 15: long unbroken text wraps.
  await page.goto(`/portal/tasks/${big}`);
  await expect(heading(page, "Brochure_artwork_final_FINAL_v7_approved-by-reception_print-ready_with-bleed_300dpi_CMYK")).toBeVisible();
  await expect(comment(page)).toHaveCount(1);
  await shot(page, "S33", "task-long");
});

// State 25, and what a client must not learn from it.
test("another company's task, an Internal one and a missing one all read as not found", async ({
  page,
}) => {
  const a = await agency();
  const { admin, neha, acme, greenleaf } = a;
  const [own, internal, theirs, theirsInternal] = await addTasks(admin, [
    { title: "Own shared", owner: neha, clientId: acme, visibility: "SHARED" },
    { title: "Own internal", owner: neha, clientId: acme },
    { title: "GreenLeaf shared", owner: neha, clientId: greenleaf, visibility: "SHARED" },
    { title: "GreenLeaf internal", owner: neha, clientId: greenleaf },
  ]);
  await openAs(page, a.anita, `/portal/tasks/${own}`);
  await expect(heading(page, "Own shared")).toBeVisible();

  const seen: string[] = [];
  for (const path of [
    `/portal/tasks/${internal}`,
    `/portal/tasks/${theirs}`,
    `/portal/tasks/${theirsInternal}`,
    "/portal/tasks/T-99999",
    "/portal/tasks/not-a-task",
    "/portal/tasks/T-0",
    "/portal/tasks/t-1",
  ]) {
    await page.goto(path);
    await expect(notFound(page), path).toBeVisible();
    await expect(page.getByText("Check the address, or go back.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to Projects" })).toHaveAttribute(
      "href",
      "/portal/projects",
    );
    await expect(page.getByRole("banner")).toContainText("Brightlane Studio");
    const content = await page.content();
    for (const hidden of ["Own internal", "GreenLeaf", "Neha Iyer"]) {
      expect(content, `${path} ${hidden}`).not.toContain(hidden);
    }
    seen.push(await page.locator("main").innerText());
  }
  // The same words for every reason: nothing hints that a task exists.
  expect(new Set(seen).size).toBe(1);
  await shot(page, "S33", "task-not-found");

  // The task's page needs a client user; the team goes to its own pages.
  await openAs(page, a.admin, "/home");
  await page.goto(`/portal/tasks/${own}`);
  await expect(page).toHaveURL(/\/home$/);
  await page.context().clearCookies();
  await page.goto(`/portal/tasks/${own}`);
  await expect(page).toHaveURL(/\/sign-in/);
});

// Acceptance criterion 3, and states 14, 16 to 21.
test("a client's comment is Shared, visible to the team, and checked before it is sent", async ({
  page,
  browser,
}) => {
  const a = await agency();
  const key = await homepageTask(a);
  await openAs(page, a.anita, `/portal/tasks/${key}`);
  await expect(comment(page)).toHaveCount(3);
  const heading2 = panel(page, "Comments").getByRole("heading", { level: 2 });

  // State 14: ready.
  await expect(field(page)).toHaveValue("");
  await expect(field(page)).toHaveAttribute("placeholder", "Write your comment");
  await expect(composer(page)).toContainText(
    "Plain text only. Brightlane Studio and your colleagues can read it. You cannot edit or delete a comment after posting.",
  );
  await expect(composer(page).getByRole("radio")).toHaveCount(0);
  await shot(page, "S33", "comment-ready");

  // State 18: nothing written, or only spaces.
  await button(page, "Post comment").click();
  await expect(composer(page).locator(".error-text")).toHaveText(
    "Write a comment before posting.",
  );
  await expect(field(page)).toHaveAttribute("aria-invalid", "true");
  await shot(page, "S33", "comment-empty");
  await field(page).fill("   \n  ");
  await button(page, "Post comment").click();
  await expect(composer(page).locator(".error-text")).toHaveText(
    "Write a comment before posting.",
  );
  await field(page).fill("x");
  await expect(composer(page).locator(".error-text")).toHaveCount(0);
  await expect(field(page)).not.toHaveAttribute("aria-invalid", "true");

  // State 19: over 5,000 characters, the same limit as the team's.
  await field(page).fill("x".repeat(5_001));
  await button(page, "Post comment").click();
  await expect(composer(page).locator(".error-text")).toHaveText(
    "Comments can be up to 5,000 characters. Yours is 5,001. Shorten it to post.",
  );
  await shot(page, "S33", "comment-too-long");
  expect(
    await query("SELECT 1 FROM comments WHERE workspace_id = $1 AND author_id = $2 AND body LIKE 'xxxx%'", [
      a.admin.workspaceId,
      a.anita.membershipId,
    ]),
  ).toEqual([]);
  await field(page).fill("x".repeat(5_000));
  await button(page, "Post comment").click();
  await expect(comment(page)).toHaveCount(4);
  await expect(heading2).toHaveText("Comments 4");

  // State 16: plain text; an @name is only text.
  const text =
    "Thanks both. Can we also add the new Saturday hours to the footer? @Maya <b>please</b> confirm.";
  await field(page).fill(text);
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await shot(page, "S33", "comment-typing");

  // State 20: a failed post keeps the text.
  const restore = await breakServerCalls(page);
  await button(page, "Post comment").click();
  await expect(page.locator("main .alert-danger")).toHaveText(
    "We could not post your comment. Your text is still here. Try again.",
  );
  await expect(field(page)).toHaveValue(text);
  await shot(page, "S33", "comment-failed");
  await restore();

  // State 17: saving, with the text kept and read only.
  const release = await holdServerCalls(page);
  await button(page, "Post comment").click();
  await expect(button(page, "Posting...")).toBeDisabled();
  await expect(field(page)).toHaveAttribute("readonly", "");
  await expect(field(page)).toHaveValue(text);
  await expect(page.locator("main .alert-danger")).toHaveCount(0);
  await expect(composer(page).getByRole("status")).toHaveText("Posting your comment");
  await shot(page, "S33", "comment-saving");
  release();

  // State 21: in the thread, as theirs, with a confirmation.
  await expect(panel(page, "Comments").getByRole("status")).toHaveText(
    "Comment posted. Brightlane Studio can see it.",
  );
  await expect(heading2).toHaveText("Comments 5");
  await expect(comment(page)).toHaveCount(5);
  await expect(comment(page).last().locator("p")).toHaveText(text);
  await expect(comment(page).last().locator(".by")).toContainText("Anita Rao");
  await expect(comment(page).last().locator(".badge")).toHaveText("You");
  await expect(comment(page).last()).toHaveClass(/mine/);
  await expect(field(page)).toHaveValue("");
  await shot(page, "S33", "comment-posted");
  // Typing again clears the confirmation.
  await field(page).fill("more");
  await expect(panel(page, "Comments").getByRole("status")).toHaveCount(0);

  // Stored as Shared under her name, and nothing else changed.
  const stored = await query<{ visibility: string; author_id: string }>(
    "SELECT visibility, author_id FROM comments WHERE workspace_id = $1 AND body = $2",
    [a.admin.workspaceId, text],
  );
  expect(stored).toEqual([
    { visibility: "SHARED", author_id: a.anita.membershipId },
  ]);
  // The text is not repeated in the task's history.
  expect(
    await query(
      "SELECT 1 FROM activity_entries WHERE workspace_id = $1 AND (old_value LIKE $2 OR new_value LIKE $2)",
      [a.admin.workspaceId, "%Saturday%"],
    ),
  ).toEqual([]);

  // After a reload it is still there; her colleague reads it as someone else's.
  await page.reload();
  await expect(comment(page)).toHaveCount(5);
  const colleague = await browser.newContext({
    baseURL: test.info().project.use.baseURL!,
    viewport: test.info().project.use.viewport,
  });
  const karanPage = await colleague.newPage();
  await openAs(karanPage, a.karan, `/portal/tasks/${key}`);
  await expect(comment(karanPage)).toHaveCount(5);
  await expect(comment(karanPage).last().locator(".badge")).toHaveText("Acme Retail");
  await expect(comment(karanPage).last()).not.toHaveClass(/mine/);
  // Karan's own earlier comment is marked as his, not hers.
  await expect(comment(karanPage).locator(".badge")).toHaveText([
    "Brightlane Studio",
    "Acme Retail",
    "You",
    "Acme Retail",
    "Acme Retail",
  ]);

  // The team reads it with the others, as Shared.
  const staff = await browser.newContext({
    baseURL: test.info().project.use.baseURL!,
    viewport: test.info().project.use.viewport,
  });
  const adminPage = await staff.newPage();
  await openAs(adminPage, a.admin, `/tasks/${key}`);
  const row = adminPage.locator("li.comment").filter({ hasText: "Saturday hours" });
  await expect(row).toContainText("Anita Rao");
  await expect(row.locator(".badge")).toHaveText("Shared");
});

// Forged writes: the portal's own call, replayed in other people's names.
test("a client's comment call is refused for anyone it was not made for", async ({
  page,
}) => {
  const a = await agency();
  const { admin, neha, acme, greenleaf } = a;
  const key = await homepageTask(a);
  const [internal, theirs] = await addTasks(admin, [
    { title: "Own internal", owner: neha, clientId: acme },
    { title: "GreenLeaf shared", owner: neha, clientId: greenleaf, visibility: "SHARED" },
  ]);
  const count = async () =>
    (await query<{ n: string }>("SELECT count(*)::text AS n FROM comments WHERE workspace_id = $1", [admin.workspaceId]))[0].n;
  await openAs(page, a.anita, `/portal/tasks/${key}`);
  await field(page).fill("Forged");
  const post = await captureCall(page, "Post comment");
  const before = await count();

  const call = async (user: typeof a.anita, task: string, screen = user.membershipId) => {
    await signIn(page, user);
    const reply = await post(page.request, [screen, task, { body: "Forged" }]);
    return reply.text();
  };
  // Her own company's Internal task, and another company's Shared one.
  expect(await call(a.anita, internal)).toContain('"status":"denied"');
  expect(await call(a.anita, theirs)).toContain('"status":"denied"');
  // Another company's user on her task; the team through the portal's call.
  expect(await call(a.gita, key)).toContain('"status":"denied"');
  expect(await call(a.admin, key)).toContain('"status":"denied"');
  expect(await call(a.neha, key)).toContain('"status":"denied"');
  // A page rendered for someone else is told to reload, not served.
  expect(await call(a.anita, key, a.karan.membershipId)).toContain('"status":"stale"');
  expect(await count()).toBe(before);

  // Hers on her own task works, and is Shared whatever the page said.
  expect(await call(a.anita, key)).toContain('"status":"ok"');
  expect(await count()).toBe(String(Number(before) + 1));
});

// States 22, 23 and 24, and 45 and 46.
test("the task page shows loading, and what it cannot load while the rest stays", async ({
  page,
}) => {
  const a = await agency();
  const { admin } = a;
  const key = await homepageTask(a);
  const [other] = await addTasks(admin, [
    { title: "Second task", owner: a.neha, clientId: a.acme, visibility: "SHARED" },
  ]);
  const stamp = (table: string, column: string, value: string, where: string) =>
    query(`UPDATE ${table} SET ${column} = ${value} WHERE workspace_id = $1 AND ${where}`, [
      admin.workspaceId,
    ]);

  // State 23: the skeleton while the task loads.
  await openAs(page, a.anita, "/portal/projects");
  const release = await holdNavigation(page, `/portal/tasks/${other}`);
  await page.getByRole("link", { name: "Second task" }).click();
  await expect(status(page)).toHaveText("Loading the task...");
  await expect(page.locator("main p.crumb a")).toHaveText("Projects");
  await shot(page, "S33", "task-loading");
  release();
  await expect(heading(page, "Second task")).toBeVisible();
  await page.unrouteAll({ behavior: "wait" });

  // State 46: the versions fail, the rest shows, Try again reloads the page.
  // (A link the app cannot read breaks only this panel.)
  const asLink = (url: string) =>
    query(
      `UPDATE deliverables SET kind = 'LINK', url = $2, file_name = NULL,
         size = NULL, storage_key = NULL
       WHERE workspace_id = $1 AND version = 1
         AND task_id = (SELECT id FROM tasks WHERE workspace_id = $1 AND number = $3)`,
      [admin.workspaceId, url, Number(key.slice(2))],
    );
  await asLink("https://");
  await page.goto(`/portal/tasks/${key}`);
  await expect(heading(page, "Homepage design, round 2")).toBeVisible();
  await expect(panel(page, "Deliverable").getByRole("alert")).toHaveText(
    "We could not load the versions. Please try again.",
  );
  await expect(comment(page)).toHaveCount(3);
  await shot(page, "S33", "versions-error");
  await asLink("https://example.com/proof");
  await panel(page, "Deliverable").getByRole("button", { name: "Try again" }).click();
  await expect(versionTitles(page)).toHaveText(["Version 1 (current)"]);

  // State 24: the task itself cannot load.
  await stamp("tasks", "due_date", "'infinity'", `number = ${Number(key.slice(2))}`);
  await page.goto(`/portal/tasks/${key}`);
  await expect(page.getByText("We could not load this task.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Projects" }).first()).toBeVisible();
  await expect(page.locator("main")).not.toContainText("Error:");
  await shot(page, "S33", "task-error");
  await stamp("tasks", "due_date", "NULL", `number = ${Number(key.slice(2))}`);
  await button(page, "Try again").click();
  await expect(heading(page, "Homepage design, round 2")).toBeVisible();
});

// Earlier comments are fetched on request, and only the Shared ones.
test("a long thread shows the newest comments and loads the earlier ones", async ({
  page,
}) => {
  const a = await agency();
  const { admin, neha, acme } = a;
  const [key] = await addTasks(admin, [
    { title: "Chatty task", owner: neha, clientId: acme, visibility: "SHARED" },
  ]);
  for (let n = 1; n <= 53; n++) {
    await addComment(admin, key, admin, `Shared note ${n}`, "SHARED", `2026-12-01T10:${String(n).padStart(2, "0")}:00Z`);
  }
  await addComment(admin, key, neha, "Internal aside", "INTERNAL", "2026-12-02T10:00:00Z");
  await openAs(page, a.anita, `/portal/tasks/${key}`);
  await expect(panel(page, "Comments").getByRole("heading", { level: 2 })).toHaveText(
    "Comments 53",
  );
  await expect(comment(page)).toHaveCount(50);
  await expect(comment(page).first().locator("p")).toHaveText("Shared note 4");

  // State 22 (loading more fails): the thread and the box stay, Try again works.
  const restore = await breakServerCalls(page);
  await button(page, "Show 3 earlier comments").click();
  await expect(panel(page, "Comments").getByRole("alert")).toHaveText(
    "We could not load the comments.",
  );
  await expect(comment(page)).toHaveCount(50);
  await expect(composer(page)).toBeVisible();
  await expect(panel(page, "Description")).toBeVisible();
  await shot(page, "S33", "comments-error");
  await restore();
  await button(page, "Try again").click();
  await expect(panel(page, "Comments").getByRole("alert")).toHaveCount(0);
  await expect(comment(page)).toHaveCount(53);
  await page.reload();
  await expect(comment(page)).toHaveCount(50);
  await button(page, "Show 3 earlier comments").click();
  await expect(comment(page)).toHaveCount(53);
  await expect(comment(page).first().locator("p")).toHaveText("Shared note 1");
  await expect(comment(page).last().locator("p")).toHaveText("Shared note 53");
  await expect(page.getByText("Internal aside")).toHaveCount(0);
  await expect(button(page, "Show 3 earlier comments")).toHaveCount(0);
});

/** A task with versions as the S34 mockup draws them, for a client user. */
async function versioned(
  a: Agency,
  project: string,
  title: string,
  steps: (
    add: (v: number, of: string, shared: string | null) => Promise<string>,
    key: string,
  ) => Promise<void>,
  status = "In progress",
) {
  const { admin, neha, acme } = a;
  const [key] = await addTasks(admin, [
    { title, owner: neha, clientId: acme, projectId: project, visibility: "SHARED", status },
  ]);
  await steps(
    (version, of, shared) =>
      addVersion(admin, key, {
        version,
        of,
        by: neha,
        added: "2026-12-03T10:00:00Z",
        ...(shared ? { shared } : {}),
      }),
    key,
  );
  return key;
}

// S34 mockup states 38 to 43 and 47.
test("the version history shows the shared versions, newest first, with each decision", async ({
  page,
}) => {
  const a = await agency();
  const { admin, neha, anita, karan } = a;
  const diwali = await addProject(admin, a.acme, "Diwali campaign");
  const decided = (by: typeof anita) => ({
    requestedBy: admin,
    requested: "2026-12-08T11:30:00Z",
    decidedBy: by,
  });

  // State 38: changes requested; version 3 was never shared and is not there.
  const changes = await versioned(a, diwali, "Festive sale banner set", async (add, key) => {
    const one = await add(1, "festive-banners-v1.pdf", "2026-12-04T11:00:00Z");
    const two = await add(2, "festive-banners-v2.pdf", "2026-12-08T11:30:00Z");
    await add(3, "INTERNAL-DRAFT-v3.pdf", null);
    await addApproval(admin, key, one, { status: "SUPERSEDED", requestedBy: admin, requested: "2026-12-04T11:00:00Z", supersededByVersion: 2 });
    await addApproval(admin, key, two, {
      status: "CHANGES_REQUESTED",
      ...decided(anita),
      decided: "2026-12-08T16:20:00Z",
      note: "The headline is too small.\nUse the green from our brand guide.",
    });
  }, "Waiting for client");
  await openAs(page, anita, `/portal/tasks/${changes}`);
  await expect(panel(page, "Deliverable").getByRole("heading", { level: 2 })).toHaveText(
    "Deliverable 2 versions",
  );
  await expect(versionTitles(page)).toHaveText(["Version 2 (current)", "Version 1"]);
  await expect(versions(page).first()).toHaveClass(/is-current/);
  await expect(versions(page).locator(".vfile")).toHaveText([
    "festive-banners-v2.pdf",
    "festive-banners-v1.pdf",
  ]);
  await expect(versions(page).first().locator(".vmeta")).toHaveText(
    "PDF, 4.2 MB. Shared by Neha Iyer on 8 Dec 2026, 11:30 UTC.",
  );
  await expect(versions(page).first().locator(".decision")).toHaveClass(/changes/);
  await expect(versions(page).first().locator(".tag")).toHaveText(
    "Changes requested by Anita Rao (you), 8 Dec 2026, 16:20 UTC",
  );
  await expect(versions(page).first().locator("blockquote")).toHaveText(
    "The headline is too small.\nUse the green from our brand guide.",
  );
  await expect(versions(page).nth(1).locator(".decision")).toHaveClass(/superseded/);
  await expect(versions(page).nth(1).locator(".tag")).toHaveText("Superseded by version 2");
  // Client wording: nothing internal, no staff address, nothing to change.
  const content = await page.content();
  for (const hidden of ["INTERNAL-DRAFT", "Internal only", "Added by", "@brightlane.in", "Remove", "Add new version"]) {
    expect(content, hidden).not.toContain(hidden);
  }
  await expect(panel(page, "Deliverable").getByRole("button")).toHaveCount(0);
  await shot(page, "S33", "versions-changes");

  // State 39: a pending request on a link, the older one superseded.
  const pending = await versioned(a, diwali, "Festive sale banner set 2", async (add, key) => {
    const one = await add(1, "festive-banners-v1.pdf", "2026-12-04T11:00:00Z");
    const two = await add(2, "festive-banners-v2.pdf", "2026-12-08T11:30:00Z");
    const three = await add(3, "https://www.figma.com/file/8Qk2/festive-sale-banners", "2026-12-09T09:55:00Z");
    await addApproval(admin, key, one, { status: "APPROVED", ...decided(anita), decided: "2026-12-05T12:15:00Z" });
    await addApproval(admin, key, two, { status: "SUPERSEDED", requestedBy: admin, requested: "2026-12-08T11:30:00Z", supersededByVersion: 3 });
    await addApproval(admin, key, three, { status: "PENDING", requestedBy: admin, requested: "2026-12-09T09:55:00Z" });
  }, "In progress");
  await page.goto(`/portal/tasks/${pending}`);
  await expect(versionTitles(page)).toHaveText(["Version 3 (current)", "Version 2", "Version 1"]);
  const awaiting = versions(page).first().locator(".decision");
  await expect(awaiting).toHaveClass(/pending/);
  await expect(awaiting.locator("p")).toHaveText("Awaiting your approval.Sent 9 Dec 2026, 09:55 UTC");
  await expect(awaiting.getByRole("link", { name: "Review and decide" })).toHaveAttribute(
    "href",
    "/portal/approvals",
  );
  await expect(versions(page).first().locator(".vfile a")).toHaveAttribute("target", "_blank");
  await expect(versions(page).first().locator(".vmeta")).toHaveText(
    "Link on www.figma.com. Opens in a new tab. Shared by Neha Iyer on 9 Dec 2026, 09:55 UTC.",
  );
  await expect(versions(page).nth(1).locator(".tag")).toHaveText("Superseded by version 3");
  await expect(versions(page).nth(2).locator(".tag")).toHaveText(
    "Approved by Anita Rao (you), 5 Dec 2026, 12:15 UTC",
  );
  await shot(page, "S33", "versions-pending");

  // State 40: approved by her, after changes were asked for.
  const approved = await versioned(a, diwali, "Festive sale banner set 3", async (add, key) => {
    const two = await add(2, "festive-banners-v2.pdf", "2026-12-08T11:30:00Z");
    const three = await add(3, "https://www.figma.com/file/8Qk2/festive-sale-banners", "2026-12-09T09:58:00Z");
    await addApproval(admin, key, two, { status: "CHANGES_REQUESTED", ...decided(anita), decided: "2026-12-08T16:20:00Z", note: "Bigger headline" });
    await addApproval(admin, key, three, { status: "APPROVED", ...decided(anita), decided: "2026-12-09T10:05:00Z" });
  }, "Completed");
  await page.goto(`/portal/tasks/${approved}`);
  await expect(versions(page).first().locator(".tag")).toHaveText(
    "Approved by Anita Rao (you), 9 Dec 2026, 10:05 UTC",
  );
  await expect(versions(page).first().locator(".decision")).toHaveClass(/approved/);
  await expect(versions(page).nth(1).locator(".tag")).toHaveText(
    "Changes requested by Anita Rao (you), 8 Dec 2026, 16:20 UTC",
  );
  await shot(page, "S33", "versions-approved");

  // State 41: a colleague decided; only their name, never (you).
  const colleague = await versioned(a, diwali, "Festive sale banner set 4", async (add, key) => {
    const three = await add(1, "https://www.figma.com/file/8Qk2/festive-sale-banners", "2026-12-09T09:58:00Z");
    await addApproval(admin, key, three, { status: "APPROVED", ...decided(karan), decided: "2026-12-09T10:05:00Z" });
  }, "Completed");
  await page.goto(`/portal/tasks/${colleague}`);
  await expect(panel(page, "Deliverable").getByRole("heading", { level: 2 })).toHaveText(
    "Deliverable 1 version",
  );
  await expect(versions(page).first().locator(".tag")).toHaveText(
    "Approved by Karan Malhotra, 9 Dec 2026, 10:05 UTC",
  );
  await shot(page, "S33", "versions-colleague");

  // State 42: a gap in the numbering; nothing is said about version 3.
  const gap = await versioned(a, diwali, "Festive sale banner set 5", async (add, key) => {
    const one = await add(1, "festive-banners-v1.pdf", "2026-12-04T11:00:00Z");
    const two = await add(2, "festive-banners-v2.pdf", "2026-12-08T11:30:00Z");
    await add(3, "INTERNAL-DRAFT-v3.pdf", null);
    const four = await add(4, "festive-banners-v4.pdf", "2026-12-10T09:00:00Z");
    await addApproval(admin, key, one, { status: "SUPERSEDED", requestedBy: admin, requested: "2026-12-04T11:00:00Z", supersededByVersion: 2 });
    await addApproval(admin, key, two, { status: "CHANGES_REQUESTED", ...decided(anita), decided: "2026-12-08T16:20:00Z", note: "Bigger headline" });
    await addApproval(admin, key, four, { status: "PENDING", requestedBy: admin, requested: "2026-12-10T09:00:00Z" });
  });
  await page.goto(`/portal/tasks/${gap}`);
  await expect(panel(page, "Deliverable").getByRole("heading", { level: 2 })).toHaveText(
    "Deliverable 3 versions",
  );
  await expect(versionTitles(page)).toHaveText(["Version 4 (current)", "Version 2", "Version 1"]);
  await expect(page.locator("main")).not.toContainText("Version 3");
  await expect(page.locator("main")).not.toContainText("INTERNAL-DRAFT");
  await shot(page, "S33", "versions-gap");

  // State 43: one shared version and no decision line at all.
  const single = await versioned(a, diwali, "Festive sale banner set 6", async (add) => {
    await add(1, "festive-banners-v1.pdf", "2026-12-04T11:00:00Z");
  });
  await page.goto(`/portal/tasks/${single}`);
  await expect(versionTitles(page)).toHaveText(["Version 1 (current)"]);
  await expect(page.locator("main .decision")).toHaveCount(0);
  await expect(panel(page, "Deliverable").getByRole("heading", { level: 2 })).toHaveText(
    "Deliverable 1 version",
  );
  await shot(page, "S33", "versions-single");

  // State 44: only internal versions exist, and they are neither shown nor counted.
  const none = await versioned(a, diwali, "Festive sale banner set 7", async (add) => {
    await add(1, "INTERNAL-DRAFT-v1.pdf", null);
  });
  await page.goto(`/portal/tasks/${none}`);
  await expect(panel(page, "Deliverable").locator("p")).toHaveText(
    "Nothing has been shared on this task yet.",
  );
  await expect(panel(page, "Deliverable").getByRole("heading", { level: 2 })).toHaveText("Deliverable");
  await expect(page.locator("main")).not.toContainText("INTERNAL-DRAFT");
  await shot(page, "S33", "versions-none");

  // State 47: long file names, addresses and names wrap.
  const long = await versioned(a, diwali, "Festive sale banner set 8", async (add, key) => {
    const one = await add(1, "FestiveSaleBanners_FINAL_final_v3_approved_by_client_for_print_and_web_AcmeRetail_Diwali2026_0912_REVISED_with_bleed_marks.pdf", "2026-12-04T11:00:00Z");
    const two = await add(2, "https://www.figma.com/file/8Qk2Zt9Xw0LmNpRsTuVwXyZ/Acme-Retail-Festive-Sale-Banners-Final-Round-Three-For-Print-And-Web?node-id=1204%3A5567&t=aBcDeFgHiJkLmNoP-1", "2026-12-08T11:30:00Z");
    await addApproval(admin, key, one, { status: "SUPERSEDED", requestedBy: admin, requested: "2026-12-04T11:00:00Z", supersededByVersion: 2 });
    await addApproval(admin, key, two, { status: "CHANGES_REQUESTED", ...decided(karan), decided: "2026-12-08T16:20:00Z", note: "PleaseChangeTheHeadlineToTheApprovedWordingFromTheBrandGuideAndResendBeforeTheFridayPrintDeadlineThankYou" });
  }, "Waiting for client");
  await page.goto(`/portal/tasks/${long}`);
  await expect(versionTitles(page)).toHaveText(["Version 2 (current)", "Version 1"]);
  await shot(page, "S33", "versions-long");
  void neha;
});
