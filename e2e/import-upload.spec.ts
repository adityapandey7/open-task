// E09 S74: upload a CSV or Excel file for import. One test per acceptance
// criterion plus every state of the mockup, each captured to
// e2e/__screenshots__/S74-<project>-<state>.png (dialogs: none here). Files are
// made in the tests; what was stored is read back from the database, and the
// route is called directly for what the page never sends.
import { createHash, randomBytes } from "node:crypto";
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
  type Member,
} from "./client-work-db";
import { button, isNarrow, menu } from "./helpers";
import { localFullDay } from "../src/lib/dates";
import { bigCsv, buildXlsx, zipBomb } from "../tests/support/import-fixtures";

const hex = () => randomBytes(8).toString("hex");
const PATH = "/settings/import";

const root = (page: Page) => page.locator("main .imp");
const title = (page: Page) =>
  page.getByRole("heading", { level: 1, name: "Import tasks" });
const fileInput = (page: Page) => root(page).locator('input[type="file"]');
const alert = (page: Page) => root(page).getByRole("alert");
const note = (page: Page, text: string) =>
  root(page).getByRole("status").filter({ hasText: text });
const drop = (page: Page) => root(page).locator(".imp-drop");
const card = (page: Page) => root(page).locator(".imp-file");
const rules = (page: Page) => root(page).locator(".imp-rules");

interface Stored {
  id: string;
  file_name: string;
  file_sha256: string;
  file_kind: string;
  sheet_name: string | null;
  headers: string[];
  row_count: number;
  column_count: number;
  status: string;
  created_by_id: string;
}

const batches = (workspaceId: string) =>
  query<Stored>(
    "SELECT * FROM import_batches WHERE workspace_id = $1 ORDER BY created_at",
    [workspaceId],
  );
const rowCount = async (workspaceId: string) =>
  Number(
    (
      await query<{ n: string }>(
        "SELECT count(*)::text n FROM import_rows WHERE workspace_id = $1",
        [workspaceId],
      )
    )[0].n,
  );

const choose = (page: Page, name: string, buffer: Buffer, mimeType = "text/csv") =>
  fileInput(page).setInputFiles({ name, mimeType, buffer });

/** The mockup's file: 212 rows, 9 columns, the first five as shown there. */
function tasksCsv(unique = hex()) {
  const first = [
    ["Draft Q1 newsletter", "Northwind Foods", "Email", "Neha Iyer", "In progress", "2027-01-15", "High", '"email, q1"', ""],
    ["Refresh landing page hero", "Bluebird Dental", "Website", "Arjun Rao", "Not started", "2027-01-22", "Medium", "web", ""],
    ["Quarterly analytics report", "Harbor & Pine", "Reporting", "Karan Mehta", "Waiting on client", "2027-01-31", "Medium", "", ""],
    ["Shoot spring lookbook", "Lumen Cycles", "Campaign", "Neha Iyer", "Not started", "2027-02-10", "High", '"photo, campaign"', ""],
    ["Renew domain and hosting", "Bluebird Dental", "Website", "Priya Nair", "Done", "2026-12-01", "Low", "admin", ""],
  ].map((row) => row.join(","));
  const more = Array.from(
    { length: 207 },
    (_, i) => `Task ${i + 6} ${unique},Client ${i % 7},Project,Neha Iyer,Not started,2027-03-01,Low,,`,
  );
  return Buffer.from(
    [
      "Task,Client,Project,Assignee,Status,Due date,Priority,Tags,Notes",
      ...first,
      ...more,
    ].join("\r\n") + "\r\n",
  );
}

async function worksheet(unique = hex()) {
  return buildXlsx([
    {
      name: "Tasks",
      rows: [
        ["Task", "Client", "Project", "Owner", "Status", "Due", "Estimate"],
        ...Array.from({ length: 64 }, (_, i) => [
          `Plan item ${i + 1} ${unique}`,
          "Harbor & Pine",
          "Reporting",
          "Karan Mehta",
          "Not started",
          { serial: 46037 + i },
          { formula: "1+1", value: 40 + i },
        ]),
      ],
    },
    { name: "Archive", rows: [["Old"], ["x"]] },
    { name: "Notes", rows: [["Notes"], ["y"]] },
  ]);
}

async function importer(page: Page, role = "ADMIN") {
  const admin = await newAdmin();
  const who =
    role === "ADMIN" ? admin : await addMember(admin, "Karan Mehta", role);
  await openAs(page, who, PATH);
  await expect(title(page)).toBeVisible();
  return { admin, who };
}

// ---- Criterion 1: a CSV or Excel file shows its headers and sample rows ----

test("an Admin uploads a CSV: headers, counts and the first rows show, and parsed text is stored", async ({
  page,
}) => {
  const { admin } = await importer(page);
  await expect(root(page).getByText("Step 1 of 3", { exact: false })).toBeVisible();
  await expect(drop(page).getByRole("heading", { name: "Drop a file here, or choose one" })).toBeVisible();
  await expect(drop(page)).toContainText("CSV or Excel (.xlsx). Up to 5 MB, 5,000 rows and 50 columns.");
  await expect(rules(page).locator("li")).toHaveCount(4);
  await expect(root(page)).toContainText("The original file is not stored.");
  await expect(root(page).getByRole("link", { name: "Download a sample CSV" })).toHaveAttribute(
    "href",
    /^data:text\/csv/,
  );
  await shot(page, "S74", "default");

  const bytes = tasksCsv();
  await choose(page, "client-tasks-q1.csv", bytes);
  await expect(note(page, "File read.")).toContainText("212 data rows and 9 columns found.");
  await expect(card(page)).toContainText("client-tasks-q1.csv");
  await expect(card(page)).toContainText("212 rows \u00b7 9 columns \u00b7 UTF-8, comma separated");
  await expect(root(page).getByRole("heading", { name: "Headers found" })).toBeVisible();
  await expect(root(page)).toContainText(
    "Task, Client, Project, Assignee, Status, Due date, Priority, Tags, Notes",
  );
  if (!isNarrow(page)) {
    const table = root(page).getByRole("table");
    await expect(table.locator("caption")).toHaveText("First 5 of 212 rows");
    await expect(table.locator("tbody tr")).toHaveCount(5);
    await expect(table.locator("tbody tr").nth(0)).toContainText("Draft Q1 newsletter");
    await expect(table.locator("tbody tr").nth(0)).toContainText("email, q1");
    await expect(table.locator("tbody tr").nth(2)).toContainText("Harbor & Pine");
  } else {
    const cards = root(page).locator(".imp-card");
    await expect(cards).toHaveCount(3);
    await expect(cards.nth(0)).toContainText("1. Draft Q1 newsletter");
    await expect(root(page).locator(".imp-cards .cap")).toHaveText("First 3 of 212 rows");
  }
  await expect(button(page, "Choose another file")).toBeVisible();
  // Step 2 exists now (S75): the way on is a link to this batch.
  await expect(root(page).getByRole("link", { name: "Continue to mapping" })).toHaveAttribute(
    "href",
    /^\/settings\/import\/map\?batch=[0-9a-f-]{36}$/,
  );
  await expect(root(page)).toContainText("Nothing is created yet.");
  await shot(page, "S74", "success");

  // What was kept: parsed text and a hash, not the file, and no task.
  const [batch] = await batches(admin.workspaceId);
  expect(batch).toMatchObject({
    file_name: "client-tasks-q1.csv",
    file_kind: "CSV",
    sheet_name: null,
    row_count: 212,
    column_count: 9,
    status: "UPLOADED",
    created_by_id: admin.membershipId,
    file_sha256: createHash("sha256").update(bytes).digest("hex"),
  });
  expect(batch.headers).toHaveLength(9);
  expect(await rowCount(admin.workspaceId)).toBe(212);
  const [tasks] = await query<{ n: string }>(
    "SELECT count(*)::text n FROM tasks WHERE workspace_id = $1",
    [admin.workspaceId],
  );
  expect(tasks.n).toBe("0");
});

test("an Excel file with several sheets reads the first sheet, names the others, and keeps formulas as stored values", async ({
  page,
}) => {
  const { admin } = await importer(page);
  await choose(
    page,
    "harbor-pine-plan.xlsx",
    await worksheet(),
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  );
  await expect(note(page, "File read.")).toContainText('64 data rows and 7 columns found on the sheet "Tasks".');
  const sheets = note(page, "This workbook has 3 sheets.");
  await expect(sheets).toContainText("Only the first sheet, Tasks, is imported. Not imported: Archive, Notes.");
  await expect(sheets).toContainText("Cells that contain formulas are imported as their stored text, and the formulas are not run.");
  await expect(card(page)).toContainText('64 rows \u00b7 7 columns \u00b7 sheet "Tasks"');
  if (!isNarrow(page)) {
    // 40 (the value stored with the formula), not 2.
    await expect(root(page).getByRole("table").locator("tbody tr").nth(0)).toContainText("40");
    await expect(root(page).getByRole("table").locator("tbody tr").nth(0)).toContainText("2026-01-15");
  }
  await shot(page, "S74", "success-excel");
  const [batch] = await batches(admin.workspaceId);
  expect(batch).toMatchObject({ file_kind: "XLSX", sheet_name: "Tasks", row_count: 64, column_count: 7 });
});

test("duplicate and blank headers are made distinct, and the same file again warns but is not blocked", async ({
  page,
}) => {
  const { admin } = await importer(page);
  const bytes = Buffer.from(`Task,Task,,task\r\nA ${hex()},b,c,d\r\n`);
  await choose(page, "dupes.csv", bytes);
  await expect(note(page, "File read.")).toContainText("1 data row and 4 columns found.");
  await expect(root(page)).toContainText("Task, Task (2), Column C, task (3)");
  await expect(root(page).getByText("You uploaded this same file before.")).toHaveCount(0);

  await expect(button(page, "Choose another file")).toBeVisible();
  await choose(page, "dupes-copy.csv", bytes);
  const repeat = note(page, "You uploaded this same file before.");
  await expect(repeat).toContainText(`It was read on ${localFullDay(new Date())}.`);
  await expect(repeat).toContainText("You can go on");
  await expect(card(page)).toContainText("dupes-copy.csv");
  await shot(page, "S74", "repeat");
  expect((await batches(admin.workspaceId)).map((b) => b.file_name)).toEqual([
    "dupes.csv",
    "dupes-copy.csv",
  ]);
});

test("a Manager can upload too, and the keyboard reaches Choose file", async ({ page }) => {
  const { admin, who } = await importer(page, "MANAGER");
  const choose1 = button(page, "Choose file");
  await choose1.focus();
  await expect(choose1).toBeFocused();
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("Enter");
  const picked = await chooser;
  await picked.setFiles({ name: "m.csv", mimeType: "text/csv", buffer: Buffer.from(`Task\r\n${hex()}\r\n`) });
  await expect(note(page, "File read.")).toContainText("1 data row and 1 column found.");
  const [batch] = await batches(admin.workspaceId);
  expect(batch.created_by_id).toBe(who.membershipId);
});

test("the sample CSV link gives a file that reads back", async ({ page }) => {
  await importer(page);
  const href = await root(page).getByRole("link", { name: "Download a sample CSV" }).getAttribute("href");
  const text = decodeURIComponent(href!.split(",").slice(1).join(","));
  expect(text.startsWith("\uFEFFTask,Client,Project")).toBe(true);
  expect(text).toContain("\r\n");
  await choose(page, "sample-tasks.csv", Buffer.from(text, "utf8"));
  await expect(note(page, "File read.")).toContainText("2 data rows and 9 columns found.");
});

// ---- The states around uploading ----

test("dragging a file over the area turns it green, and dropping uploads it", async ({ page }) => {
  const { admin } = await importer(page);
  const data = await page.evaluateHandle((content) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([content], "client-tasks-q1.csv", { type: "text/csv" }));
    return transfer;
  }, `Task\r\nDragged ${hex()}\r\n`);
  await drop(page).dispatchEvent("dragenter", { dataTransfer: data });
  await expect(drop(page)).toHaveClass(/over/);
  await expect(drop(page).getByRole("heading", { name: "Drop to upload" })).toBeVisible();
  await expect(drop(page)).toContainText("Release to read this file");
  await shot(page, "S74", "drag-over");
  // Leaving without dropping puts it back.
  await drop(page).dispatchEvent("dragleave", { dataTransfer: data });
  await expect(drop(page)).not.toHaveClass(/over/);
  await drop(page).dispatchEvent("dragenter", { dataTransfer: data });
  await drop(page).dispatchEvent("drop", { dataTransfer: data });
  await expect(note(page, "File read.")).toContainText("1 data row and 1 column found.");
  expect((await batches(admin.workspaceId)).map((b) => b.file_name)).toEqual(["client-tasks-q1.csv"]);
});

test("while the file is read the page shows progress and Cancel, and Cancel stores nothing", async ({
  page,
}) => {
  const { admin } = await importer(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/import/upload", async (route) => {
    await held;
    await route.continue();
  });
  await choose(page, "client-tasks-q1.csv", tasksCsv());
  const bar = root(page).getByRole("progressbar", { name: "Upload progress" });
  await expect(bar).toBeVisible();
  await expect(card(page)).toContainText("client-tasks-q1.csv");
  await expect(card(page)).toContainText("Uploading");
  await expect(root(page).getByRole("status").filter({ hasText: "Reading the file. This usually takes a few seconds." })).toBeVisible();
  await expect(button(page, "Choose file")).toHaveCount(0);
  await shot(page, "S74", "uploading");

  await button(page, "Cancel").click();
  await expect(drop(page)).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  release();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.waitForTimeout(500);
  expect(await batches(admin.workspaceId)).toHaveLength(0);
  expect(await rowCount(admin.workspaceId)).toBe(0);
});

test("the page shows its heading and placeholders while it loads", async ({ page }) => {
  const admin = await newAdmin();
  const prefetch = prefetched(page, PATH);
  await openAs(page, admin, "/settings");
  await prefetch;
  const release = await holdNavigation(page, PATH);
  await page.locator("main").getByRole("link", { name: "Import tasks" }).click();
  await expect(root(page)).toHaveAttribute("aria-busy", "true");
  await expect(title(page)).toBeVisible();
  await expect(root(page).locator(".imp-steps li.cur")).toContainText("Upload file");
  await expect(root(page).getByRole("status").filter({ hasText: "Loading the import page..." })).toBeAttached();
  await expect(button(page, "Choose file")).toHaveCount(0);
  await shot(page, "S74", "loading");
  release();
  await expect(button(page, "Choose file")).toBeVisible();
});

// ---- Criterion 2: unreadable, empty or oversized files give a clear error ----

const WRONG = "This file type is not supported.";

test("a PDF, a renamed PDF and an old .xls are refused by their content, with what they are", async ({
  page,
}) => {
  const { admin } = await importer(page);
  await choose(page, "brand-guidelines.pdf", Buffer.from("%PDF-1.7\n1 0 obj\n"), "application/pdf");
  await expect(alert(page).getByText(WRONG)).toBeVisible();
  await expect(alert(page)).toContainText("brand-guidelines.pdf is a PDF. Import accepts .csv and .xlsx files.");
  await expect(alert(page)).toContainText("older .xls file or in Numbers");
  await expect(drop(page)).toHaveClass(/bad/);
  await expect(drop(page)).toContainText("CSV or Excel (.xlsx) only.");
  await expect(rules(page)).toBeVisible();
  await shot(page, "S74", "wrong-type");

  await choose(page, "renamed.csv", Buffer.from("%PDF-1.7\n1 0 obj\n"));
  await expect(alert(page)).toContainText("renamed.csv is a PDF.");
  await choose(page, "old.xls", Buffer.from("\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1rest", "latin1"));
  await expect(alert(page)).toContainText("old.xls is an older Office file (such as .xls).");
  expect(await batches(admin.workspaceId)).toHaveLength(0);
});

test("a file over 5 MB is not sent: the real size, the limit and the way out", async ({ page }) => {
  const { admin } = await importer(page);
  let posted = false;
  page.on("request", (request) => {
    if (request.url().includes("/api/import/upload")) posted = true;
  });
  await choose(page, "client-archive-2024.xlsx", Buffer.alloc(Math.round(8.4 * 1024 * 1024), 1));
  await expect(alert(page).getByText("This file is too large.")).toBeVisible();
  await expect(alert(page)).toContainText("client-archive-2024.xlsx is 8.4 MB. The limit is 5 MB.");
  await expect(alert(page)).toContainText("split the file (for example one file per client)");
  await expect(card(page)).toContainText("8.4 MB \u00b7 not uploaded");
  await expect(rules(page)).toBeVisible();
  await shot(page, "S74", "too-large");
  expect(posted).toBe(false);
  expect(await batches(admin.workspaceId)).toHaveLength(0);
});

test("too many rows and too many columns give the real counts", async ({ page }) => {
  const { admin } = await importer(page);
  await choose(page, "all-tasks-export.csv", Buffer.from(bigCsv(7380, 14)));
  await expect(alert(page).getByText("This file has too many rows.")).toBeVisible();
  await expect(alert(page)).toContainText("all-tasks-export.csv has 7,380 rows. You can import up to 5,000 at a time.");
  await expect(card(page)).toContainText("7,380 rows \u00b7 14 columns \u00b7 not uploaded");
  await shot(page, "S74", "too-many-rows");

  await choose(
    page,
    "wide-planner.xlsx",
    buildXlsx([
      {
        name: "Plan",
        rows: [
          Array.from({ length: 73 }, (_, i) => `H${i}`),
          Array.from({ length: 73 }, () => "v"),
        ],
      },
    ]),
  );
  await expect(alert(page).getByText("This file has too many columns.")).toBeVisible();
  await expect(alert(page)).toContainText("wide-planner.xlsx has 73 columns. The limit is 50.");
  await shot(page, "S74", "too-many-columns");
  expect(await batches(admin.workspaceId)).toHaveLength(0);
});

test("an empty file and a file with headers only say which", async ({ page }) => {
  const { admin } = await importer(page);
  await choose(page, "new-tasks.csv", Buffer.from("Task,Client,Project\r\n"));
  await expect(alert(page).getByText("This file has no tasks in it.")).toBeVisible();
  await expect(alert(page)).toContainText("new-tasks.csv has a header row but no data rows.");
  await shot(page, "S74", "empty-file");

  await choose(page, "notes.csv", Buffer.alloc(0));
  await expect(alert(page).getByText("This file is empty.")).toBeVisible();
  await expect(alert(page)).toContainText("notes.csv is 0 bytes.");
  await shot(page, "S74", "empty-zero");

  await choose(page, "blank.csv", Buffer.from("\r\n , \r\n"));
  await expect(alert(page)).toContainText("blank.csv has nothing in it.");
  expect(await batches(admin.workspaceId)).toHaveLength(0);
});

test("a protected, damaged or booby-trapped workbook is refused without technical detail", async ({
  page,
}) => {
  const { admin } = await importer(page);
  await choose(page, "tasks-locked.xlsx", Buffer.from("\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1\x00\x00", "latin1"));
  await expect(alert(page).getByText("We could not read this file.")).toBeVisible();
  await expect(alert(page)).toContainText("tasks-locked.xlsx is password protected");
  await shot(page, "S74", "unreadable-protected");

  const good = buildXlsx([{ name: "T", rows: [["Task"], ["a"]] }]);
  await choose(page, "cut.xlsx", good.subarray(0, 300));
  await expect(alert(page)).toContainText("It may be damaged, or it may not be a real CSV or Excel file.");
  await choose(page, "fake.csv", Buffer.from([0x54, 0x00, 0x01, 0x02, 0x03]));
  await expect(alert(page)).toContainText("It may be damaged");
  await shot(page, "S74", "unreadable-damaged");
  await expect(alert(page)).not.toContainText(/exception|stack|ERR_|zip/i);

  await choose(page, "bomb.xlsx", zipBomb(60 * 1024 * 1024));
  await expect(alert(page).getByText("This file expands to more data than we can read.")).toBeVisible();
  await expect(alert(page)).toContainText("The file is small, but its contents are far larger once opened.");
  await shot(page, "S74", "unreadable-expands");
  expect(await batches(admin.workspaceId)).toHaveLength(0);
});

test("a lost connection offers Try again with the same file, and a server failure and a lost session say so", async ({
  page,
}) => {
  const { admin } = await importer(page);
  const bytes = tasksCsv();
  await page.route("**/api/import/upload", (route) => route.abort());
  await choose(page, "client-tasks-q1.csv", bytes);
  const failed = alert(page).filter({ hasText: "The upload did not finish." });
  await expect(failed).toBeVisible();
  await expect(failed).toContainText("The connection was lost, so client-tasks-q1.csv was not read. Nothing was saved.");
  await expect(card(page)).toContainText("not uploaded");
  await expect(failed.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(failed.getByRole("button", { name: "Choose another file" })).toBeVisible();
  await shot(page, "S74", "network-error");
  expect(await batches(admin.workspaceId)).toHaveLength(0);

  await page.unroute("**/api/import/upload");
  await page.route("**/api/import/upload", (route) =>
    route.fulfill({ status: 500, json: { status: "failed" } }),
  );
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(failed).toContainText("Something went wrong on our side, so client-tasks-q1.csv was not read.");

  await page.unroute("**/api/import/upload");
  await page.route("**/api/import/upload", (route) =>
    route.fulfill({ status: 401, json: { status: "signed-out" } }),
  );
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(failed).toContainText("You were signed out");
  await expect(title(page)).toBeVisible();

  // The same file, sent again without choosing it again, now goes through.
  await page.unroute("**/api/import/upload");
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(note(page, "File read.")).toContainText("212 data rows");
  expect(await batches(admin.workspaceId)).toHaveLength(1);
});

// ---- Criterion 3: another role is denied ----

test("a Member and a Guest see why and whom to ask, and the route refuses them", async ({
  page,
  request,
}, info) => {
  const admin = await newAdmin();
  const karan = await addMember(admin, "Karan Mehta", "MANAGER");
  const people: [string, Member][] = [
    ["MEMBER", await addMember(admin, "Neha Iyer", "MEMBER")],
    ["GUEST", await addMember(admin, "Gus Guest", "GUEST")],
  ];
  for (const [role, person] of people) {
    await openAs(page, person, PATH);
    const gate = page.locator("main .imp-gate");
    await expect(title(page)).toBeVisible();
    await expect(gate.getByRole("heading", { name: "You cannot import tasks" })).toBeVisible();
    await expect(gate).toContainText("Importing is limited to Admins and Managers.");
    await expect(gate).toContainText("Priya Sharma (Admin)");
    await expect(gate).toContainText("Karan Mehta (Manager)");
    await expect(gate.getByRole("link", { name: "Back to My Work" })).toHaveAttribute("href", "/home");
    await expect(button(page, "Choose file")).toHaveCount(0);
    if (role === "MEMBER") await shot(page, "S74", "denied-member");
    const baseURL = info.project.use.baseURL!;
    const session = await createSession(person.userId, baseURL);
    const response = await request.post("/api/import/upload", {
      headers: {
        cookie: `${session.name}=${session.value}`,
        origin: baseURL,
        "x-screen": person.membershipId,
        "x-file-name": "a.csv",
        "content-type": "application/octet-stream",
      },
      data: Buffer.from("Task\r\nx\r\n"),
    });
    expect(response.status(), role).toBe(403);
    expect(await response.json()).toEqual({ status: "denied" });
  }
  expect(karan.workspaceId).toBe(admin.workspaceId);
  expect(await batches(admin.workspaceId)).toHaveLength(0);
});

test("a role lowered after the page loaded is refused on upload, and nothing is stored", async ({
  page,
}) => {
  const { admin, who } = await importer(page, "MANAGER");
  await query("UPDATE memberships SET role = 'MEMBER' WHERE id = $1", [who.membershipId]);
  await choose(page, "client-tasks-q1.csv", tasksCsv());
  await expect(alert(page).getByText("Your role changed, so this file was not uploaded.")).toBeVisible();
  await expect(alert(page)).toContainText("Only Admins and Managers can import.");
  await expect(drop(page).getByRole("heading", { name: "Upload not allowed" })).toBeVisible();
  await expect(drop(page)).toContainText("Nothing was saved.");
  await shot(page, "S74", "denied-on-upload");
  expect(await batches(admin.workspaceId)).toHaveLength(0);
});

test("a client user is sent to the portal and has no import route", async ({ page, request }, info) => {
  const admin = await newAdmin();
  const acme = await addClient(admin, `Acme ${hex()}`);
  const user = await addMember(admin, "Cara Client", "CLIENT", acme);
  await signIn(page, user);
  await page.goto(PATH);
  await expect(page).toHaveURL(/\/portal$/);
  await expect(page.locator("main h1")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("Import tasks")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Import" })).toHaveCount(0);
  await shot(page, "S74", "denied-client");

  const baseURL = info.project.use.baseURL!;
  const session = await createSession(user.userId, baseURL);
  const response = await request.post("/api/import/upload", {
    headers: {
      cookie: `${session.name}=${session.value}`,
      origin: baseURL,
      "x-screen": user.membershipId,
      "x-file-name": "a.csv",
      "content-type": "application/octet-stream",
    },
    data: Buffer.from("Task\r\nx\r\n"),
  });
  // As for an address that does not exist.
  expect(response.status()).toBe(404);
  expect(await batches(admin.workspaceId)).toHaveLength(0);
});

// ---- The route, called directly ----

test("the route refuses what the page never sends: no session, another origin, a stale screen, a bad length, oversize, a bomb", async ({
  request,
}, info) => {
  const admin = await newAdmin();
  const baseURL = info.project.use.baseURL!;
  const session = await createSession(admin.userId, baseURL);
  const headers = {
    cookie: `${session.name}=${session.value}`,
    origin: baseURL,
    "x-screen": admin.membershipId,
    "x-file-name": "a.csv",
    "content-type": "application/octet-stream",
  };
  const post = (over: Record<string, string> = {}, data: Buffer = Buffer.from("Task\r\n" + hex() + "\r\n")) =>
    request.post("/api/import/upload", { headers: { ...headers, ...over }, data });

  const signedOut = await request.post("/api/import/upload", {
    headers: { origin: baseURL, "x-screen": admin.membershipId, "x-file-name": "a.csv" },
    data: Buffer.from("Task\r\nx\r\n"),
  });
  expect(signedOut.status()).toBe(401);
  expect((await post({ origin: "https://evil.example" })).status()).toBe(403);
  expect(await (await post({ "x-screen": "someone-else" })).json()).toEqual({ status: "stale" });
  expect((await post({ "x-file-name": "%E0%A4%A" })).status()).toBe(400);

  const wrongType = await post({ "x-file-name": "x.csv" }, Buffer.from("%PDF-1.7 hi"));
  expect(wrongType.status()).toBe(400);
  expect(await wrongType.json()).toMatchObject({ status: "invalid", error: { code: "wrong-type" } });

  const big = await post({ "x-file-name": "big.csv" }, Buffer.alloc(5 * 1024 * 1024 + 1, 97));
  expect(big.status()).toBe(400);
  expect(await big.json()).toMatchObject({ status: "invalid", error: { code: "too-large" } });

  const bomb = await post({ "x-file-name": "bomb.xlsx" }, zipBomb(60 * 1024 * 1024));
  expect(await bomb.json()).toMatchObject({ status: "invalid", error: { code: "expands" } });

  const empty = await post({ "x-file-name": "empty.csv" }, Buffer.alloc(0));
  expect(await empty.json()).toMatchObject({ status: "invalid", error: { code: "empty" } });

  expect(await batches(admin.workspaceId)).toHaveLength(0);

  const good = await post({ "x-file-name": encodeURIComponent("Zoë tasks.csv") });
  expect(good.status()).toBe(200);
  const body = await good.json();
  expect(body.status).toBe("ok");
  expect(body.summary).toMatchObject({ fileName: "Zoë tasks.csv", rowCount: 1 });
  expect(await batches(admin.workspaceId)).toHaveLength(1);
});

// ---- Where the entry is ----

test("Import is in the Settings list and the navigation for an Admin, in the navigation for a Manager, and for no one else", async ({
  page,
}) => {
  const admin = await newAdmin();
  const manager = await addMember(admin, "Karan Mehta", "MANAGER");
  const member = await addMember(admin, "Neha Iyer", "MEMBER");
  const link = async () => {
    if (isNarrow(page)) await button(page, "Open menu").click();
    const nav = isNarrow(page)
      ? menu(page).getByRole("navigation", { name: "Main" })
      : page.getByRole("navigation", { name: "Main" });
    return nav.getByRole("link", { name: "Import", exact: true });
  };

  await openAs(page, admin, "/settings");
  await expect(page.locator("main").getByRole("link", { name: "Import tasks" })).toHaveAttribute(
    "href",
    PATH,
  );
  await expect(await link()).toHaveAttribute("href", PATH);

  await openAs(page, manager, "/home");
  await expect(await link()).toHaveAttribute("href", PATH);
  await page.goto(PATH);
  await expect(title(page)).toBeVisible();
  await expect(button(page, "Choose file")).toBeVisible();
  // The page is current, not Settings.
  if (!isNarrow(page)) {
    await expect(await link()).toHaveAttribute("aria-current", "page");
  }

  await openAs(page, member, "/home");
  await expect(await link()).toHaveCount(0);
});
