// E09 S77: import from a Google Sheets link. One test per acceptance criterion
// plus every state of the mockup, each captured to
// e2e/__screenshots__/S77-<project>-<state>.png. The e2e server uses the fake
// fetcher (tests/support/fake-sheet-fetcher.ts, chosen by the e2e flag only, so
// no test reaches Google); the first letters of the sheet id choose what the
// fake answers. What was stored is read back from the database.
import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { createSession, query } from "./auth-db";
import {
  addClient,
  addMember,
  holdNavigation,
  newAdmin,
  openAs,
  prefetched,
  shot,
  signIn,
} from "./client-work-db";
import { button, isNarrow } from "./helpers";
import { localFullDay } from "../src/lib/dates";

const hex = () => randomBytes(8).toString("hex");
const PATH = "/settings/import/sheets";
const sid = (prefix = "sheet") => `${prefix}${hex()}${hex()}`;
const link = (id: string, tail = "/edit?usp=sharing") =>
  `https://docs.google.com/spreadsheets/d/${id}${tail}`;

const root = (page: Page) => page.locator("main .imp");
const title = (page: Page) =>
  page.getByRole("heading", { level: 1, name: "Import from Google Sheets" });
const field = (page: Page) => root(page).getByLabel("Google Sheets link");
const alert = (page: Page) => root(page).getByRole("alert");
const read = (page: Page) => root(page).getByRole("button", { name: "Read the sheet" });
const note = (page: Page, text: string) =>
  root(page).getByRole("status").filter({ hasText: text });

const batches = (workspaceId: string) =>
  query<{
    id: string;
    file_name: string;
    file_kind: string;
    row_count: number;
    column_count: number;
    status: string;
    created_by_id: string;
    headers: string[];
  }>("SELECT * FROM import_batches WHERE workspace_id = $1 ORDER BY created_at", [workspaceId]);
const counts = async (workspaceId: string) => {
  const one = async (table: string) =>
    Number(
      (
        await query<{ n: string }>(`SELECT count(*)::text n FROM ${table} WHERE workspace_id = $1`, [
          workspaceId,
        ])
      )[0].n,
    );
  return {
    batches: await one("import_batches"),
    rows: await one("import_rows"),
    tasks: await one("tasks"),
  };
};
const NOTHING = { batches: 0, rows: 0, tasks: 0 };

async function importer(page: Page, role = "ADMIN") {
  const admin = await newAdmin();
  const who = role === "ADMIN" ? admin : await addMember(admin, "Karan Mehta", role);
  await openAs(page, who, PATH);
  await expect(title(page)).toBeVisible();
  return { admin, who };
}

/** Counts the requests the page sends to the sheet route. */
function sheetCalls(page: Page) {
  const seen: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/import/sheet")) seen.push(request.url());
  });
  return seen;
}

// ---- Criterion 1: an accessible sheet link enters the same mapping step ----

test("an Admin pastes a shared sheet's link: it is read, shown like a file, and goes on to the mapping step", async ({
  page,
}) => {
  const { admin, who } = await importer(page);
  await expect(root(page).getByText("Step 1 of 3", { exact: false })).toBeVisible();
  await expect(root(page).getByText('shared with "Anyone with the link"', { exact: false })).toBeVisible();
  await expect(field(page)).toHaveAttribute("placeholder", "https://docs.google.com/spreadsheets/d/...");
  await expect(root(page).getByText("Copy the link from the Share button in Google Sheets.")).toBeVisible();
  await expect(root(page).getByRole("heading", { name: "How to share the sheet" })).toBeVisible();
  await expect(root(page).locator(".imp-help li")).toHaveCount(3);
  await expect(root(page).locator(".imp-help")).toContainText("We do not ask for your Google account.");
  await expect(root(page).getByRole("link", { name: "Upload a CSV or Excel file" })).toHaveAttribute(
    "href",
    "/settings/import",
  );
  await expect(root(page).getByRole("link", { name: "Cancel" })).toHaveAttribute("href", "/settings/import");
  await shot(page, "S77", "default");

  const id = sid("hold");
  await field(page).focus();
  await field(page).fill(link(id));
  await expect(field(page)).toBeFocused();
  await shot(page, "S77", "typing");

  await read(page).click();
  // Reading the sheet: the button is disabled, Cancel and a status show.
  await expect(read(page)).toHaveCount(0);
  const busy = root(page).getByRole("button", { name: "Reading the sheet..." });
  await expect(busy).toHaveAttribute("aria-disabled", "true");
  await expect(note(page, "Reading the sheet. This usually takes a few seconds.")).toBeVisible();
  await expect(button(page, "Cancel")).toBeVisible();
  await shot(page, "S77", "fetching");

  await expect(note(page, "Sheet read.")).toContainText("148 data rows and 8 columns found on the first tab.");
  const card = root(page).locator(".imp-file");
  await expect(card).toContainText(`Google Sheet ${id}`);
  await expect(card).toContainText("Google Sheet \u00b7 first tab \u00b7 148 rows \u00b7 8 columns");
  await expect(card.getByRole("button", { name: "Use a different link" })).toBeVisible();
  await expect(root(page)).toContainText(
    "Headers: Task, Client, Project, Owner, Status, Due, Priority, Tags.",
  );
  if (!isNarrow(page)) {
    const table = root(page).getByRole("table");
    await expect(table.locator("caption")).toHaveText("First 5 of 148 rows");
    await expect(table.locator("tbody tr").nth(0)).toContainText("Draft Q1 newsletter");
    await expect(table.locator("tbody tr").nth(2)).toContainText("Harbor & Pine");
  } else {
    await expect(root(page).locator(".imp-card")).toHaveCount(3);
    await expect(root(page).locator(".imp-card").nth(0)).toContainText("1. Draft Q1 newsletter");
  }
  await expect(root(page)).toContainText("Nothing is created yet.");
  await expect(root(page)).toContainText("Formulas in the sheet are read as text.");
  await shot(page, "S77", "success");

  // Stored as a file would be: a batch and its rows, nothing else, and not the link.
  const [batch] = await batches(admin.workspaceId);
  expect(batch).toMatchObject({
    file_name: `Google Sheet ${id}`,
    file_kind: "CSV",
    row_count: 148,
    column_count: 8,
    status: "UPLOADED",
    created_by_id: who.membershipId,
  });
  expect(await counts(admin.workspaceId)).toEqual({ batches: 1, rows: 148, tasks: 0 });
  expect(JSON.stringify(batch)).not.toContain("usp=sharing");

  // The same mapping step as for a file.
  const next = root(page).getByRole("link", { name: "Continue to mapping" });
  await expect(next).toHaveAttribute("href", `/settings/import/map?batch=${batch.id}`);
  await next.click();
  await expect(page).toHaveURL(new RegExp(`/settings/import/map\\?batch=${batch.id}`));
  await expect(page.getByRole("heading", { level: 1, name: "Map columns and preview" })).toBeVisible();
  await expect(page.locator("main")).toContainText(`Google Sheet ${id}`);
});

test("Use a different link goes back to the form, and Enter in the field reads the sheet", async ({
  page,
}) => {
  const { admin } = await importer(page);
  await field(page).fill(link(sid()));
  await field(page).press("Enter");
  await expect(note(page, "Sheet read.")).toBeVisible();
  await root(page).getByRole("button", { name: "Use a different link" }).click();
  await expect(field(page)).toHaveValue("");
  await expect(read(page)).toBeVisible();
  await field(page).fill(link(sid()));
  await read(page).click();
  await expect(note(page, "Sheet read.")).toBeVisible();
  expect((await counts(admin.workspaceId)).batches).toBe(2);
});

test("a link to one tab reads that tab, and says so", async ({ page }) => {
  await importer(page);
  await field(page).fill(link(sid(), "/edit?usp=sharing#gid=555"));
  await read(page).click();
  await expect(note(page, "Sheet read.")).toContainText("found on the tab you linked.");
  await expect(root(page).locator(".imp-file")).toContainText("the tab you linked");
  if (!isNarrow(page)) {
    await expect(root(page).getByRole("table").locator("tbody tr").nth(0)).toContainText("(tab 555)");
  }
});

test("the same sheet read twice warns, and is not blocked", async ({ page }) => {
  const { admin } = await importer(page);
  const text = link(sid());
  await field(page).fill(text);
  await read(page).click();
  await expect(note(page, "Sheet read.")).toBeVisible();
  await root(page).getByRole("button", { name: "Use a different link" }).click();
  await field(page).fill(text);
  await read(page).click();
  await expect(note(page, "You read this same sheet before.")).toContainText(
    `It was read on ${localFullDay(new Date())}.`,
  );
  expect((await counts(admin.workspaceId)).batches).toBe(2);
});

test("Cancel while the sheet is being read drops the request and stores nothing", async ({ page }) => {
  const { admin } = await importer(page);
  await field(page).fill(link(sid("hold")));
  await read(page).click();
  await expect(note(page, "Reading the sheet.")).toBeVisible();
  await button(page, "Cancel").click();
  await expect(read(page)).toBeVisible();
  // The link stays in the field, so it can be sent again.
  await expect(field(page)).toHaveValue(/docs\.google\.com\/spreadsheets\/d\/hold/);
  await page.waitForTimeout(4_000);
  expect(await counts(admin.workspaceId)).toEqual(NOTHING);
  await expect(root(page).locator(".imp-file")).toHaveCount(0);
});

// ---- Criterion 2: a private, invalid or non-Google link: an error, nothing stored ----

test("nothing entered, text that is not a link, and the field that gets the focus", async ({ page }) => {
  const { admin } = await importer(page);
  const calls = sheetCalls(page);
  await read(page).click();
  const error = root(page).locator("#imp-sheet-link-error");
  await expect(error).toHaveText("Paste the link of a Google Sheet.");
  await expect(field(page)).toHaveAttribute("aria-invalid", "true");
  await expect(field(page)).toHaveAttribute("aria-describedby", "imp-sheet-link-error");
  await expect(field(page)).toBeFocused();
  await shot(page, "S77", "empty-input");

  await field(page).fill("my tasks sheet");
  await expect(error).toHaveCount(0);
  await read(page).click();
  await expect(error).toContainText(
    "This is not a web link. Paste the full link, which starts with https://docs.google.com/spreadsheets/",
  );
  await expect(field(page)).toBeFocused();
  await shot(page, "S77", "invalid");
  expect(calls).toEqual([]);
  expect(await counts(admin.workspaceId)).toEqual(NOTHING);
});

test("a link that is not a Google Sheet is refused in the browser, with no request and nothing stored", async ({
  page,
}) => {
  const { admin } = await importer(page);
  const calls = sheetCalls(page);
  const error = root(page).locator("#imp-sheet-link-error");
  await field(page).fill("https://example.com/export/tasks.csv");
  await read(page).click();
  await expect(error).toContainText(
    "Only Google Sheets links are supported. The link must start with https://docs.google.com/spreadsheets/.",
  );
  await expect(field(page)).toHaveAttribute("aria-invalid", "true");
  await shot(page, "S77", "non-google");

  await field(page).fill("https://docs.google.com/document/d/1BxiMVs0XRA5nFMdKvBdBZjgmUpVa7TvB2q9HwPcEfGh/edit");
  await read(page).click();
  await expect(error).toContainText("This is a Google Doc, not a Google Sheet.");
  await shot(page, "S77", "non-google-doc");

  const id = "1BxiMVs0XRA5nFMdKvBdBZjgmUpVa7TvB2q9HwPcEfGh";
  for (const hostile of [
    `https://docs.google.com.evil.com/spreadsheets/d/${id}/edit`,
    `http://docs.google.com/spreadsheets/d/${id}/edit`,
    `https://user@docs.google.com/spreadsheets/d/${id}/edit`,
    `https://docs.google.com:8443/spreadsheets/d/${id}/edit`,
    `https://127.0.0.1/spreadsheets/d/${id}/edit`,
    `https://docs.google.com/spreadsheets/d/${id}/edit#gid=1x`,
  ]) {
    await field(page).fill(hostile);
    await read(page).click();
    await expect(error, hostile).toBeVisible();
    await expect(field(page)).toHaveAttribute("aria-invalid", "true");
  }
  expect(calls).toEqual([]);
  expect(await counts(admin.workspaceId)).toEqual(NOTHING);
});

test("a private sheet is reported as not shared, with the way to share it and Try again, and nothing is stored", async ({
  page,
}) => {
  const { admin } = await importer(page);
  const id = sid("private");
  await field(page).fill(link(id));
  await read(page).click();
  const failed = alert(page).filter({ hasText: "This sheet is not shared." });
  await expect(failed).toBeVisible();
  await expect(failed).toContainText(
    'We could not read it because it is private. Set sharing to "Anyone with the link" (Viewer), then try again.',
  );
  await expect(root(page).getByRole("heading", { name: "How to share the sheet" })).toBeVisible();
  await expect(field(page)).toHaveValue(link(id));
  await shot(page, "S77", "private");
  expect(await counts(admin.workspaceId)).toEqual(NOTHING);

  // Try again asks again, and gets the same answer here.
  let asked = 0;
  page.on("request", (request) => {
    if (request.url().includes("/api/import/sheet")) asked += 1;
  });
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(failed).toBeVisible();
  await expect.poll(() => asked).toBe(1);
  expect(await counts(admin.workspaceId)).toEqual(NOTHING);
});

test("a sheet that is gone, one too large or empty, and Google not answering each say so, and store nothing", async ({
  page,
}) => {
  const { admin } = await importer(page);
  const fail = async (prefix: string, heading: string, text: string, state?: string) => {
    await field(page).fill(link(sid(prefix)));
    await read(page).click();
    const box = alert(page).filter({ hasText: heading });
    await expect(box, prefix).toBeVisible();
    await expect(box, prefix).toContainText(text);
    if (state) await shot(page, "S77", state);
    return box;
  };
  await fail("missing", "We could not find that sheet.", "Check the link, or open the sheet and copy its link again.", "not-found");
  await fail("huge", "This sheet is too large.", "Its data is 7.2 MB. The limit is 5 MB.", "too-large");
  await fail("rows", "This sheet is too large.", "The sheet has 5,001 rows. You can import up to 5,000 rows at a time.");
  await fail("wide", "This sheet has too many columns.", "The sheet has 51 columns. The limit is 50.");
  await fail("headeronly", "This sheet has no tasks in it.", "The sheet has a header row but no data rows.", "empty-sheet");
  await fail("blank", "This sheet is empty.", "There is nothing in it.");
  const timeout = await fail(
    "slow",
    "We could not reach Google Sheets.",
    "The sheet did not respond in time. Nothing was imported. Wait a moment and try again.",
    "timeout",
  );
  await expect(timeout.getByRole("button", { name: "Try again" })).toBeVisible();
  await fail("down", "We could not reach Google Sheets.", "Google could not give us the sheet just now.");
  // Google's sign-in page sent as data, and something that is not a table.
  await fail("html", "This sheet is not shared.", "We could not read it because it is private.");
  await fail("pdf", "We could not read this sheet.", "Google did not send a table we can read.");
  expect(await counts(admin.workspaceId)).toEqual(NOTHING);
});

test("a lost connection and a server failure offer Try again, and the same link then goes through", async ({
  page,
}) => {
  const { admin } = await importer(page);
  const text = link(sid());
  await page.route("**/api/import/sheet", (route) => route.abort());
  await field(page).fill(text);
  await read(page).click();
  const failed = alert(page).filter({ hasText: "The sheet was not read." });
  await expect(failed).toContainText("The connection was lost, so the sheet was not read. Nothing was saved.");
  await page.unroute("**/api/import/sheet");
  await page.route("**/api/import/sheet", (route) =>
    route.fulfill({ status: 500, json: { status: "failed" } }),
  );
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(failed).toContainText("Something went wrong on our side");
  await page.unroute("**/api/import/sheet");
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(note(page, "Sheet read.")).toBeVisible();
  expect((await counts(admin.workspaceId)).batches).toBe(1);
});

// ---- The route, called directly: what the page never sends ----

test("the route re-checks everything: hostile links, no session, another origin, a stale screen, a flood", async ({
  request,
}, info) => {
  const admin = await newAdmin();
  const baseURL = info.project.use.baseURL!;
  const session = await createSession(admin.userId, baseURL);
  const headers = {
    cookie: `${session.name}=${session.value}`,
    origin: baseURL,
    "x-screen": admin.membershipId,
    "content-type": "application/json",
  };
  const post = (data: unknown, over: Record<string, string> = {}) =>
    request.post("/api/import/sheet", { headers: { ...headers, ...over }, data });
  const id = "1BxiMVs0XRA5nFMdKvBdBZjgmUpVa7TvB2q9HwPcEfGh";

  expect((await request.post("/api/import/sheet", { headers: { origin: baseURL, "x-screen": admin.membershipId }, data: { link: link(id) } })).status()).toBe(401);
  expect((await post({ link: link(id) }, { origin: "https://evil.example" })).status()).toBe(403);
  expect(await (await post({ link: link(id) }, { "x-screen": "someone-else" })).json()).toEqual({ status: "stale" });
  expect((await post("not an object")).status()).toBe(400);
  expect((await post({ link: "x".repeat(20_000) })).status()).toBe(400);

  for (const [text, code] of [
    ["", "empty-input"],
    ["https://docs.google.com.evil.com/spreadsheets/d/" + id + "/edit", "not-sheets"],
    ["https://169.254.169.254/spreadsheets/d/" + id, "not-sheets"],
    [`https://docs.google.com/spreadsheets/d/${id}/edit#gid=1;drop`, "bad-gid"],
    ["file:///etc/passwd", "not-a-link"],
  ] as const) {
    const response = await post({ link: text });
    expect(response.status(), text).toBe(400);
    expect(await response.json()).toMatchObject({ status: "invalid", error: { code } });
  }
  expect((await post({})).status()).toBe(400);
  expect((await counts(admin.workspaceId))).toEqual(NOTHING);

  const good = await post({ link: link(sid()) });
  expect(good.status()).toBe(200);
  expect((await good.json()).summary).toMatchObject({ rowCount: 148, columnCount: 8 });
  expect((await counts(admin.workspaceId)).batches).toBe(1);
});

// ---- Who may ----

test("a Member sees why and whom to ask, and the route refuses them (403)", async ({ page, request }, info) => {
  const admin = await newAdmin();
  const member = await addMember(admin, "Neha Iyer", "MEMBER");
  await openAs(page, member, PATH);
  const gate = page.locator("main .imp-gate");
  await expect(gate.getByRole("heading", { name: "You cannot import tasks" })).toBeVisible();
  await expect(gate).toContainText("Importing is limited to Admins and Managers.");
  await expect(field(page)).toHaveCount(0);
  await shot(page, "S77", "denied");

  const baseURL = info.project.use.baseURL!;
  const session = await createSession(member.userId, baseURL);
  const response = await request.post("/api/import/sheet", {
    headers: {
      cookie: `${session.name}=${session.value}`,
      origin: baseURL,
      "x-screen": member.membershipId,
      "content-type": "application/json",
    },
    data: { link: link(sid()) },
  });
  expect(response.status()).toBe(403);
  expect(await response.json()).toEqual({ status: "denied" });
  expect(await counts(admin.workspaceId)).toEqual(NOTHING);
});

test("a Manager can read a sheet, and the breadcrumb has no Settings for them", async ({ page }) => {
  const { admin, who } = await importer(page, "MANAGER");
  await expect(root(page).locator(".imp-crumbs")).toHaveText("Import tasks / Google Sheets");
  await field(page).fill(link(sid()));
  await read(page).click();
  await expect(note(page, "Sheet read.")).toBeVisible();
  expect((await batches(admin.workspaceId))[0].created_by_id).toBe(who.membershipId);
});

test("an Admin's breadcrumb leads back to Settings and to Import tasks", async ({ page }) => {
  await importer(page);
  const crumbs = root(page).locator(".imp-crumbs");
  await expect(crumbs).toHaveText("Settings / Import tasks / Google Sheets");
  await expect(crumbs.getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/settings");
  await expect(crumbs.getByRole("link", { name: "Import tasks" })).toHaveAttribute("href", "/settings/import");
});

test("a role lowered after the page loaded is refused on submit, and nothing is fetched or stored", async ({
  page,
}) => {
  const { admin, who } = await importer(page, "MANAGER");
  await query("UPDATE memberships SET role = 'MEMBER' WHERE id = $1", [who.membershipId]);
  await field(page).fill(link(sid()));
  await read(page).click();
  const denied = alert(page).filter({ hasText: "Your role changed, so the sheet was not read." });
  await expect(denied).toBeVisible();
  await expect(denied).toContainText("Only Admins and Managers can import.");
  await expect(field(page)).toHaveCount(0);
  await shot(page, "S77", "denied-on-submit");
  expect(await counts(admin.workspaceId)).toEqual(NOTHING);
});

test("a client user is sent to the portal and has no such route", async ({ page, request }, info) => {
  const admin = await newAdmin();
  const acme = await addClient(admin, `Acme ${hex()}`);
  const user = await addMember(admin, "Cara Client", "CLIENT", acme);
  await signIn(page, user);
  await page.goto(PATH);
  await expect(page).toHaveURL(/\/portal$/);
  const baseURL = info.project.use.baseURL!;
  const session = await createSession(user.userId, baseURL);
  const response = await request.post("/api/import/sheet", {
    headers: {
      cookie: `${session.name}=${session.value}`,
      origin: baseURL,
      "x-screen": user.membershipId,
      "content-type": "application/json",
    },
    data: { link: link(sid()) },
  });
  expect(response.status()).toBe(404);
  expect(await counts(admin.workspaceId)).toEqual(NOTHING);
});

// ---- Getting there, loading, and how the form looks ----

test("the upload page offers the link, and the page shows its heading and placeholders while it loads", async ({
  page,
}) => {
  const admin = await newAdmin();
  const prefetch = prefetched(page, PATH);
  await openAs(page, admin, "/settings/import");
  const entry = page.locator("main").getByRole("link", { name: "Import from a Google Sheets link" });
  await expect(entry).toBeInViewport();
  await prefetch;
  const release = await holdNavigation(page, PATH);
  await entry.click();
  const loading = page.locator("main .imp[aria-busy='true']");
  await expect(loading).toBeVisible();
  await expect(title(page)).toBeVisible();
  await expect(loading.locator(".imp-steps li.cur")).toContainText("Upload file");
  await expect(loading.getByRole("status").filter({ hasText: "Loading the Google Sheets import page..." })).toBeAttached();
  await expect(field(page)).toHaveCount(0);
  await shot(page, "S77", "loading");
  release();
  await expect(field(page)).toBeVisible();
  // And back to the file upload.
  await root(page).getByRole("link", { name: "Upload a CSV or Excel file" }).click();
  await expect(button(page, "Choose file")).toBeVisible();
});

test("the form is laid out as the mockup: label above a full-width field, buttons at least 44px high", async ({
  page,
}) => {
  await importer(page);
  const label = await root(page).locator('label[for="imp-sheet-link"]').boundingBox();
  const input = await field(page).boundingBox();
  const form = await root(page).locator(".imp-sheetform").boundingBox();
  const submit = await read(page).boundingBox();
  expect(label && input && form && submit).toBeTruthy();
  // The label sits directly above the field, near the top of the card.
  expect(label!.y + label!.height).toBeLessThanOrEqual(input!.y);
  expect(label!.y - form!.y).toBeLessThan(40);
  expect(input!.y - (label!.y + label!.height)).toBeLessThan(12);
  expect(input!.height).toBeGreaterThanOrEqual(44);
  expect(input!.width).toBeGreaterThan(form!.width - 80);
  expect(submit!.height).toBeGreaterThanOrEqual(44);
  expect(submit!.y).toBeGreaterThan(input!.y + input!.height);
});
