// S22 and S34: deliverable versions as a file or a link, and S21's download
// checks over HTTP.
import { expect, test, type Page } from "@playwright/test";
import { readdir, readFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { join } from "node:path";
import { createSession, query, type TestUser } from "./auth-db";
import {
  addApproval,
  addClientUser,
  addMember,
  addTasks,
  addVersion,
  alert,
  openAs,
  shot,
  signIn,
  studio,
} from "./client-work-db";
import { breakServerCalls, button, captureCall, heading } from "./helpers";

async function seeded() {
  const all = await studio();
  const { admin, greenleaf } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const dev = await addMember(admin, "Dev Patel", "MEMBER");
  const farah = await addMember(admin, "Farah Khan", "GUEST");
  await addTasks(admin, [
    {
      title: "Design Diwali hamper banner set",
      description: "Three sizes for the website and two for social.",
      owner: neha,
      clientId: greenleaf,
      status: "In progress",
    },
    { title: "Guest's own task", owner: farah, clientId: greenleaf },
  ]);
  return { ...all, neha, dev, farah };
}

const watch = (workspaceId: string, membershipId: string) =>
  query(
    `INSERT INTO task_watchers (id, workspace_id, task_id, membership_id)
     SELECT gen_random_uuid()::text, workspace_id, id, $2 FROM tasks
     WHERE workspace_id = $1 AND number = 1`,
    [workspaceId, membershipId],
  );

const stored = (workspaceId: string) =>
  query<{ id: string; kind: string; file_name: string; url: string }>(
    "SELECT id, kind, file_name, url FROM deliverables WHERE workspace_id = $1 ORDER BY version",
    [workspaceId],
  );

const panel = (page: Page) =>
  page.locator('main section[aria-label="Deliverable"]');
const versions = (page: Page) => panel(page).locator("ol.vers > li");
const titles = (page: Page) =>
  versions(page).getByRole("heading", { level: 3 });
const adding = (page: Page) =>
  page.getByRole("dialog", { name: "Add new version" });
const file = (page: Page) =>
  adding(page).getByLabel("File", { exact: true });
const linkBox = (page: Page) =>
  adding(page).getByLabel("Link", { exact: true });
const submit = (page: Page) =>
  adding(page).getByRole("button", { name: "Add version", exact: true });

const PDF = Buffer.from(`%PDF-1.7\n${"x".repeat(5000)}`);
const NAME = "दीवाली banners (v1) 'final'.pdf";

/** Chooses a file in the open dialog, also when another one was chosen. */
async function choose(page: Page, name: string, buffer: Buffer) {
  const other = adding(page).getByRole("button", {
    name: "Choose a different file",
  });
  if (await other.isVisible()) await other.click();
  await file(page).setInputFiles({
    name,
    mimeType: "application/octet-stream",
    buffer,
  });
}

async function addFile(page: Page, name: string, buffer: Buffer) {
  await choose(page, name, buffer);
  await submit(page).click();
}

/**
 * Chooses a file of the given size that is made inside the page. A big file
 * sent from the test would be passed to the browser as base64 (4 s of CPU for
 * 26 MB), which under a loaded machine ran the test out of its time.
 */
async function addGeneratedFile(page: Page, name: string, size: number) {
  const other = adding(page).getByRole("button", {
    name: "Choose a different file",
  });
  if (await other.isVisible()) await other.click();
  await file(page).evaluate(
    (input: HTMLInputElement, made: { name: string; size: number }) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array(made.size)], made.name));
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    },
    { name, size },
  );
  await submit(page).click();
}

async function addLink(page: Page, address: string) {
  await adding(page).getByLabel("A link").check();
  await linkBox(page).fill(address);
  await submit(page).click();
}

const post = async (
  page: Page,
  user: TestUser & { membershipId: string },
  headers: Record<string, string> = {},
  data = PDF,
) =>
  page.request.post("/api/tasks/T-1/deliverable", {
    headers: {
      origin: test.info().project.use.baseURL!,
      "x-screen": user.membershipId,
      "x-file-name": "a.pdf",
      "x-replaces": "",
      "content-type": "application/octet-stream",
      ...headers,
    },
    data,
  });

// S34 criterion 1.
test("a new file or link becomes the next version and earlier ones stay viewable", async ({
  page,
}) => {
  const { admin, neha } = await seeded();
  await openAs(page, neha, "/tasks/T-1");
  await expect(panel(page)).toContainText("No deliverable yet.");
  await shot(page, "S34", "empty");

  // Version 1: a file.
  await button(page, "Add a file").click();
  await expect(adding(page)).toContainText(
    "This will be version 1 of T-1. It is internal only until you send it to the client.",
  );
  await expect(adding(page)).toContainText("One file, up to 25 MB.");
  await choose(page, NAME, PDF);
  await expect(adding(page).getByRole("group", { name: "File" })).toContainText(
    `${NAME}4.9 KB`,
  );
  await shot(page, "S34", "dialog-file");
  await submit(page).click();
  await expect(panel(page).getByRole("status")).toHaveText("Version 1 added.");
  await expect(adding(page)).toHaveCount(0);
  await expect(titles(page)).toHaveText(["Version 1 (current)"]);
  await expect(versions(page).first()).toContainText(NAME);
  await expect(versions(page).first()).toContainText(
    /PDF, 4\.9 KB\. Added by Neha Iyer, \d+ \w+ \d{4}, \d\d:\d\d UTC\. Not shared with the client yet\./,
  );
  await expect(versions(page).first()).toContainText("Internal only");
  await page.reload();
  await expect(titles(page)).toHaveText(["Version 1 (current)"]);
  await shot(page, "S34", "one-version");

  // Version 2: a link. Version 1 is still there, and says why it stays.
  await button(page, "Add new version").click();
  await expect(adding(page)).toContainText(
    "This will be version 2 of T-1. Version 1 stays in the history. It is internal only until you send it to the client.",
  );
  await adding(page).getByLabel("A link").check();
  await shot(page, "S34", "dialog-link");
  const address = "https://www.figma.com/file/8Qk2/diwali-hamper-banners";
  await addLink(page, address);
  await expect(panel(page).getByRole("status")).toHaveText("Version 2 added.");
  await expect(titles(page)).toHaveText([
    "Version 2 (current)",
    "Version 1",
  ]);
  const anchor = versions(page).first().getByRole("link", { name: address });
  await expect(anchor).toHaveAttribute("rel", "noopener noreferrer");
  await expect(anchor).toHaveAttribute("target", "_blank");
  await expect(versions(page).first()).toContainText(
    "Link on www.figma.com. Opens in a new tab.",
  );
  await expect(versions(page).nth(1)).toContainText(
    "Cannot be removed. A newer version has been added.",
  );
  await expect(
    versions(page).first().getByRole("button", { name: "Remove version 2" }),
  ).toBeVisible();
  await expect(panel(page).getByRole("heading", { level: 2 })).toHaveText(
    "Deliverable 2 versions",
  );

  // The earlier file can still be downloaded, under its own name.
  const downloading = page.waitForEvent("download");
  await versions(page)
    .nth(1)
    .getByRole("link", { name: "Download version 1" })
    .click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe(NAME);
  expect(await readFile(await download.path())).toEqual(PDF);
  const href = (await versions(page)
    .nth(1)
    .getByRole("link", { name: "Download version 1" })
    .getAttribute("href"))!;
  const response = await page.request.get(href);
  expect(response.headers()).toMatchObject({
    "content-type": "application/pdf",
    "x-content-type-options": "nosniff",
    "cache-control": "private, no-store",
  });
  expect(response.headers()["content-disposition"]).toContain(
    `filename*=UTF-8''${encodeURIComponent("दीवाली")}%20banners%20%28v1%29`,
  );
  expect(response.headers()["content-disposition"]).toMatch(/^attachment; /);

  // Version 3: another file.
  await button(page, "Add new version").click();
  await addFile(page, "v3.pdf", PDF);
  await expect(titles(page)).toHaveText([
    "Version 3 (current)",
    "Version 2",
    "Version 1",
  ]);
  await expect(titles(page).first()).toBeFocused();
  await shot(page, "S34", "three-versions");
  expect(
    (await stored(admin.workspaceId)).map((row) => row.file_name ?? row.url),
  ).toEqual([NAME, address, "v3.pdf"]);

  // A failed removal changes nothing; then the latest version is removed.
  await button(page, "Remove version 3").click();
  const removing = page.getByRole("dialog", { name: "Remove version 3?" });
  await expect(removing).toContainText("v3.pdf will be removed from T-1.");
  await expect(removing).toContainText(
    "Version 2 becomes the current version, and the next one you add will be version 3.",
  );
  await shot(page, "S34", "confirm-remove");
  const mend = await breakServerCalls(page);
  await removing.getByRole("button", { name: "Remove version 3" }).click();
  await expect(removing.getByRole("alert")).toHaveText(
    "Version 3 was not removed. Please try again.",
  );
  await shot(page, "S34", "remove-failed");
  await mend();
  await removing.getByRole("button", { name: "Remove version 3" }).click();
  await expect(panel(page).getByRole("status")).toHaveText(
    "Version 3 removed.",
  );
  await expect(titles(page)).toHaveText(["Version 2 (current)", "Version 1"]);
  expect(await stored(admin.workspaceId)).toHaveLength(2);

  // Its number is used again.
  await button(page, "Add new version").click();
  await expect(adding(page)).toContainText("This will be version 3 of T-1.");
  await expect(adding(page)).toContainText(
    "Versions 1 and 2 stay in the history.",
  );
});

// S34 criterion 1: what cannot be removed, and the race with sharing.
test("a shared version cannot be removed, and removing one that was just shared is refused", async ({
  page,
}) => {
  const { admin, neha } = await seeded();
  await addVersion(admin, "T-1", {
    version: 1,
    of: "festive-banners-v1.pdf",
    by: neha,
    added: "2026-12-03T15:20:00Z",
    shared: "2026-12-04T11:00:00Z",
  });
  const second = await addVersion(admin, "T-1", {
    version: 2,
    of: "https://www.figma.com/file/8Qk2/festive-sale-banners",
    by: neha,
    added: "2026-12-09T09:40:00Z",
  });
  await openAs(page, neha, "/tasks/T-1");
  await expect(titles(page)).toHaveText(["Version 2 (current)", "Version 1"]);
  await expect(versions(page).nth(1)).toContainText("Shared with client");
  await expect(versions(page).nth(1)).toContainText(
    "Shared with GreenLeaf Foods, 4 Dec 2026, 11:00 UTC.",
  );
  await expect(versions(page).nth(1)).toContainText(
    "Cannot be removed. It was shared with GreenLeaf Foods on 4 Dec 2026, so it stays in the history.",
  );
  await expect(
    versions(page).nth(1).getByRole("button", { name: /Remove/ }),
  ).toHaveCount(0);
  await expect(versions(page).first()).toContainText("Internal only");
  await shot(page, "S34", "shared-history");

  // Someone sends version 2 to the client while this page is open.
  await button(page, "Remove version 2").click();
  await query(
    "UPDATE deliverables SET shared_at = '2026-12-09T10:12:00Z' WHERE id = $1",
    [second],
  );
  await page
    .getByRole("dialog", { name: "Remove version 2?" })
    .getByRole("button", { name: "Remove version 2" })
    .click();
  await expect(panel(page).getByRole("status")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(alert(page).filter({ hasText: "Version 2 was not removed." }))
    .toContainText(
      "It has just been shared with GreenLeaf Foods, so it can no longer be removed.",
    );
  await expect(versions(page).first()).toContainText("Shared with client");
  await expect(
    versions(page).first().getByRole("button", { name: /Remove/ }),
  ).toHaveCount(0);
  await shot(page, "S34", "removal-refused");
  expect(await stored(admin.workspaceId)).toHaveLength(2);
});

// S34: the version being added is numbered by what is there when it is saved.
test("someone else adding a version first renumbers the one being added", async ({
  page,
}) => {
  const { admin, neha } = await seeded();
  await addVersion(admin, "T-1", {
    version: 1,
    of: "https://example.com/one",
    by: neha,
    added: "2026-12-03T15:20:00Z",
  });
  await openAs(page, neha, "/tasks/T-1");
  await button(page, "Add new version").click();
  await expect(adding(page)).toContainText("This will be version 2 of T-1.");
  await adding(page).getByLabel("A link").check();
  await linkBox(page).fill("https://example.com/mine");
  await addVersion(admin, "T-1", {
    version: 2,
    of: "https://example.com/theirs",
    by: admin,
    added: "2026-12-09T09:40:00Z",
  });
  await submit(page).click();
  await expect(adding(page).getByRole("alert")).toContainText(
    "Version 2 was just added by Priya Sharma. Yours will be added as version 3.",
  );
  await expect(adding(page)).toContainText("This will be version 3 of T-1.");
  await expect(linkBox(page)).toHaveValue("https://example.com/mine");
  await shot(page, "S34", "overtaken");
  await submit(page).click();
  await expect(panel(page).getByRole("status")).toHaveText("Version 3 added.");
  await expect(titles(page)).toHaveText([
    "Version 3 (current)",
    "Version 2",
    "Version 1",
  ]);
  expect((await stored(admin.workspaceId)).map((row) => row.url)).toEqual([
    "https://example.com/one",
    "https://example.com/theirs",
    "https://example.com/mine",
  ]);
});

// S34 criterion 2.
test("a decision shows who decided and when, against the version it was made on", async ({
  page,
}) => {
  const { admin, greenleaf, neha, dev } = await seeded();
  const anita = await addClientUser(admin, "Anita Rao", greenleaf);
  const one = await addVersion(admin, "T-1", {
    version: 1,
    of: "festive-banners-v1.pdf",
    by: neha,
    added: "2026-12-03T15:20:00Z",
    shared: "2026-12-04T11:00:00Z",
  });
  const two = await addVersion(admin, "T-1", {
    version: 2,
    of: "festive-banners-v2.pdf",
    by: neha,
    added: "2026-12-07T14:12:00Z",
    shared: "2026-12-08T11:30:00Z",
  });
  const three = await addVersion(admin, "T-1", {
    version: 3,
    of: "https://www.figma.com/file/8Qk2/festive-sale-banners",
    by: neha,
    added: "2026-12-09T09:40:00Z",
    shared: "2026-12-09T09:58:00Z",
  });
  await addVersion(admin, "T-1", {
    version: 4,
    of: "https://example.com/draft",
    by: neha,
    added: "2026-12-09T11:00:00Z",
  });
  await addApproval(admin, "T-1", one, {
    status: "SUPERSEDED",
    requestedBy: admin,
    requested: "2026-12-04T11:00:00Z",
    supersededByVersion: 2,
  });
  await addApproval(admin, "T-1", two, {
    status: "CHANGES_REQUESTED",
    requestedBy: admin,
    requested: "2026-12-08T11:30:00Z",
    decidedBy: anita,
    decided: "2026-12-08T16:20:00Z",
    note: "The headline is too small.\nUse the brand green.",
  });
  await addApproval(admin, "T-1", three, {
    status: "APPROVED",
    requestedBy: admin,
    requested: "2026-12-09T09:58:00Z",
    decidedBy: anita,
    decided: "2026-12-09T10:05:00Z",
    note: "Looks great. Please go live on Friday.",
  });
  await watch(admin.workspaceId, dev.membershipId);

  await openAs(page, admin, "/tasks/T-1");
  await expect(titles(page)).toHaveText([
    "Version 4 (current)",
    "Version 3",
    "Version 2",
    "Version 1",
  ]);
  const [four, v3, v2, v1] = [0, 1, 2, 3].map((n) => versions(page).nth(n));
  await expect(four.locator(".decision")).toHaveCount(0);
  await expect(v3.locator(".decision")).toContainText(
    "Approved by Anita Rao (GreenLeaf Foods), 9 Dec 2026, 10:05 UTC",
  );
  await expect(v3.locator(".decision blockquote")).toHaveText(
    "Looks great. Please go live on Friday.",
  );
  await expect(v2.locator(".decision")).toContainText(
    "Changes requested by Anita Rao (GreenLeaf Foods), 8 Dec 2026, 16:20 UTC",
  );
  await expect(v2.locator(".decision blockquote")).toHaveText(
    "The headline is too small.\nUse the brand green.",
  );
  await expect(v1.locator(".decision")).toHaveText("Superseded by version 2");
  // Version 4 was never shared, so only that one can be removed.
  await expect(
    four.getByRole("button", { name: "Remove version 4" }),
  ).toBeVisible();
  await shot(page, "S34", "decisions");

  // Someone who may only read sees the same decisions, with no actions.
  await openAs(page, dev, "/tasks/T-1");
  await expect(titles(page)).toHaveCount(4);
  await expect(versions(page).nth(1).locator(".decision")).toContainText(
    "Approved by Anita Rao (GreenLeaf Foods), 9 Dec 2026, 10:05 UTC",
  );
  await expect(panel(page).getByRole("button")).toHaveCount(0);
  await expect(panel(page).locator(".vwhy")).toHaveCount(0);
  await expect(panel(page)).not.toContainText("Add new version");
  await shot(page, "S34", "read-only-decisions");
});

test("a version awaiting the client's decision stays so while a newer one is added", async ({
  page,
}) => {
  const { admin, neha } = await seeded();
  const one = await addVersion(admin, "T-1", {
    version: 1,
    of: "festive-banners-v1.pdf",
    by: neha,
    added: "2026-12-03T15:20:00Z",
    shared: "2026-12-04T11:00:00Z",
  });
  await addApproval(admin, "T-1", one, {
    status: "PENDING",
    requestedBy: admin,
    requested: "2026-12-04T11:00:00Z",
  });
  await openAs(page, admin, "/tasks/T-1");
  await expect(versions(page).first().locator(".decision")).toContainText(
    "Awaiting decision.Sent to GreenLeaf Foods by Priya Sharma, 4 Dec 2026, 11:00 UTC",
  );
  await button(page, "Add new version").click();
  await expect(adding(page).getByRole("note")).toHaveText(
    "Version 1 is still awaiting GreenLeaf Foods's decision. It stays that way until you send this version to the client, then it is marked Superseded.",
  );
  await shot(page, "S34", "awaiting-warning");
  await addFile(page, "v2.pdf", PDF);
  await expect(titles(page)).toHaveText(["Version 2 (current)", "Version 1"]);
  await expect(versions(page).nth(1).locator(".decision")).toContainText(
    "Awaiting decision.",
  );
  await expect(versions(page).first().locator(".decision")).toHaveCount(0);
});

// Criterion 1, for a Guest owner; and a failed upload that is tried again.
test("a Guest who owns the task adds a version, and a failed upload can be tried again", async ({
  page,
}) => {
  const { farah } = await seeded();
  await openAs(page, farah, "/tasks/T-2");
  await button(page, "Add a file").click();
  const url = "**/api/tasks/T-2/deliverable";
  await page.route(url, (route) => route.abort());
  await addFile(page, "banners.pdf", PDF);
  await expect(adding(page).getByRole("alert")).toHaveText(
    "Version 1 was not added. Please try again.",
  );
  await shot(page, "S34", "failed");
  await page.unroute(url);
  // The chosen file is still there.
  await expect(adding(page)).toContainText("banners.pdf");
  await submit(page).click();
  await expect(versions(page).first()).toContainText("banners.pdf");
  await expect(
    versions(page).first().getByRole("button", { name: "Remove version 1" }),
  ).toBeVisible();
});

// Criterion 2, and the S21 limits over HTTP.
test("bad links and files are rejected, on screen and by the server", async ({
  page,
}) => {
  const { admin, neha } = await seeded();
  await openAs(page, neha, "/tasks/T-1");
  await button(page, "Add a link").click();
  await submit(page).click();
  await expect(adding(page).getByRole("alert")).toHaveText("Enter a link.");
  const invalid =
    "Enter a full web address that starts with http:// or https://.";
  for (const bad of [
    "javascript:alert(1)",
    "ftp://example.com/a",
    "https://me@example.com",
  ]) {
    await linkBox(page).fill(bad);
    await submit(page).click();
    await expect(adding(page).getByRole("alert")).toHaveText(invalid);
  }
  await shot(page, "S34", "invalid-link");

  // Past the page's own check.
  await linkBox(page).fill("https://example.com/ok");
  const send = await captureCall(page, adding(page).getByRole("button", { name: "Add version", exact: true }));
  await send(page.request, [
    neha.membershipId,
    "T-1",
    "javascript:alert(1)",
    "",
  ]);
  expect(await stored(admin.workspaceId)).toEqual([]);

  await page.reload();
  await button(page, "Add a file").click();
  await submit(page).click();
  await expect(adding(page).getByRole("alert")).toHaveText(
    "Choose a file to add, or add a link instead.",
  );
  await shot(page, "S34", "no-file");
  await addFile(page, "page.html", Buffer.from("<p>hi</p>"));
  await expect(adding(page).getByRole("alert")).toHaveText(
    "That type of file is not allowed.",
  );
  // The name passes the page; the content does not pass the server.
  await addFile(page, "page.pdf", Buffer.from("<html>not a pdf</html>"));
  await expect(adding(page).getByRole("alert")).toHaveText(
    "That type of file is not allowed.",
  );
  await shot(page, "S34", "type");
  const big = Buffer.alloc(26 * 1024 * 1024, "a");
  await addGeneratedFile(page, "big.txt", big.length);
  await expect(adding(page).getByRole("alert")).toHaveText(
    "That file is 26 MB. The limit is 25 MB. Add a link instead.",
  );
  await shot(page, "S34", "too-large");
  const refused = await post(page, neha, { "x-file-name": "big.txt" }, big);
  expect(refused.status()).toBe(400);
  expect(await refused.json()).toMatchObject({ status: "invalid" });
  expect(await stored(admin.workspaceId)).toEqual([]);

  // Just within the limit goes through whole.
  const full = Buffer.alloc(25 * 1024 * 1024, "a");
  const accepted = await post(page, neha, { "x-file-name": "full.txt" }, full);
  expect(await accepted.json()).toEqual({ status: "ok" });
  const [{ id }] = await stored(admin.workspaceId);
  const back = await page.request.get(`/api/tasks/T-1/files/${id}`);
  expect((await back.body()).equals(full)).toBe(true);
});

// Criterion 3, and S21 criterion 2.
test("others cannot add versions, and without task access cannot download", async ({
  page,
}) => {
  const { admin, neha, dev, farah } = await seeded();
  await watch(admin.workspaceId, dev.membershipId);
  await openAs(page, dev, "/tasks/T-1");
  await expect(panel(page)).toContainText("No deliverable yet.");
  await expect(panel(page).getByRole("button")).toHaveCount(0);
  await shot(page, "S34", "read-only-empty");
  const denied = await post(page, dev);
  expect(denied.status()).toBe(403);
  expect(await denied.json()).toEqual({ status: "denied" });
  expect(await stored(admin.workspaceId)).toEqual([]);

  await signIn(page, neha);
  // Another site, another person's page and no session are all refused.
  const foreign = await post(page, neha, { origin: "https://evil.example" });
  expect(foreign.status()).toBe(403);
  expect((await post(page, dev)).status()).toBe(409);
  expect((await post(page, neha)).status()).toBe(200);
  const [{ id }] = await stored(admin.workspaceId);
  const href = `/api/tasks/T-1/files/${id}`;

  await openAs(page, dev, "/tasks/T-1");
  await expect(
    panel(page).getByRole("link", { name: "Download version 1" }),
  ).toBeVisible();
  await expect(panel(page).getByRole("button")).toHaveCount(0);
  await shot(page, "S34", "read-only");
  expect((await page.request.get(href)).status()).toBe(200);

  // A Guest with no access, another workspace's Admin, and nobody.
  const outsider = (await studio()).admin;
  for (const user of [farah, outsider]) {
    await signIn(page, user);
    const response = await page.request.get(href);
    expect(response.status()).toBe(404);
    expect(await response.text()).toBe("Not found");
    expect(response.headers()["content-disposition"]).toBeUndefined();
  }
  await page.goto(href);
  await expect(heading(page, "Page not found")).toBeVisible();
  await expect(page.locator("main")).not.toContainText("a.pdf");
  await shot(page, "S34", "download-denied");
  await page.context().clearCookies();
  await page.goto(href);
  await expect(page).toHaveURL(/\/sign-in\?notice=required/);
  const anonymous = await post(page, neha);
  expect(anonymous.status()).toBe(401);

  // Reassigned while the dialog was open: nothing is stored.
  await query("DELETE FROM deliverables WHERE workspace_id = $1", [
    admin.workspaceId,
  ]);
  await openAs(page, neha, "/tasks/T-1");
  await button(page, "Add a file").click();
  await query(
    "UPDATE tasks SET owner_id = $2 WHERE workspace_id = $1 AND number = 1",
    [admin.workspaceId, admin.membershipId],
  );
  await addFile(page, "late.pdf", PDF);
  await expect(alert(page)).toContainText(
    "Nothing was attached. You do not have permission to change this deliverable.",
  );
  await shot(page, "S34", "denied");
  expect(await stored(admin.workspaceId)).toEqual([]);
});

test("an upload cut off part way leaves no file and no deliverable", async ({
  baseURL,
}) => {
  const { admin, neha } = await seeded();
  const { name, value } = await createSession(neha.userId, baseURL!);
  const directory = process.env.E2E_FILE_STORAGE_DIR!;
  const marker = `cut-off-${neha.userId}`;
  const partial = async () => {
    for (const file of await readdir(directory).catch(() => [])) {
      const text = await readFile(join(directory, file), "latin1").catch(
        () => "",
      );
      if (text.startsWith(marker)) return file;
    }
    return null;
  };

  const sending = httpRequest(`${baseURL}/api/tasks/T-1/deliverable`, {
    method: "POST",
    headers: {
      cookie: `${name}=${value}`,
      origin: baseURL!,
      "x-screen": neha.membershipId,
      "x-file-name": "cut.txt",
      "x-replaces": "",
      "content-type": "application/octet-stream",
      "content-length": String(1_000_000),
    },
  });
  sending.on("error", () => {});
  sending.write(marker.padEnd(200_000, "a"));
  await expect.poll(partial).toMatch(/\.part$/);
  sending.destroy();
  await expect.poll(partial, { timeout: 15_000 }).toBeNull();
  expect(await stored(admin.workspaceId)).toEqual([]);
});
