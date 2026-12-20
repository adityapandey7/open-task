// E09 S75: map the columns of an uploaded file and preview it. One test per
// acceptance criterion plus every state of the mockup, each captured to
// e2e/__screenshots__/S75-<project>-<state>.png. Files are uploaded through the
// real route; what was stored is read back from the database.
import { randomBytes } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createSession, query } from "./auth-db";
import {
  addClient,
  addMember,
  addProject,
  holdNavigation,
  newAdmin,
  openAs,
  prefetched,
  shot,
  signIn,
  type Member,
} from "./client-work-db";
import { breakServerCalls, button, holdServerCalls, isNarrow } from "./helpers";

const hex = () => randomBytes(8).toString("hex");
const MAP = "/settings/import/map";

// Only the step on screen: the one just left can stay in the document, hidden.
const root = (page: Page) => page.locator("main .imp:visible");
const title = (page: Page) =>
  page.getByRole("heading", { level: 1, name: "Map columns and preview" });
const field = (page: Page, header: string) =>
  root(page).getByRole("combobox", { name: `Field for ${header}`, exact: true });
const alert = (page: Page) => root(page).getByRole("alert");
const note = (page: Page, text: string) =>
  root(page).getByRole("status").filter({ hasText: text });
const tile = (page: Page, label: string) =>
  root(page).locator(".imp-sum").filter({ hasText: label });
const cont = (page: Page) => root(page).locator(".imp-bottom .btn-primary");
const chip = (page: Page, name: string) =>
  root(page).getByRole("button", { name, exact: true });

/** One row of the preview, as a table row or, on a phone, as a card. */
const previewRow = (page: Page, n: number) =>
  isNarrow(page)
    ? root(page).locator(".imp-rcard").filter({ hasText: new RegExp(`^Row ${n}:`) })
    : root(page)
        .getByRole("region", { name: "Preview of resulting tasks" })
        .locator("tbody tr")
        .filter({ has: page.locator("td.rn", { hasText: new RegExp(`^${n}$`) }) });

const HEAD = "Task,Client,Project,Assignee,Status,Due date,Priority,Tags,Notes";
const GOOD = [
  'Draft Q1 newsletter,Northwind Foods,Email,Neha Iyer,In progress,2027-01-15,High,"email, q1",Send after approval',
  "Refresh landing page hero,Bluebird Dental,Website,Neha Iyer,Not started,2027-01-22,Medium,web,",
  "Quarterly analytics report,Northwind Foods,Email,Karan Mehta,Not started,2027-01-31,Medium,,",
  "Plan April newsletter,Northwind Foods,,Neha Iyer,Not started,2027-02-20,Medium,,",
];

const csv = (...lines: string[]) => Buffer.from(lines.join("\r\n") + "\r\n");

async function seed() {
  const admin = await newAdmin();
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const karan = await addMember(admin, "Karan Mehta", "MANAGER");
  const north = await addClient(admin, "Northwind Foods", [karan]);
  const blue = await addClient(admin, "Bluebird Dental", [karan]);
  await addClient(admin, "Lumen Cycles");
  await addClient(admin, "Harbor & Pine");
  await addProject(admin, north, "Email");
  await addProject(admin, blue, "Website");
  return { admin, neha, karan };
}

/** Uploads through the route the page uses, as `who`; the batch id. */
async function upload(request: APIRequestContext, who: Member, body: Buffer, name = "client-tasks-q1.csv") {
  const baseURL = test.info().project.use.baseURL!;
  const session = await createSession(who.userId, baseURL);
  const response = await request.post("/api/import/upload", {
    headers: {
      cookie: `${session.name}=${session.value}`,
      origin: baseURL,
      "x-screen": who.membershipId,
      "x-file-name": encodeURIComponent(name),
      "content-type": "application/octet-stream",
    },
    data: body,
  });
  const answer = await response.json();
  expect(answer.status).toBe("ok");
  return answer.summary.batchId as string;
}

async function openMap(page: Page, who: Member, batch: string) {
  await openAs(page, who, `${MAP}?batch=${batch}`);
  await expect(title(page)).toBeVisible();
}

interface Stored {
  status: string;
  mapping: string[];
  date_order: string | null;
  fixes: string[];
}
const stored = async (batch: string) =>
  (await query<Stored>("SELECT status, mapping, date_order, fixes FROM import_batches WHERE id = $1", [batch]))[0];
const storedRows = (batch: string) =>
  query<{ row_number: number; status: string; reason: string | null; task_id: string | null }>(
    "SELECT row_number, status, reason, task_id FROM import_rows WHERE batch_id = $1 ORDER BY row_number",
    [batch],
  );
const taskCount = async (workspaceId: string) =>
  Number((await query<{ n: string }>("SELECT count(*)::text n FROM tasks WHERE workspace_id = $1", [workspaceId]))[0].n);

// ---- Criterion 1: headers mapped to task fields give a preview of tasks ----

test("the columns are matched from their names, and a preview shows the tasks they make", async ({
  page,
  request,
}) => {
  const { admin } = await seed();
  const batch = await upload(
    request,
    admin,
    csv(HEAD, ...GOOD, "Update team page,Bluebird Dental,Website,Neha Iyer,Completed,2026-12-01,Critical,,"),
  );
  await openMap(page, admin, batch);
  await expect(root(page).getByText("Step 2 of 3", { exact: false })).toBeVisible();
  await expect(root(page).locator(".imp-steps li.cur")).toContainText("Map columns and preview");
  await expect(root(page).locator(".imp-steps li.done")).toContainText("Upload file");
  await expect(root(page).locator(".imp-file")).toContainText("client-tasks-q1.csv");
  await expect(root(page).locator(".imp-file")).toContainText("5 rows \u00b7 9 columns");

  const expected: [string, string, string][] = [
    ["Task", "title", "Matched by name"],
    ["Client", "client", "Matched by name"],
    ["Project", "project", "Matched by name"],
    ["Assignee", "owner", "Matched: Assignee is the Owner"],
    ["Status", "status", "Matched by name"],
    ["Due date", "dueDate", "Matched by name"],
    ["Priority", "priority", "Matched by name"],
    ["Tags", "tags", "Split on commas"],
    ["Notes", "", "Not matched. Pick a field to bring it in."],
  ];
  for (const [index, [header, value, text]] of expected.entries()) {
    await expect(field(page, header)).toHaveValue(value);
    await expect(root(page).locator(".imp-maprow").nth(index)).toContainText(text);
  }
  await expect(root(page).locator(".imp-maprow").first()).toContainText("e.g. Draft Q1 newsletter");

  await expect(tile(page, "rows read")).toContainText("5");
  await expect(tile(page, "ready to import")).toContainText("5");
  await expect(tile(page, "flagged, will be skipped")).toContainText("0");
  await expect(tile(page, "warnings, still imported")).toContainText("1");
  await expect(previewRow(page, 1)).toContainText("Draft Q1 newsletter");
  await expect(previewRow(page, 1)).toContainText("Northwind Foods");
  await expect(previewRow(page, 1)).toContainText("Email");
  await expect(previewRow(page, 1)).toContainText("Neha Iyer");
  await expect(previewRow(page, 1)).toContainText("In progress");
  await expect(previewRow(page, 1)).toContainText("15 Jan 2027");
  await expect(previewRow(page, 1)).toContainText("High");
  await expect(previewRow(page, 5)).toContainText('Priority "Critical" is not recognised, so Medium is used.');
  await expect(root(page)).toContainText("Showing 1 to 5 of 5 rows.");
  await expect(cont(page)).toHaveText(/Continue with 5 rows/);
  await expect(root(page)).toContainText("Nothing is created until you confirm on the next step.");
  await shot(page, "S75", "default");

  // A column set to a field changes the table, and one set to nothing leaves it.
  await field(page, "Notes").selectOption("description");
  await expect(root(page).locator(".imp-maprow").last()).toContainText("Your choice");
  if (!isNarrow(page)) {
    await expect(root(page).getByRole("columnheader", { name: "Description" })).toBeVisible();
    await expect(previewRow(page, 1)).toContainText("Send after approval");
  }
  await field(page, "Tags").selectOption("");
  await expect(root(page).locator(".imp-maprow").nth(7)).toContainText("Not imported.");
  if (!isNarrow(page)) {
    await expect(root(page).getByRole("columnheader", { name: "Tags" })).toHaveCount(0);
  }
  // Nothing was created or kept by looking.
  expect((await stored(batch)).status).toBe("UPLOADED");
  expect(await taskCount(admin.workspaceId)).toBe(0);
});

test("Continue to mapping on the upload page leads here, with the loading screen on the way", async ({
  page,
}) => {
  const { admin } = await seed();
  await openAs(page, admin, "/settings/import");
  const prefetch = prefetched(page, MAP);
  await page
    .locator('main input[type="file"]')
    .setInputFiles({ name: "client-tasks-q1.csv", mimeType: "text/csv", buffer: csv(HEAD, ...GOOD) });
  await expect(root(page).getByRole("link", { name: "Continue to mapping" })).toBeVisible();
  // A link is prefetched once it is in view; on a phone it starts below the fold.
  await root(page).getByRole("link", { name: "Continue to mapping" }).scrollIntoViewIfNeeded();
  await prefetch;
  const release = await holdNavigation(page, MAP);
  await root(page).getByRole("link", { name: "Continue to mapping" }).click();
  // The page being left is still there while the next one's shell shows.
  const busy = page.locator('main .imp[aria-busy="true"]');
  await expect(busy).toBeVisible();
  await expect(title(page)).toBeVisible();
  await expect(busy.locator(".imp-steps li.cur")).toContainText("Map columns and preview");
  await expect(busy.getByRole("status").filter({ hasText: "Reading the columns..." })).toBeAttached();
  await expect(busy.getByRole("combobox")).toHaveCount(0);
  await shot(page, "S75", "loading");
  release();
  await expect(field(page, "Task")).toBeVisible();
  await expect(page).toHaveURL(/\/settings\/import\/map\?batch=/);
});

test("the Continue link of step 1 is a real link to this batch", async ({ page }) => {
  const { admin } = await seed();
  await openAs(page, admin, "/settings/import");
  await page
    .locator('main input[type="file"]')
    .setInputFiles({ name: "a.csv", mimeType: "text/csv", buffer: csv("Task", `A ${hex()}`) });
  const link = root(page).getByRole("link", { name: "Continue to mapping" });
  await expect(link).toHaveAttribute("href", /^\/settings\/import\/map\?batch=[0-9a-f-]{36}$/);
});

// ---- Criterion 2: unknown clients, people, statuses and bad dates are flagged ----

const FLAGGED = [
  HEAD,
  GOOD[0],
  "Refresh pricing page,Bluebrd Dental,Website,Neha Iyer,Not started,2027-01-22,Medium,,",
  "Audit ad spend,Lumen Cycles,,Sam Okafor,In progress,2027-02-05,High,,",
  "Client call notes,Harbor & Pine,,Neha Iyer,Pending review,2027-01-31,Low,,",
  "Book studio,Lumen Cycles,,Neha Iyer,Not started,31/02/2027,Medium,,",
  "Update team page,Bluebird Dental,Website,Neha Iyer,Completed,2026-12-01,Critical,,",
  "Fix pricing footer,Bluebrd Dental,Website,Neha Iyer,Not started,2027-01-25,Low,,",
];

test("rows with an unknown client, person or status or a bad date are flagged with the reason, and counted", async ({
  page,
  request,
}) => {
  const { admin } = await seed();
  const batch = await upload(request, admin, csv(...FLAGGED));
  await openMap(page, admin, batch);
  await expect(tile(page, "rows read")).toContainText("7");
  await expect(tile(page, "ready to import")).toContainText("2");
  await expect(tile(page, "flagged, will be skipped")).toContainText("5");
  await expect(tile(page, "warnings, still imported")).toContainText("1");
  await expect(note(page, "5 rows will be skipped.")).toContainText("import the 2 ready rows");
  await expect(previewRow(page, 1)).toContainText("Ready");
  await expect(previewRow(page, 2)).toContainText('Unknown client "Bluebrd Dental". Closest: Bluebird Dental.');
  await expect(previewRow(page, 3)).toContainText('Unknown person "Sam Okafor". Not a member of this workspace.');
  await expect(previewRow(page, 4)).toContainText('Unknown status "Pending review". Your statuses: Not started, In progress');
  await expect(previewRow(page, 5)).toContainText('Invalid date "31/02/2027". There is no 31 February.');
  await expect(previewRow(page, 6)).toContainText('Priority "Critical" is not recognised, so Medium is used. The row is still imported.');
  if (!isNarrow(page)) {
    // The cell that is wrong is outlined.
    await expect(previewRow(page, 2).locator("td.cellbad")).toHaveText("Bluebrd Dental");
    await expect(previewRow(page, 3).locator("td.cellbad")).toHaveText("Sam Okafor");
    await expect(previewRow(page, 4).locator("td.cellbad")).toHaveText("Pending review");
    await expect(previewRow(page, 5).locator("td.cellbad")).toHaveText("31/02/2027");
    await expect(previewRow(page, 6).locator("td.cellwarn")).toHaveText("Critical");
  }
  await expect(cont(page)).toHaveText(/Continue with 2 rows/);
  await shot(page, "S75", "flagged");
});

test("the Flagged filter narrows to the problem rows and groups the unknown values, and a value can be pointed at an existing one", async ({
  page,
  request,
}) => {
  const { admin } = await seed();
  const batch = await upload(request, admin, csv(...FLAGGED));
  await openMap(page, admin, batch);
  await expect(chip(page, "All 7")).toHaveAttribute("aria-pressed", "true");
  await chip(page, "Flagged 5").click();
  await expect(chip(page, "Flagged 5")).toHaveAttribute("aria-pressed", "true");
  await expect(root(page).getByText("Showing 1 to 5 of 5 rows.")).toBeVisible();
  await expect(previewRow(page, 1)).toHaveCount(0);
  const groups = root(page).getByRole("region", { name: "Unknown values" });
  await expect(groups.locator("tbody tr")).toHaveCount(3);
  const typo = groups.locator("tbody tr").filter({ hasText: "Bluebrd Dental" });
  await expect(typo).toContainText("Client");
  await expect(typo.locator("td.rn")).toHaveText("2");
  await expect(groups.locator("tbody tr").filter({ hasText: "Sam Okafor" })).toContainText("Person");
  await expect(groups.locator("tbody tr").filter({ hasText: "Pending review" })).toContainText("Status");
  await expect(root(page)).toContainText("It does not rename anything in your workspace.");
  await shot(page, "S75", "flagged-filter");

  // One choice fixes both rows that have the typo.
  await groups.getByRole("combobox", { name: "Use instead of Bluebrd Dental" }).selectOption({ label: "Bluebird Dental" });
  await expect(tile(page, "flagged, will be skipped")).toContainText("3");
  await expect(tile(page, "ready to import")).toContainText("4");
  await expect(previewRow(page, 2)).toHaveCount(0);
  await expect(previewRow(page, 7)).toHaveCount(0);
  const fixed = groups.locator("tbody tr").filter({ hasText: "bluebrd dental" });
  await expect(fixed).toContainText("fixed");
  // And it can be taken back.
  await fixed.getByRole("combobox").selectOption("");
  await expect(tile(page, "flagged, will be skipped")).toContainText("5");
  await expect(previewRow(page, 2)).toContainText("Unknown client");
  // Nothing in the workspace was renamed or made.
  expect(await taskCount(admin.workspaceId)).toBe(0);
});

test("a row without problems says Ready, and an all-valid file is green", async ({ page, request }) => {
  const { admin } = await seed();
  const batch = await upload(request, admin, csv(HEAD, ...GOOD));
  await openMap(page, admin, batch);
  await expect(tile(page, "ready to import")).toContainText("4");
  await expect(tile(page, "flagged, will be skipped")).toContainText("0");
  await expect(note(page, "All 4 rows are ready to import.")).toBeVisible();
  await expect(chip(page, "Flagged 0")).toHaveCount(0);
  await expect(cont(page)).toHaveText(/Continue with 4 rows/);
  await expect(cont(page)).not.toHaveAttribute("aria-disabled", "true");
  await shot(page, "S75", "all-valid");
});

test("when no row can be imported, Continue is unavailable and the commonest cause is named", async ({
  page,
  request,
}) => {
  const { admin } = await seed();
  const rows = Array.from({ length: 4 }, (_, i) => `Task ${i + 1},Outside Co ${i + 1}x,,,,,,,`);
  const batch = await upload(request, admin, csv(HEAD, ...rows));
  await openMap(page, admin, batch);
  await expect(tile(page, "ready to import")).toContainText("0");
  await expect(alert(page).filter({ hasText: "None of the 4 rows can be imported." })).toContainText(
    "The most common problem is an unknown client. Check that the Client column is mapped to Client",
  );
  await expect(cont(page)).toHaveAttribute("aria-disabled", "true");
  await expect(cont(page)).toHaveText(/^Continue/);
  await expect(root(page)).toContainText("Continue is unavailable because no row is ready.");
  // aria-disabled, not disabled: pressing it must do nothing.
  await cont(page).click({ force: true });
  expect((await stored(batch)).status).toBe("UPLOADED");
  await shot(page, "S75", "none-valid");
});

test("dates that read two ways ask for the order once, and the preview follows", async ({ page, request }) => {
  const { admin } = await seed();
  const batch = await upload(request, admin, csv("Task,Due date", `Call client ${hex()},03/04/2027`, `Send invoice ${hex()},2027-05-06`));
  await openMap(page, admin, batch);
  await expect(note(page, "Some dates can be read two ways.")).toContainText("03/04/2027 is 3 April or 4 March");
  const group = root(page).getByRole("group", { name: 'Date order in "Due date"' });
  await expect(group.getByRole("radio", { name: "Day / Month / Year (3 April 2027)" })).toBeChecked();
  await expect(group).toContainText("Example from your file: 03/04/2027 will be read as 3 Apr 2027.");
  await expect(previewRow(page, 1)).toContainText("03 Apr 2027");
  await shot(page, "S75", "date-format");
  await group.getByRole("radio", { name: "Month / Day / Year (March 4 2027)" }).check();
  await expect(group).toContainText("will be read as 4 Mar 2027.");
  await expect(previewRow(page, 1)).toContainText("04 Mar 2027");
  // The unambiguous date is untouched.
  await expect(previewRow(page, 2)).toContainText("06 May 2027");
  await cont(page).click();
  // Continue opens step 3 (S76).
  await expect(page).toHaveURL(new RegExp(`/settings/import/run\\?batch=${batch}$`));
  expect((await stored(batch)).date_order).toBe("mdy");
});

test("a file of more than 50 rows is shown in pages", async ({ page, request }) => {
  const { admin } = await seed();
  const rows = Array.from({ length: 120 }, (_, i) => `Task ${i + 1} ${hex()},Northwind Foods`);
  const batch = await upload(request, admin, csv("Task,Client", ...rows));
  await openMap(page, admin, batch);
  await expect(tile(page, "rows read")).toContainText("120");
  await expect(root(page)).toContainText("Showing 1 to 50 of 120 rows.");
  await expect(root(page)).toContainText("Page 1 of 3");
  await expect(button(page, "Previous page")).toBeDisabled();
  await expect(previewRow(page, 50)).toBeVisible();
  await expect(previewRow(page, 51)).toHaveCount(0);
  await shot(page, "S75", "paging");
  await button(page, "Next page").click();
  await expect(root(page)).toContainText("Showing 51 to 100 of 120 rows.");
  await expect(previewRow(page, 51)).toBeVisible();
  await expect(previewRow(page, 50)).toHaveCount(0);
  await button(page, "Next page").click();
  await expect(root(page)).toContainText("Showing 101 to 120 of 120 rows.");
  await expect(button(page, "Next page")).toBeDisabled();
  await button(page, "Previous page").click();
  await expect(root(page)).toContainText("Page 2 of 3");
});

test("while the rows are checked again the old result stays, dimmed, with a status line", async ({ page, request }) => {
  const { admin } = await seed();
  const batch = await upload(request, admin, csv(HEAD, ...GOOD));
  await openMap(page, admin, batch);
  const release = await holdServerCalls(page);
  await field(page, "Notes").selectOption("description");
  await expect(note(page, "Checking 4 rows against your clients, people and statuses...")).toBeVisible();
  await expect(root(page).locator(".imp-previewbox")).toHaveAttribute("data-checking", "true");
  await expect(tile(page, "rows read")).toContainText("4");
  await expect(cont(page)).toHaveAttribute("aria-disabled", "true");
  await shot(page, "S75", "validating");
  release();
  await expect(note(page, "Checking 4 rows")).toHaveCount(0);
  await expect(root(page).locator(".imp-previewbox")).not.toHaveAttribute("data-checking", "true");
});

// ---- Criterion 3: Title unmapped blocks Continue ----

test("with no column for Title, Continue is blocked, the row is marked and the preview is not shown", async ({
  page,
  request,
}) => {
  const { admin } = await seed();
  const batch = await upload(request, admin, csv("Thing,Client", `Draft ${hex()},Northwind Foods`));
  await openMap(page, admin, batch);
  await expect(field(page, "Thing")).toHaveValue("");
  await expect(alert(page).filter({ hasText: "Choose a column for Title." })).toContainText("Every task needs a title.");
  await expect(root(page).locator(".imp-maprow").first()).toContainText("Title must come from a column. Pick one.");
  await expect(field(page, "Thing")).toHaveAttribute("aria-invalid", "true");
  await expect(note(page, "The preview appears once Title is mapped")).toBeVisible();
  await expect(root(page).locator(".imp-sum")).toHaveCount(0);
  await expect(cont(page)).toHaveAttribute("aria-disabled", "true");
  await expect(root(page)).toContainText("Continue is unavailable until Title is mapped.");
  await shot(page, "S75", "title-unmapped");

  // Pressing it does nothing.
  await cont(page).click({ force: true });
  expect((await stored(batch)).status).toBe("UPLOADED");
  await expect(note(page, "Your mapping is saved.")).toHaveCount(0);

  // The error link goes to the field.
  await root(page).getByRole("link", { name: "Go to the Title field" }).click();
  await expect(field(page, "Thing")).toBeFocused();

  // Choosing a column brings the preview.
  await field(page, "Thing").selectOption("title");
  await expect(tile(page, "ready to import")).toContainText("1");
  await expect(alert(page).filter({ hasText: "Choose a column for Title." })).toHaveCount(0);
  await expect(cont(page)).not.toHaveAttribute("aria-disabled", "true");

  // And taking it away again blocks again.
  await field(page, "Thing").selectOption("");
  await expect(root(page).locator(".imp-sum")).toHaveCount(0);
  await expect(cont(page)).toHaveAttribute("aria-disabled", "true");
});

test("a file whose headers match nothing starts with every column on Do not import", async ({ page, request }) => {
  const { admin } = await seed();
  const batch = await upload(request, admin, csv("Zorp,Blorp", `a ${hex()},b`));
  await openMap(page, admin, batch);
  await expect(field(page, "Zorp")).toHaveValue("");
  await expect(field(page, "Blorp")).toHaveValue("");
  await expect(root(page).locator(".imp-maprow").nth(1)).toContainText("Not matched. Pick a field to bring it in.");
  await expect(alert(page).filter({ hasText: "Choose a column for Title." })).toBeVisible();
  await expect(cont(page)).toHaveAttribute("aria-disabled", "true");
  await shot(page, "S75", "empty-mapping");
});

test("two columns for one field are marked on both rows, and Continue waits", async ({ page, request }) => {
  const { admin } = await seed();
  const batch = await upload(request, admin, csv("Task,Assignee,Manager", `Draft ${hex()},Neha Iyer,Karan Mehta`));
  await openMap(page, admin, batch);
  await expect(field(page, "Assignee")).toHaveValue("owner");
  await expect(field(page, "Manager")).toHaveValue("");
  await field(page, "Manager").selectOption("owner");
  const error = alert(page).filter({ hasText: "Two columns are matched to Owner." });
  await expect(error).toContainText("Assignee and Manager both map to Owner. Choose one, or set the other to Do not import.");
  await expect(root(page).locator(".imp-maprow").nth(1)).toContainText("Owner is also used by Manager.");
  await expect(root(page).locator(".imp-maprow").nth(2)).toContainText("Owner is also used by Assignee.");
  await expect(field(page, "Assignee")).toHaveAttribute("aria-invalid", "true");
  await expect(field(page, "Manager")).toHaveAttribute("aria-invalid", "true");
  await expect(root(page).locator(".imp-sum")).toHaveCount(0);
  await expect(cont(page)).toHaveAttribute("aria-disabled", "true");
  await shot(page, "S75", "duplicate-target");
  await field(page, "Manager").selectOption("");
  await expect(error).toHaveCount(0);
  await expect(tile(page, "ready to import")).toContainText("1");
});

// ---- Saving ----

test("Continue saves the mapping and the checked rows, creates no task, and says so", async ({ page, request }) => {
  const { admin } = await seed();
  const batch = await upload(request, admin, csv(...FLAGGED));
  await openMap(page, admin, batch);
  const release = await holdServerCalls(page);
  await cont(page).click();
  await expect(root(page).getByRole("status").filter({ hasText: "Saving your mapping..." })).toBeVisible();
  await expect(cont(page)).toContainText("Saving...");
  await expect(cont(page)).toHaveAttribute("aria-disabled", "true");
  await expect(field(page, "Task")).toBeDisabled();
  await shot(page, "S75", "saving");
  release();
  // Step 3 (S76) opens, and says what the saved mapping will do.
  await expect(page).toHaveURL(new RegExp(`/settings/import/run\\?batch=${batch}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Run import" })).toBeVisible();
  // The map page being left may still be in the document, hidden: only the visible step.
  const step = page.locator("main .imp:visible");
  await expect(step.locator(".imp-sum").filter({ hasText: "will be created" })).toContainText("2");
  await expect(step.locator(".imp-sum").filter({ hasText: "will be skipped" })).toContainText("5");

  const batchRow = await stored(batch);
  expect(batchRow).toMatchObject({
    status: "MAPPED",
    mapping: ["title", "client", "project", "owner", "status", "dueDate", "priority", "tags", ""],
    fixes: [],
  });
  const rows = await storedRows(batch);
  expect(rows.map((r) => r.status)).toEqual(["PENDING", "SKIPPED", "SKIPPED", "SKIPPED", "SKIPPED", "PENDING", "SKIPPED"]);
  expect(rows[1].reason).toBe('Unknown client "Bluebrd Dental". Closest: Bluebird Dental.');
  expect(rows[4].reason).toBe('Invalid date "31/02/2027". There is no 31 February.');
  expect(rows[5].reason).toContain("Medium is used");
  expect(rows.every((r) => r.task_id === null)).toBe(true);
  expect(await taskCount(admin.workspaceId)).toBe(0);

  // Back at mapping, a changed choice can be saved again; the saved choices return on reload.
  await openMap(page, admin, batch);
  await expect(note(page, "Your saved column choices are shown.")).toBeVisible();
  await field(page, "Notes").selectOption("description");
  await expect(note(page, "Your mapping is saved.")).toHaveCount(0);
  await expect(cont(page)).not.toHaveAttribute("aria-disabled", "true");
  await cont(page).click();
  await expect(page).toHaveURL(new RegExp(`/settings/import/run\\?batch=${batch}$`));
  await openMap(page, admin, batch);
  await expect(field(page, "Notes")).toHaveValue("description");
  await expect(note(page, "Your saved column choices are shown.")).toBeVisible();
});

test("a failed check and a failed save keep the choices and offer Try again", async ({ page, request }) => {
  const { admin } = await seed();
  const batch = await upload(request, admin, csv(HEAD, ...GOOD));
  await openMap(page, admin, batch);
  const mend = await breakServerCalls(page);
  await field(page, "Notes").selectOption("description");
  const failed = alert(page).filter({ hasText: "We could not check your rows." });
  await expect(failed).toContainText("Your column choices are kept. Nothing was imported.");
  await expect(field(page, "Notes")).toHaveValue("description");
  await shot(page, "S75", "preview-error");
  await mend();
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(failed).toHaveCount(0);
  await expect(tile(page, "ready to import")).toContainText("4");

  const mend2 = await breakServerCalls(page);
  await cont(page).click();
  const unsaved = alert(page).filter({ hasText: "We could not save your mapping." });
  await expect(unsaved).toBeVisible();
  await shot(page, "S75", "save-error");
  expect((await stored(batch)).status).toBe("UPLOADED");
  await mend2();
  await unsaved.getByRole("button", { name: "Try again" }).click();
  await expect(page).toHaveURL(new RegExp(`/settings/import/run\\?batch=${batch}$`));
  expect((await stored(batch)).status).toBe("MAPPED");
});

test("a lost session, a lowered role and a batch that was run are each said, and nothing is saved", async ({
  page,
  request,
}) => {
  const { admin, karan } = await seed();
  // A lost session.
  const one = await upload(request, admin, csv(HEAD, ...GOOD));
  await openMap(page, admin, one);
  await page.context().clearCookies();
  await field(page, "Notes").selectOption("description");
  const expired = alert(page).filter({ hasText: "Your sign-in expired." });
  await expect(expired).toContainText("Sign in again to continue.");
  await expect(expired.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/sign-in");
  await expect(root(page).getByRole("combobox")).toHaveCount(0);
  await shot(page, "S75", "session-expired");

  // A lowered role.
  const two = await upload(request, karan, csv("Task,Client", `A ${hex()},Northwind Foods`));
  await openMap(page, karan, two);
  await query("UPDATE memberships SET role = 'MEMBER' WHERE id = $1", [karan.membershipId]);
  await field(page, "Client").selectOption("");
  const denied = alert(page).filter({ hasText: "Your role changed, so this mapping was not saved." });
  await expect(denied).toContainText("Only Admins and Managers can import.");
  await expect(denied.getByRole("link", { name: "Back to My Work" })).toHaveAttribute("href", "/home");
  await shot(page, "S75", "role-changed");
  expect((await stored(two)).status).toBe("UPLOADED");

  // A batch that was run in the meantime.
  const three = await upload(request, admin, csv(HEAD, ...GOOD));
  await openMap(page, admin, three);
  await query("UPDATE import_batches SET status = 'DONE' WHERE id = $1", [three]);
  await cont(page).click();
  const stale = alert(page).filter({ hasText: "This import is no longer open for mapping." });
  await expect(stale.getByRole("link", { name: "Upload a file" })).toHaveAttribute("href", "/settings/import");
  await shot(page, "S75", "stale-while-mapping");
  expect((await stored(three)).mapping).toEqual([]);
});

// ---- A Manager ----

test("a Manager previews only their assigned clients, and the other rows say so", async ({ page, request }) => {
  const { karan } = await seed();
  const batch = await upload(
    request,
    karan,
    csv(
      "Task,Client",
      `Shoot spring lookbook,Lumen Cycles`,
      `Plan newsletter,Northwind Foods`,
      `Quarterly analytics report,Harbor & Pine`,
      `Refresh hero,Bluebird Dental`,
      `Edit lookbook photos,Lumen Cycles`,
    ),
  );
  await openMap(page, karan, batch);
  await expect(note(page, "You are a Manager.")).toContainText(
    "You can import tasks for your assigned clients: Bluebird Dental and Northwind Foods.",
  );
  await expect(tile(page, "ready to import")).toContainText("2");
  await expect(tile(page, "flagged, will be skipped")).toContainText("3");
  await chip(page, "Flagged 3").click();
  await expect(previewRow(page, 1)).toContainText("Not assigned to you. Ask an Admin to import this client.");
  await expect(previewRow(page, 3)).toContainText("Not assigned to you.");
  await expect(previewRow(page, 5)).toContainText("Not assigned to you.");
  await expect(previewRow(page, 2)).toHaveCount(0);
  await expect(cont(page)).toHaveText(/Continue with 2 rows/);
  await shot(page, "S75", "manager-scope");

  // Saving skips those rows, with the reason.
  await cont(page).click();
  await expect(page).toHaveURL(new RegExp(`/settings/import/run\\?batch=${batch}$`));
  const step = page.locator("main .imp:visible");
  await expect(step.locator(".imp-sum").filter({ hasText: "will be created" })).toContainText("2");
  await expect(step.locator(".imp-sum").filter({ hasText: "will be skipped" })).toContainText("3");
  const rows = await storedRows(batch);
  expect(rows.map((r) => r.status)).toEqual(["SKIPPED", "PENDING", "SKIPPED", "PENDING", "SKIPPED"]);
  expect(rows[0].reason).toBe("Not assigned to you. Ask an Admin to import this client.");
  // Never the name of a client they may not use, as a suggestion.
  await expect(root(page)).not.toContainText("Closest");
});

test("a Manager sees nothing of clients they are not assigned to in the choices", async ({ page, request }) => {
  const { karan } = await seed();
  const batch = await upload(request, karan, csv("Task,Client", `A ${hex()},Lumen Cycle`, `B ${hex()},Northwnd Foods`));
  await openMap(page, karan, batch);
  await chip(page, "Flagged 2").click();
  await expect(previewRow(page, 1)).toContainText('Unknown client "Lumen Cycle".');
  await expect(previewRow(page, 1)).not.toContainText("Closest");
  await expect(previewRow(page, 2)).toContainText("Closest: Northwind Foods.");
  const options = await root(page)
    .getByRole("combobox", { name: "Use instead of Lumen Cycle" })
    .locator("option")
    .allTextContents();
  expect(options).toEqual(["Choose a client", "Bluebird Dental", "Northwind Foods"]);
});

// ---- Access and the states around loading ----

test("a Member sees why and whom to ask; a Client has no such page", async ({ page, request }) => {
  const { admin, neha } = await seed();
  const batch = await upload(request, admin, csv("Task", `A ${hex()}`));
  await openAs(page, neha, `${MAP}?batch=${batch}`);
  const gate = page.locator("main .imp-gate");
  await expect(gate.getByRole("heading", { name: "You cannot import tasks" })).toBeVisible();
  await expect(gate).toContainText("Importing is limited to Admins and Managers.");
  await expect(root(page).getByRole("combobox")).toHaveCount(0);
  await shot(page, "S75", "denied");

  const acme = await addClient(admin, `Acme ${hex()}`);
  const user = await addMember(admin, "Cara Client", "CLIENT", acme);
  await signIn(page, user);
  await page.goto(`${MAP}?batch=${batch}`);
  await expect(page).toHaveURL(/\/portal$/);
  await expect(page.getByText("Map columns and preview")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Home", level: 1 })).toBeVisible();
  await shot(page, "S75", "denied-client");
});

test("with no file, another workspace's file, or a file already run, the page says so and offers step 1", async ({
  page,
  request,
}) => {
  const { admin } = await seed();
  const other = await newAdmin();
  const theirs = await upload(request, other, csv("Task", `Secret ${hex()}`));
  await openAs(page, admin, MAP);
  const gate = page.locator("main .imp-gate");
  await expect(gate.getByRole("heading", { name: "There is no file to map" })).toBeVisible();
  await expect(gate.getByRole("link", { name: "Upload a file" })).toHaveAttribute("href", "/settings/import");
  await shot(page, "S75", "no-file");

  await openAs(page, admin, `${MAP}?batch=${theirs}`);
  await expect(gate.getByRole("heading", { name: "There is no file to map" })).toBeVisible();
  await expect(page.getByText("Secret")).toHaveCount(0);
  await openAs(page, admin, `${MAP}?batch=not-a-batch`);
  await expect(gate.getByRole("heading", { name: "There is no file to map" })).toBeVisible();

  const mine = await upload(request, admin, csv("Task", `A ${hex()}`));
  await query("UPDATE import_batches SET status = 'RUNNING' WHERE id = $1", [mine]);
  await openAs(page, admin, `${MAP}?batch=${mine}`);
  await expect(gate.getByRole("heading", { name: "This import is already running" })).toBeVisible();
  await expect(gate).toContainText("cannot be mapped again");
  await shot(page, "S75", "already-run");
  await query("UPDATE import_batches SET status = 'DONE' WHERE id = $1", [mine]);
  await page.reload();
  await expect(gate.getByRole("heading", { name: "This import is already finished" })).toBeVisible();
});

test("a page that cannot load its file says so, and Start over goes back to step 1", async ({ page, request }) => {
  const { admin } = await seed();
  const batch = await upload(request, admin, csv("Task", `A ${hex()}`));
  await signIn(page, admin);
  await page.goto(`${MAP}?batch=${batch}&probe=e2e-force-read-failure`);
  const failed = alert(page).filter({ hasText: "We could not load your file." });
  await expect(failed).toContainText("Nothing was imported. Try again, or upload the file again.");
  await expect(failed.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(title(page)).toBeVisible();
  await shot(page, "S75", "load-error");
  await failed.getByRole("link", { name: "Start over" }).click();
  await expect(page).toHaveURL(/\/settings\/import$/);
  await expect(button(page, "Choose file")).toBeVisible();
});

test("a Manager can reach the step from their navigation and Back returns to step 1", async ({ page, request }) => {
  const { karan } = await seed();
  const batch = await upload(request, karan, csv("Task,Client", `A ${hex()},Northwind Foods`));
  await openMap(page, karan, batch);
  // No Settings crumb: a Manager has no Settings.
  await expect(root(page).locator(".imp-crumbs")).toContainText("Import tasks / Map columns");
  await expect(root(page).locator(".imp-crumbs").getByRole("link", { name: "Settings" })).toHaveCount(0);
  await root(page).getByRole("link", { name: "Back", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/import$/);
});

test("Choose another file leaves for step 1 and the keyboard reaches each control", async ({ page, request }) => {
  const { admin } = await seed();
  const batch = await upload(request, admin, csv(HEAD, ...GOOD));
  await openMap(page, admin, batch);
  await expect(root(page).locator(".imp-crumbs").getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/settings");
  await field(page, "Task").focus();
  await expect(field(page, "Task")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(field(page, "Client")).toBeFocused();
  await root(page).getByRole("link", { name: "Choose another file" }).click();
  await expect(page).toHaveURL(/\/settings\/import$/);
});
