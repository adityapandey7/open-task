// E11 S93: personal data requests. One test per acceptance criterion (an Admin's
// access copy holds that person's data; a confirmed erasure anonymises them and
// keeps the task history readable; a non-Admin is refused) plus the other states
// of the mockup, each captured to e2e/__screenshots__/S93-<project>-<state>.png.
// Workspaces are seeded through the database. The access copy is the
// `dataRequest.access` job, driven through POST /api/jobs/run with the test clock
// and limited to this request's jobs (x-test-job-prefix), so parallel tests and
// --repeat-each never run each other's.
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addClient,
  addComment,
  addMember,
  addRawLog,
  addTaskLog,
  addTasks,
  newAdmin,
  openAs,
  shot,
  signIn,
  type Member,
} from "./client-work-db";
import { breakServerCalls, expectSizeLine, isNarrow } from "./helpers";
import { saveScreenshot } from "./screenshot";
import { emptySummary, summaryText } from "../src/lib/data-requests";
import { unzipText } from "../tests/support/unzip";

const hex = () => randomBytes(8).toString("hex");
const MINUTE = 60_000;
const LIST = "/settings/data-requests";
const JOBS = "/api/jobs/run";

// A page left by a client-side move stays in the document, hidden: only the one shown.
const root = (page: Page) => page.locator("main .xp:visible");
const statusLine = (page: Page, text: string | RegExp) =>
  root(page).locator(".xp-status").filter({ hasText: text });
const alertWith = (page: Page, text: string | RegExp) =>
  root(page).getByRole("alert").filter({ hasText: text });
const noteWith = (page: Page, text: string | RegExp) =>
  root(page).getByRole("note").filter({ hasText: text });
const personField = (page: Page) => root(page).getByRole("combobox", { name: "Person" });
const kindRadio = (page: Page, name: "Access copy" | "Erasure") =>
  root(page).getByRole("radio", { name });
const dialog = (page: Page) => page.getByRole("alertdialog");

/** A workspace with a person who has written things, and a task they touched. */
async function seed() {
  const admin = await newAdmin();
  const client = await addClient(admin, `Northwind ${hex()}`);
  const meera = await addMember(admin, "Meera Iyer", "MEMBER");
  const title = `Plan the launch ${hex()}`;
  const [key] = await addTasks(admin, [
    { title, owner: meera, clientId: client, description: `Meera's plan ${hex()}` },
  ]);
  const comment = `Call me on 9${Math.floor(Math.random() * 1e9)} ${hex()}`;
  await addComment(admin, key, meera, comment, "INTERNAL", "2026-12-10T09:00:00Z");
  await addComment(admin, key, admin, `Thanks Meera, noted ${hex()}`, "INTERNAL", "2026-12-10T10:00:00Z");
  await addRawLog(admin, key, "checklist", null, `Ring ${meera.email}`, "2026-12-10T11:00:00Z");
  await addTaskLog(admin, key, "status", "In progress", "2026-12-10T12:00:00Z", { by: meera, old: "Not started" });
  await query(
    `INSERT INTO notifications (id, workspace_id, recipient_id, event, task_id, dedupe_key)
     SELECT $1, $2, $3, 'ASSIGNED'::"NotificationEvent", id, $4 FROM tasks WHERE workspace_id = $2 AND number = $5`,
    [randomUUID(), admin.workspaceId, meera.membershipId, `assigned:${hex()}`, Number(key.slice(2))],
  );
  await query(
    `INSERT INTO sessions (id, session_token, user_id, expires) VALUES ($1, $2, $3, now() + interval '1 day')`,
    [randomUUID(), randomUUID(), meera.userId],
  );
  return { admin, meera, title, key, comment };
}

interface RequestRow {
  id: string;
  kind: string;
  status: string;
  failure: string | null;
  number: number;
  storage_key: string | null;
  summary: string | null;
}
const requests = (workspaceId: string) =>
  query<RequestRow>(
    `SELECT id, kind::text, status::text, failure, number, storage_key, summary
     FROM data_requests WHERE workspace_id = $1 ORDER BY number`,
    [workspaceId],
  );
const latest = async (workspaceId: string) => (await requests(workspaceId)).at(-1)!;

const runJob = (page: Page, prefix: string, at = Date.now() + MINUTE) =>
  page.request.post(JOBS, {
    headers: {
      authorization: `Bearer ${process.env.E2E_CRON_SECRET}`,
      "x-test-now": new Date(at).toISOString(),
      "x-test-job-prefix": prefix,
    },
  });

/** A change to the comments table can meet another test's inserts; try again if the database says deadlock. */
async function ddl(sql: string) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await query(sql);
    } catch (error) {
      if (attempt >= 5 || (error as { code?: string }).code !== "40P01") throw error;
      await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
    }
  }
}

/** Picks a person in the combobox by typing part of their email. */
async function choose(page: Page, who: Member) {
  await personField(page).fill(who.email.split("@")[0]);
  await root(page).getByRole("option").filter({ hasText: who.email }).click();
}

async function openNew(page: Page, admin: Member) {
  await openAs(page, admin, `${LIST}/new`);
  await expect(root(page).getByRole("heading", { level: 1, name: "New personal data request" })).toBeVisible();
}

/** The viewport only: what a dialog's scrim covers. */
async function viewportShot(page: Page, state: string) {
  await page.screenshot({
    path: `e2e/__screenshots__/S93-${test.info().project.name}-${state}.png`,
  });
}

// ---- Criterion 1: an Admin runs an access request and the person's data is exported ----

test("an Admin asks for an access copy and downloads a zip of that person's data only", async ({ page }) => {
  const world = await seed();
  const { admin, meera } = world;
  const other = await seed(); // another workspace, whose data must not appear

  await openAs(page, admin, "/settings");
  const entry = page.locator("main li.row").filter({ hasText: "Personal data requests" });
  await expect(entry).toContainText("Give a person a copy of their data, or erase it.");
  await entry.getByRole("link", { name: "Personal data requests" }).click();
  await expect(root(page).getByRole("heading", { level: 1, name: "Personal data requests" })).toBeVisible();

  // Mockup 1: nothing asked yet.
  await expect(root(page).getByText("No requests yet.")).toBeVisible();
  await expect(statusLine(page, "No requests have been made.")).toBeVisible();
  await shot(page, "S93", "empty");

  await root(page).getByRole("link", { name: "New request" }).click();
  await expect(root(page).getByRole("heading", { level: 1, name: "New personal data request" })).toBeVisible();
  // Mockup 3: nothing chosen, the button says why it waits.
  const go = root(page).getByRole("button", { name: "Continue", exact: true });
  await expect(go).toHaveAttribute("aria-disabled", "true");
  await expect(root(page)).toContainText("Choose a person and a request type.");
  await expect(personField(page)).toHaveValue("");
  // S138: the hint keeps its distance from the field below it.
  const hint = (await root(page).locator("p.dr-hint").boundingBox())!;
  expect((await personField(page).boundingBox())!.y - (hint.y + hint.height)).toBeCloseTo(8, 0);
  await shot(page, "S93", "start");
  await personField(page).fill("meera");
  await expect(root(page).getByRole("option")).toHaveCount(1);
  await shot(page, "S93", "start-search");
  // Only this workspace's people are offered.
  await personField(page).fill(other.meera.email.split("@")[0]);
  await expect(root(page).getByText("No one matches.")).toBeVisible();

  await choose(page, meera);
  await expect(personField(page)).toHaveValue(`Meera Iyer (${meera.email})`);
  await kindRadio(page, "Access copy").check();
  await go.click();
  await expect(root(page).getByRole("heading", { level: 1, name: "Access copy for Meera Iyer" })).toBeVisible();

  // Mockup 7b: being made.
  await expect(root(page).getByRole("heading", { name: "Preparing" })).toBeVisible();
  await expect(root(page).getByRole("progressbar", { name: "Access copy progress" })).toBeVisible();
  await expect(statusLine(page, /Preparing the access copy for Meera Iyer/)).toBeVisible();
  await shot(page, "S93", "progress-access");
  const started = await latest(admin.workspaceId);
  expect(started).toMatchObject({ kind: "ACCESS", status: "PREPARING" });

  const answer = await runJob(page, `dataRequest.access:${started.id}`);
  expect(answer.status()).toBe(200);
  // Mockup 8: ready, with its download.
  const downloadLink = root(page).getByRole("link", { name: "Download" });
  await expect(downloadLink).toBeVisible({ timeout: 20_000 });
  await expect(root(page).getByRole("status").filter({ hasText: "The access copy is ready." })).toBeVisible();
  await expect(root(page).locator(".xp-badge")).toHaveText("Done");
  await expect(root(page)).toContainText("Meera Iyer, Member");
  await expect(statusLine(page, /Access copy ready/)).toBeVisible();
  await expectSizeLine(page, root(page).locator(".xp-file"));
  await shot(page, "S93", "done-access");

  const saved = page.waitForEvent("download");
  await downloadLink.click();
  const file = await saved;
  expect(file.suggestedFilename()).toMatch(/\.zip$/);
  const entries = unzipText(await readFile((await file.path())!));
  expect(entries["csv/profile.csv"]).toContain(meera.email);
  expect(entries["csv/comments.csv"]).toContain(world.comment);
  expect(entries["csv/notifications.csv"]).toContain("ASSIGNED");
  expect(entries["csv/activity.csv"]).toContain("In progress");
  // S143: what was sent to her and where she is signed in, and the README says so.
  expect(entries["csv/sessions.csv"].trim().split("\n")).toHaveLength(2);
  expect(entries["csv/emails-sent-to-them.csv"]).toContain("subject");
  expect(entries["README.txt"]).toContain("csv/emails-sent-to-them.csv   Emails the app sent to them");
  // What someone else wrote about her, even naming her, is not hers.
  expect(entries["csv/activity.csv"]).not.toContain("Ring ");
  const everything = Object.values(entries).join("\n");
  for (const foreign of [admin.email, other.meera.email, other.comment, other.title, `Thanks Meera`]) {
    expect(everything, foreign).not.toContain(foreign);
  }
  // An access copy changes nothing about the person.
  const [user] = await query<{ email: string; erased_at: Date | null }>(
    "SELECT email, erased_at FROM users WHERE id = $1",
    [meera.userId],
  );
  expect(user).toMatchObject({ email: meera.email, erased_at: null });

  // Mockup 2: the list now shows the request.
  await page.goto(LIST);
  await expect(root(page).locator("table.dr-hist tbody tr")).toHaveCount(1);
  const row = root(page).locator("table.dr-hist tbody tr").first();
  await expect(row).toContainText("Meera Iyer");
  await expect(row).toContainText("Access copy");
  await expect(row.locator(".xp-badge")).toHaveText("Done");
  await expect(statusLine(page, "1 request.")).toBeVisible();
  await shot(page, "S93", "history");
});

// ---- Criterion 2: a confirmed erasure anonymises the person and keeps the history consistent ----

test("a confirmed erasure anonymises the person, ends their access and keeps task history readable", async ({
  page,
  browser,
}) => {
  const world = await seed();
  const { admin, meera } = world;
  await openNew(page, admin);
  await choose(page, meera);
  await kindRadio(page, "Erasure").check();

  // Mockup 4: what would change, before anything is asked.
  const preview = noteWith(page, "What this would change for Meera Iyer");
  await expect(preview).toBeVisible();
  await expect(preview).toContainText("1 comment");
  await expect(preview).toContainText("1 notification");
  await expect(preview).toContainText("1 sign-in session");
  await expect(root(page).getByRole("button", { name: "Continue to erasure" })).not.toHaveAttribute("aria-disabled", "true");
  await shot(page, "S93", "start-erasure");

  // Mockup 5: the confirmation, with the red button waiting for the exact email.
  await root(page).getByRole("button", { name: "Continue to erasure" }).click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole("heading", { name: "Erase Meera Iyer? This cannot be undone." })).toBeVisible();
  await expect(dialog(page).getByRole("button", { name: "Cancel" })).toBeFocused();
  const erase = dialog(page).getByRole("button", { name: "Erase Meera Iyer" });
  await expect(erase).toHaveAttribute("aria-disabled", "true");
  const backups = "Backups are not rewritten. Each one is deleted after about 30 days, and the old data with it.";
  await expect(dialog(page)).toContainText(backups);
  await expect(dialog(page)).toContainText("stored copies of sent emails and WhatsApp messages");
  await viewportShot(page, "dialog");

  // A near miss keeps it waiting and says why.
  const typed = dialog(page).getByLabel(/Type .* to confirm/);
  await typed.fill(meera.email.slice(0, -1));
  await typed.blur();
  await expect(dialog(page)).toContainText("That is not their email.");
  await expect(erase).toHaveAttribute("aria-disabled", "true");
  await erase.click({ force: true });
  expect((await requests(admin.workspaceId)).length).toBe(0);

  // Mockup 6: the exact email enables it.
  await typed.fill(meera.email);
  await expect(erase).not.toHaveAttribute("aria-disabled", "true");
  await viewportShot(page, "dialog-ready");
  await erase.click();
  await expect(root(page).getByRole("heading", { level: 1, name: "Erasure of Erased person" })).toBeVisible();

  // Mockup 9: done, with what was removed and what stays.
  await expect(root(page).getByRole("status").filter({ hasText: "The erasure is complete." })).toBeVisible();
  await expect(root(page).locator(".dr-box.gone")).toContainText("1 comment");
  await expect(root(page).locator(".dr-box.gone")).toContainText("Their name and words in sent messages");
  await expect(root(page).locator(".dr-box.stay")).toContainText("1 task and 1 history entry");
  await expect(root(page)).toContainText(backups);
  await expect(root(page)).toContainText("Erased person, Member");
  await expect(root(page)).not.toContainText("Meera");
  await expect(root(page)).not.toContainText(meera.email);
  await shot(page, "S93", "done-erasure");

  const [user] = await query<{ name: string; email: string; erased_at: Date | null }>(
    "SELECT name, email, erased_at FROM users WHERE id = $1",
    [meera.userId],
  );
  expect(user.name).toBe("Erased person");
  expect(user.email).toMatch(/^erased-[0-9a-f]{16}@erased\.invalid$/);
  expect(user.erased_at).not.toBeNull();
  const sessions = await query("SELECT 1 FROM sessions WHERE user_id = $1", [meera.userId]);
  expect(sessions).toHaveLength(0);
  const bodies = await query<{ body: string }>("SELECT body FROM comments WHERE author_id = $1", [meera.membershipId]);
  expect(bodies.map((b) => b.body)).toEqual(["[Removed on request]"]);
  const [description] = await query<{ description: string }>(
    "SELECT description FROM tasks WHERE workspace_id = $1 AND number = $2",
    [admin.workspaceId, Number(world.key.slice(2))],
  );
  // The description was written when the task was seeded, with no history of its author: it stays.
  expect(description.description).toContain("Meera's plan");
  const audit = await latest(admin.workspaceId);
  expect(audit).toMatchObject({ kind: "ERASURE", status: "DONE" });
  expect(JSON.stringify(audit)).not.toContain(meera.email);
  expect(JSON.stringify(audit)).not.toContain("Meera");

  // The task and its history still read correctly for the Admin, with the erased name.
  await openAs(page, admin, `/tasks/${world.key}`);
  await expect(page.locator("main h1")).toContainText(world.title);
  await page.getByRole("tab", { name: "Comments" }).click();
  const panel = page.getByRole("tabpanel");
  await expect(panel).toContainText("Thanks Meera, noted");
  await expect(panel).toContainText("[Removed on request]");
  await expect(panel).not.toContainText(world.comment);

  // The erased person can no longer sign in: a session made for them is refused.
  const refused = await browser.newContext();
  const stray = await refused.newPage();
  await signInRaw(stray, meera);
  await stray.goto("/home");
  await expect(stray).toHaveURL(/\/sign-in|\/login/);
  await refused.close();
});

async function signInRaw(page: Page, user: Member) {
  const baseURL = test.info().project.use.baseURL!;
  const value = randomUUID();
  await query(
    `INSERT INTO sessions (id, session_token, user_id, expires) VALUES ($1, $2, $3, now() + interval '1 day')`,
    [randomUUID(), value, user.userId],
  );
  await page.context().addCookies([{ name: "authjs.session-token", value, url: baseURL }]);
}

// ---- Criterion 3: a non-Admin is denied for both ----

test("a Manager, a Member and a client user are refused: the list, the form, the download", async ({ page }) => {
  const world = await seed();
  const { admin } = world;
  const manager = await addMember(admin, "Arjun Mehta", "MANAGER");
  const client = await addMember(admin, "Dev Client", "CLIENT");
  const [id] = [randomUUID()];
  await query(
    `INSERT INTO data_requests (id, workspace_id, number, kind, status, requested_by_id, subject_membership_id,
       subject_role, step, progress, updated_at)
     VALUES ($1, $2, 1, 'ACCESS', 'PREPARING', $3, $4, 'MEMBER', 'gathering', 0, now())`,
    [id, admin.workspaceId, admin.membershipId, world.meera.membershipId],
  );

  await openAs(page, manager, LIST);
  // Mockup 14.
  await expect(page.getByRole("heading", { level: 1, name: "Only Admins can handle personal data requests" })).toBeVisible();
  await expect(root(page)).toContainText("Your role is Manager.");
  await expect(root(page).getByRole("link", { name: "Back to My Work" })).toBeVisible();
  await expect(root(page).getByRole("button", { name: "New request" })).toHaveCount(0);
  await shot(page, "S93", "non-admin");

  for (const who of [manager, world.meera]) {
    await signIn(page, who);
    for (const path of [LIST, `${LIST}/new`, `${LIST}/${id}`]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).not.toContainText("Access copy for");
      await expect(root(page)).not.toContainText(world.meera.email);
      await expect(root(page).getByRole("combobox", { name: "Person" })).toHaveCount(0);
    }
    const download = await page.request.get(`/api/data-requests/${id}`);
    expect(download.status()).toBe(404);
  }
  // A client user cannot reach Settings at all; the download route says the same as for anyone.
  await signIn(page, client);
  expect((await page.request.get(`/api/data-requests/${id}`)).status()).toBe(404);
  expect((await page.request.get(`/api/data-requests/${randomUUID()}`)).status()).toBe(404);
  // Nothing was started by any of this.
  expect((await requests(admin.workspaceId)).length).toBe(1);
});

// ---- The other states of the mockup ----

test("a request that is running shows its progress, and an erasure shows plain busy text", async ({ page }) => {
  const world = await seed();
  const { admin, meera } = world;
  const id = randomUUID();
  await query(
    `INSERT INTO data_requests (id, workspace_id, number, kind, status, requested_by_id, subject_membership_id,
       subject_role, step, progress, updated_at)
     VALUES ($1, $2, 1, 'ERASURE', 'PREPARING', $3, $4, 'MEMBER', 'gathering', 0, now())`,
    [id, admin.workspaceId, admin.membershipId, meera.membershipId],
  );
  await openAs(page, admin, `${LIST}/${id}`);
  // Mockup 7a.
  await expect(root(page).getByRole("heading", { level: 1, name: "Erasure of Meera Iyer" })).toBeVisible();
  await expect(root(page).getByRole("heading", { name: "Erasing" })).toBeVisible();
  await expect(root(page).locator(".xp-badge")).toHaveText("In progress");
  await expect(root(page)).toContainText("Please keep this page open");
  await expect(statusLine(page, "Erasing Meera Iyer.")).toBeVisible();
  await shot(page, "S93", "progress-erasure");
  await page.goto(LIST);
  await expect(statusLine(page, "1 request. 1 preparing.")).toBeVisible();
});

test("an access copy part way shows the step it is at", async ({ page }) => {
  const { admin, meera } = await seed();
  const id = randomUUID();
  await query(
    `INSERT INTO data_requests (id, workspace_id, number, kind, status, requested_by_id, subject_membership_id,
       subject_role, step, progress, updated_at)
     VALUES ($1, $2, 8, 'ACCESS', 'PREPARING', $3, $4, 'MEMBER', 'writing', 40, now())`,
    [id, admin.workspaceId, admin.membershipId, meera.membershipId],
  );
  await openAs(page, admin, `${LIST}/${id}`);
  // Mockup 7b, at 40 percent with the first step done.
  await expect(root(page).locator(".xp-badge")).toHaveText("Preparing");
  await expect(root(page).getByRole("progressbar", { name: "Access copy progress" })).toHaveAttribute(
    "aria-valuenow",
    "40",
  );
  const steps = root(page).locator(".xp-steps li");
  await expect(steps).toHaveText(["Records about Meera gathered", "Writing spreadsheets", "Packing the zip file"]);
  await expect(steps.nth(0).locator("svg.xp-ic")).toBeVisible();
  await expect(steps.nth(1).locator(".xp-spin")).toBeVisible();
  await expect(statusLine(page, "Preparing the access copy for Meera Iyer, 40 percent")).toBeVisible();
  await shot(page, "S93", "progress-access-40");
});

// Mockup 2 in full (S138).
test("the history shows requests that are preparing, failed, expired and done, and counts them", async ({ page }) => {
  const admin = await newAdmin();
  const rahul = await addMember(admin, "Rahul Mehta", "ADMIN");
  const company = `Kapoor Interiors ${hex()}`;
  const client = await addClient(admin, company);
  const jonas = await addMember(admin, "Jonas Weber", "CLIENT", client);
  const nair = await addMember(admin, "Priya Nair", "MEMBER");
  const gone = await addMember(admin, "Dev Rao", "MEMBER");
  const karan = await addMember(admin, "Karan Shah", "MEMBER");
  const meera = await addMember(admin, "Meera Kapoor", "CLIENT", client);
  await query(
    "UPDATE users SET name = 'Erased person', email = $2, erased_at = now() WHERE id = $1",
    [gone.userId, `erased-${hex()}@erased.invalid`],
  );
  const add = (number: number, at: string, by: Member, who: Member, role: string, rest: Record<string, unknown>) => {
    const row: Record<string, unknown> = {
      id: randomUUID(),
      workspace_id: admin.workspaceId,
      number,
      created_at: at,
      updated_at: new Date(),
      requested_by_id: by.membershipId,
      subject_membership_id: who.membershipId,
      subject_role: role,
      ...rest,
    };
    const names = Object.keys(row);
    return query(
      `INSERT INTO data_requests (${names.join(", ")}) VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")})`,
      Object.values(row),
    );
  };
  const file = { step: "packing", progress: 100, file_name: "copy.zip", finished_at: "2026-12-09T03:45:00Z" };
  await add(4, "2026-12-02T12:00:00Z", rahul, jonas, "CLIENT", {
    ...file,
    kind: "ACCESS",
    status: "READY",
    storage_key: `e2e/${randomUUID()}.zip`,
    size: 1200,
    table_count: 5,
    record_count: 12,
    expires_at: new Date(Date.now() + 60 * MINUTE),
  });
  await add(5, "2026-12-09T03:42:00Z", admin, nair, "MEMBER", {
    ...file,
    kind: "ACCESS",
    status: "EXPIRED",
    expires_at: "2026-12-10T03:45:00Z",
  });
  await add(6, "2026-12-14T10:18:00Z", rahul, gone, "MEMBER", {
    kind: "ERASURE",
    status: "DONE",
    summary: summaryText(emptySummary()),
    finished_at: "2026-12-14T10:19:00Z",
  });
  await add(7, "2026-12-21T04:35:00Z", admin, karan, "MEMBER", {
    kind: "ERASURE",
    status: "FAILED",
    failure: "comments",
    finished_at: "2026-12-21T04:36:00Z",
  });
  await add(8, "2026-12-21T05:50:00Z", admin, meera, "CLIENT", {
    kind: "ACCESS",
    status: "PREPARING",
    step: "writing",
    progress: 40,
  });

  await openAs(page, admin, LIST);
  const rows = root(page).locator("table.dr-hist tbody tr");
  await expect(rows).toHaveCount(5);
  const expected = [
    ["Meera Kapoor", `Client, ${company}`, "Access copy", "You", "Preparing", "xp-badge warn"],
    ["Karan Shah", "Member", "Erasure", "You", "Failed", "xp-badge bad"],
    ["Erased person", "Ref DR-0006", "Erasure", "Rahul Mehta", "Done", "xp-badge"],
    ["Priya Nair", "Member", "Access copy", "You", "Expired", "xp-badge plain"],
    ["Jonas Weber", `Client, ${company}`, "Access copy", "Rahul Mehta", "Done", "xp-badge"],
  ];
  for (const [index, [person, detail, kind, by, badge, look]] of expected.entries()) {
    const cells = rows.nth(index).locator("td");
    await expect(cells.nth(0).getByRole("link")).toHaveText(person);
    await expect(cells.nth(0).locator("small")).toHaveText(detail);
    await expect(cells.nth(1)).toContainText(kind);
    await expect(cells.nth(2)).toHaveText(by);
    // A phone has no room for who ran it.
    await expect(cells.nth(2)).toBeVisible({ visible: !isNarrow(page) });
    await expect(cells.nth(3).locator(".xp-badge")).toHaveText(badge);
    await expect(cells.nth(3).locator(".xp-badge")).toHaveClass(look);
  }
  await expect(statusLine(page, /^5 requests\. 1 preparing, 1 failed\.$/)).toBeVisible();
  await shot(page, "S93", "history-full");

  // The failed one gives its reference to quote.
  await rows.nth(1).getByRole("link", { name: "Karan Shah" }).click();
  await expect(alertWith(page, "The erasure did not finish.")).toContainText("quote reference DR-0007");
});

test("an erasure that fails changes nothing, says where it stopped, and Try again finishes it", async ({ page }) => {
  const world = await seed();
  const { admin, meera } = world;
  // The database refuses to change a comment of this workspace, as a real fault would.
  const guard = `fail_${hex()}`;
  await ddl(
    `CREATE FUNCTION ${guard}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused for the test'; END; $$`,
  );
  await ddl(
    `CREATE TRIGGER ${guard} BEFORE UPDATE ON comments FOR EACH ROW WHEN (OLD.workspace_id = '${admin.workspaceId}') EXECUTE FUNCTION ${guard}()`,
  );
  try {
    await openNew(page, admin);
    await choose(page, meera);
    await kindRadio(page, "Erasure").check();
    await expect(noteWith(page, "What this would change")).toBeVisible();
    await root(page).getByRole("button", { name: "Continue to erasure" }).click();
    await dialog(page).getByLabel(/Type .* to confirm/).fill(meera.email);
    await dialog(page).getByRole("button", { name: "Erase Meera Iyer" }).click();

    // Mockup 10.
    await expect(root(page).getByRole("heading", { level: 1, name: "Erasure of Meera Iyer" })).toBeVisible();
    const failed = alertWith(page, "The erasure did not finish.");
    await expect(failed).toBeVisible();
    await expect(failed).toContainText("while redacting comments");
    await expect(failed).toContainText("everything was rolled back");
    await expect(failed).toContainText("they can still sign in");
    await expect(failed).toContainText(/reference DR-0001/);
    await expect(root(page).locator(".xp-badge")).toHaveText("Failed");
    await expect(statusLine(page, "Erasure failed. Nothing was changed. Try again.")).toBeVisible();
    await shot(page, "S93", "failed");

    const [still] = await query<{ name: string; email: string; erased_at: Date | null }>(
      "SELECT name, email, erased_at FROM users WHERE id = $1",
      [meera.userId],
    );
    expect(still).toMatchObject({ name: "Meera Iyer", email: meera.email, erased_at: null });
    expect(await query("SELECT 1 FROM sessions WHERE user_id = $1", [meera.userId])).toHaveLength(1);
    expect(await latest(admin.workspaceId)).toMatchObject({ status: "FAILED", failure: "comments" });

    // The cause goes away; Try again asks for the email again and finishes the same request.
    await ddl(`DROP TRIGGER ${guard} ON comments`);
    await failed.getByRole("button", { name: "Try again" }).click();
    await expect(dialog(page)).toBeVisible();
    await dialog(page).getByLabel(/Type .* to confirm/).fill(meera.email);
    await dialog(page).getByRole("button", { name: "Erase Meera Iyer" }).click();
    await expect(root(page).getByRole("status").filter({ hasText: "The erasure is complete." })).toBeVisible();
    expect(await requests(admin.workspaceId)).toHaveLength(1);
    expect(await latest(admin.workspaceId)).toMatchObject({ status: "DONE", failure: null });
  } finally {
    await ddl(`DROP TRIGGER IF EXISTS ${guard} ON comments`);
    await ddl(`DROP FUNCTION IF EXISTS ${guard}()`);
  }
});

test("the last active Admin cannot be erased: the start screen says so and nothing is asked", async ({ page }) => {
  const world = await seed();
  const { admin } = world;
  await openNew(page, admin);
  await personField(page).fill(admin.email.split("@")[0]);
  await root(page).getByRole("option").filter({ hasText: admin.email }).click();
  await kindRadio(page, "Erasure").check();
  // Mockup 11.
  const refusal = alertWith(page, "is the last active Admin and cannot be erased.");
  await expect(refusal).toBeVisible();
  await expect(refusal).toContainText("A workspace must always have an Admin.");
  await expect(statusLine(page, /is the last active Admin and cannot be erased\./)).toBeVisible();
  const next = root(page).getByRole("button", { name: "Continue to erasure" });
  await expect(next).toHaveAttribute("aria-disabled", "true");
  await shot(page, "S93", "refused-last-admin");
  await next.click({ force: true });
  await expect(dialog(page)).toHaveCount(0);
  expect(await requests(admin.workspaceId)).toHaveLength(0);
  // An access copy for themself is still allowed.
  await kindRadio(page, "Access copy").check();
  await expect(refusal).toHaveCount(0);
  await root(page).getByRole("button", { name: "Continue", exact: true }).click();
  await expect(root(page).getByRole("heading", { level: 1, name: /^Access copy for / })).toBeVisible();
});

test("you cannot erase your own account when another Admin exists", async ({ page }) => {
  const world = await seed();
  const { admin } = world;
  await addMember(admin, "Second Admin", "ADMIN");
  await openNew(page, admin);
  await personField(page).fill(admin.email.split("@")[0]);
  await root(page).getByRole("option").filter({ hasText: admin.email }).click();
  await kindRadio(page, "Erasure").check();
  // Mockup 12.
  const refusal = alertWith(page, "You cannot erase your own account.");
  await expect(refusal).toBeVisible();
  await expect(refusal).toContainText("Ask another Admin to run this request.");
  await expect(statusLine(page, "You cannot erase your own account.")).toBeVisible();
  await expect(root(page).getByRole("button", { name: "Continue to erasure" })).toHaveAttribute("aria-disabled", "true");
  await shot(page, "S93", "refused-self");
  expect(await requests(admin.workspaceId)).toHaveLength(0);
  const [{ erased_at }] = await query<{ erased_at: Date | null }>("SELECT erased_at FROM users WHERE id = $1", [admin.userId]);
  expect(erased_at).toBeNull();
});

test("a person who disappeared since the page was opened is reported, and no request is made", async ({ page }) => {
  const world = await seed();
  const { admin } = world;
  const email = `invited-${hex()}@brightlane.in`;
  const invitation = randomUUID();
  await query(
    `INSERT INTO invitations (id, workspace_id, email, role, invited_by_id, token_hash, expires)
     VALUES ($1, $2, $3, 'MANAGER', $4, $5, now() + interval '1 day')`,
    [invitation, admin.workspaceId, email, admin.membershipId, hex()],
  );
  await openNew(page, admin);
  await personField(page).fill(email.split("@")[0]);
  const option = root(page).getByRole("option").filter({ hasText: email });
  await expect(option).toContainText("Invited manager");
  // Someone else removes the invitation while this page is open.
  await query("DELETE FROM invitations WHERE id = $1", [invitation]);
  await option.click();
  await kindRadio(page, "Erasure").check();
  // Mockup 13.
  const missing = alertWith(page, /We could not find that person in Brightlane Studio\./);
  await expect(missing).toBeVisible();
  await expect(missing).toContainText("No request was made.");
  const wrong = root(page).locator("p.dr-err");
  await expect(wrong).toHaveText("Choose a person from the list.");
  await expect(wrong).toHaveCSS("color", "rgb(165, 42, 30)");
  await expect(personField(page)).toHaveAttribute("aria-invalid", "true");
  // S138: the field is emptied, the choice of Erasure stays, and the button waits.
  await expect(personField(page)).toHaveValue("");
  await expect(root(page).locator("p.dr-hint")).toHaveCount(0);
  await expect(kindRadio(page, "Erasure")).toBeChecked();
  await expect(root(page).getByRole("button", { name: "Continue", exact: true })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(root(page).getByRole("button", { name: "Continue to erasure" })).toHaveCount(0);
  await expect(statusLine(page, "That person could not be found. No request was made.")).toBeVisible();
  await shot(page, "S93", "refused-not-found");
  expect(await requests(admin.workspaceId)).toHaveLength(0);
});

test("a request that cannot be sent says so and changes nothing", async ({ page }) => {
  const world = await seed();
  const { admin, meera } = world;
  await openNew(page, admin);
  await choose(page, meera);
  await kindRadio(page, "Access copy").check();
  const mend = await breakServerCalls(page);
  await root(page).getByRole("button", { name: "Continue", exact: true }).click();
  await expect(alertWith(page, "We could not start the request.")).toBeVisible();
  expect(await requests(admin.workspaceId)).toHaveLength(0);
  await mend();
  await root(page).getByRole("button", { name: "Continue", exact: true }).click();
  await expect(root(page).getByRole("heading", { level: 1, name: "Access copy for Meera Iyer" })).toBeVisible();
});

test("an expired access copy says so and keeps the record", async ({ page }) => {
  const world = await seed();
  const { admin, meera } = world;
  const id = randomUUID();
  await query(
    `INSERT INTO data_requests (id, workspace_id, number, kind, status, requested_by_id, subject_membership_id,
       subject_role, step, progress, file_name, finished_at, expires_at, updated_at)
     VALUES ($1, $2, 1, 'ACCESS', 'EXPIRED', $3, $4, 'MEMBER', 'packing', 100, 'meera-access.zip',
       now() - interval '2 days', now() - interval '1 day', now())`,
    [id, admin.workspaceId, admin.membershipId, meera.membershipId],
  );
  await openAs(page, admin, `${LIST}/${id}`);
  await expect(root(page).getByRole("status").filter({ hasText: "This access copy has expired." })).toBeVisible();
  await expect(root(page).getByRole("link", { name: "Download" })).toHaveCount(0);
  await expect(root(page).locator(".xp-badge")).toHaveText("Expired");
  await saveScreenshot(page, "S93", "expired");
  expect((await page.request.get(`/api/data-requests/${id}`)).status()).toBe(404);
});
