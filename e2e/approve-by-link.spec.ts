// S44: a client approves, requests changes or comments from a link with no
// sign-in. Mockup states are named in the comments; every check runs at both
// viewports. Links are seeded with a token the test knows (the server hashes
// with the run's APPROVAL_LINK_SECRET). State 4 (loading) is a flash of the
// server's fallback, so it is drawn from the first part of the server's own
// answer, before the page streams in.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addApproval,
  addApprovalLink,
  addClient,
  addClientUser,
  addMember,
  addTasks,
  addVersion,
  openAs,
  shot,
  studio,
} from "./client-work-db";
import { breakServerCalls, holdServerCalls, isNarrow } from "./helpers";

const numberOf = (key: string) => Number(key.slice(2));
const NOTE = "Looks great. Please go ahead and publish on Monday.";
const CHANGES = "Please make the hero image larger and move the booking button above the fold.";
const REQUESTED = "2026-12-09T09:58:00Z";

async function agency() {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  const anita = await addClientUser(all.admin, "Anita Rao", all.acme);
  const rohan = await addClientUser(all.admin, "Rohan Kulkarni", all.acme);
  const gita = await addClientUser(all.admin, "Gita Rao", all.greenleaf);
  return { ...all, neha, anita, rohan, gita };
}
type Agency = Awaited<ReturnType<typeof agency>>;

interface Request {
  key: string;
  versionId: string;
  approvalId: string;
}

/** A Shared Acme task waiting for the client, about one shared version. */
async function request(
  a: Agency,
  over: {
    title?: string;
    of?: string;
    clientId?: string;
    status?: "PENDING" | "SUPERSEDED";
    supersededByVersion?: number;
  } = {},
): Promise<Request> {
  const [key] = await addTasks(a.admin, [
    {
      title: over.title ?? "Homepage design, round 2",
      owner: a.neha,
      clientId: over.clientId ?? a.acme,
      visibility: "SHARED",
      status: "Waiting for client",
      due: "2026-12-11",
    },
  ]);
  const versionId = await addVersion(a.admin, key, {
    version: 1,
    of: over.of ?? "https://www.figma.com/file/8Qk2/homepage",
    by: a.neha,
    added: "2026-12-09T09:00:00Z",
    shared: REQUESTED,
  });
  const approvalId = await addApproval(a.admin, key, versionId, {
    status: over.status ?? "PENDING",
    requestedBy: a.neha,
    requested: REQUESTED,
    supersededByVersion: over.supersededByVersion,
  });
  return { key, versionId, approvalId };
}

/** A Shared task with a real file in storage, for the preview and download. */
async function fileRequest(a: Agency, name: string, bytes: Buffer, title?: string) {
  const made = await request(a, { of: name, title });
  const [{ storage_key }] = await query<{ storage_key: string }>(
    "SELECT storage_key FROM deliverables WHERE id = $1",
    [made.versionId],
  );
  const directory = process.env.E2E_FILE_STORAGE_DIR!;
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, storage_key), bytes);
  return made;
}

/** One page with a line of text: a real document, so that a browser can draw it. */
const PDF = Buffer.from(
  [
    "%PDF-1.4",
    "1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj",
    "2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1>> endobj",
    "3 0 obj <</Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Contents 4 0 R /Resources <</Font <</F1 5 0 R>>>>>> endobj",
    "4 0 obj <</Length 58>> stream",
    "BT /F1 24 Tf 40 150 Td (Homepage design, round 2) Tj ET   ",
    "endstream endobj",
    "5 0 obj <</Type /Font /Subtype /Type1 /BaseFont /Helvetica>> endobj",
    "trailer <</Root 1 0 R>>",
    "%%EOF",
  ].join("\n"),
);
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

const approvalRow = (a: Agency, key: string) =>
  query<{
    id: string;
    status: string;
    note: string | null;
    decided_by_id: string | null;
    decided_via: string | null;
  }>(
    `SELECT a.id, a.status::text, a.note, a.decided_by_id, a.decided_via::text
     FROM approvals a JOIN tasks t ON t.id = a.task_id AND t.workspace_id = a.workspace_id
     WHERE t.workspace_id = $1 AND t.number = $2 ORDER BY a.requested_at DESC, a.id`,
    [a.admin.workspaceId, numberOf(key)],
  ).then(([row]) => row);
const linkRow = (a: Agency, approvalId: string) =>
  query<{ used_at: Date | null; revoked_at: Date | null }>(
    "SELECT used_at, revoked_at FROM approval_link_tokens WHERE workspace_id = $1 AND approval_id = $2",
    [a.admin.workspaceId, approvalId],
  );
const counts = (a: Agency, key: string) =>
  query<{ comments: string; activity: string }>(
    `SELECT (SELECT count(*) FROM comments c WHERE c.task_id = t.id)::text AS comments,
            (SELECT count(*) FROM activity_entries e WHERE e.entity_id = t.id)::text AS activity
     FROM tasks t WHERE t.workspace_id = $1 AND t.number = $2`,
    [a.admin.workspaceId, numberOf(key)],
  ).then(([row]) => row);

const main = (page: Page) => page.locator("main");
const panel = (page: Page) => page.locator("main section.decide");
const dlg = (page: Page) => page.getByRole("dialog");
const inDialog = (page: Page, name: string) =>
  dlg(page).getByRole("button", { name, exact: true });
const action = (page: Page, name: string) =>
  panel(page).getByRole("button", { name, exact: true });
const url = (token: string) => `/approve/${token}`;

/** The viewport only: what a dialog's scrim covers. */
const dialogShot = (page: Page, state: string) =>
  page.screenshot({
    path: `e2e/__screenshots__/S44-${test.info().project.name}-${state}.png`,
  });

async function open(page: Page, token: string) {
  const response = await page.goto(url(token));
  await expect(main(page)).toBeVisible();
  await page.waitForLoadState("networkidle");
  return response!;
}

// Acceptance criterion 1; states 1 and 2.
test("a valid link, opened signed out, shows who decides, the deliverable and the three actions, and makes no session", async ({
  page,
}) => {
  const a = await agency();
  const t = await request(a);
  const token = await addApprovalLink(a.admin, t.approvalId, a.anita);

  const response = await open(page, token);
  expect(response.status()).toBe(200);
  // Not indexed, not sent on, not kept.
  const headers = response.headers();
  expect(headers["referrer-policy"]).toBe("no-referrer");
  expect(headers["x-robots-tag"]).toContain("noindex");
  expect(headers["cache-control"]).toContain("no-store");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");

  // No portal shell: no navigation, no sign out, no account menu.
  await expect(page.locator("nav")).toHaveCount(0);
  await expect(page.getByText("Sign out")).toHaveCount(0);
  await expect(page.getByRole("banner")).toContainText("Brightlane Studio");
  await expect(page.getByRole("banner").getByText("Approval request")).toBeVisible();

  await expect(page.getByText("You are deciding as Anita Rao (Acme Retail)")).toBeVisible();
  await expect(main(page)).toContainText("Not you? Do not use this page. Tell Neha Iyer at Brightlane Studio.");
  await expect(page.getByRole("heading", { level: 1, name: "Homepage design, round 2" })).toBeVisible();
  await expect(main(page)).toContainText(t.key);
  await expect(main(page)).toContainText("Awaiting your approval");
  await expect(panel(page).getByRole("heading", { name: "Please review version 1" })).toBeVisible();
  await expect(panel(page)).toContainText("Sent by Neha Iyer on 9 Dec 2026, 15:28 IST.");
  await expect(panel(page)).toContainText("Anyone at Acme Retail can decide.");
  await expect(action(page, "Approve")).toBeVisible();
  await expect(action(page, "Request changes")).toBeVisible();
  await expect(action(page, "Add comment")).toBeVisible();
  await expect(panel(page)).toContainText("Approving or requesting changes closes this request. A comment does not.");
  await expect(page.locator("footer.lfoot")).toContainText(
    "This link is personal to you and works until the request is decided or 14 days after it was sent. Please do not forward it.",
  );
  // No cookie of any kind was made.
  expect(await page.context().cookies()).toEqual([]);
  // S120: on a phone the actions are stacked, each as wide as their group.
  if (isNarrow(page)) {
    const group = (await panel(page).getByRole("group", { name: "Your decision" }).boundingBox())!;
    let below = group.y;
    for (const name of ["Approve", "Request changes", "Add comment"]) {
      const box = (await action(page, name).boundingBox())!;
      expect(box.width, name).toBeCloseTo(group.width, 0);
      expect(box.y, name).toBeGreaterThanOrEqual(below);
      below = box.y + box.height;
    }
  }
  await shot(page, "S44", "pending");

  // State 2: keyboard focus, in the order of the page (a link version's
  // "Open link" comes first, then the actions).
  await page.keyboard.press("Tab");
  await expect(panel(page).getByRole("link", { name: /Open link/ })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(action(page, "Approve")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(action(page, "Request changes")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(action(page, "Add comment")).toBeFocused();
  await action(page, "Approve").focus();
  const ring = await action(page, "Approve").evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(ring).not.toBe("none");
  await shot(page, "S44", "focus");
});

// State 3: the S36 preview rules.
test("a PDF, an image, another file and a link are shown by the S36 rules, the file only through the token-checked route", async ({
  page,
  request: api,
}) => {
  const a = await agency();
  const pdf = await fileRequest(a, "homepage-round2-v3.pdf", PDF, "PDF task");
  const png = await fileRequest(a, "hero-banner.png", PNG, "Image task");
  const doc = await fileRequest(a, "brand-guide-draft.pptx", PDF, "Deck task");
  const link = await request(a, { title: "Link task" });
  const tokens = {
    pdf: await addApprovalLink(a.admin, pdf.approvalId, a.anita),
    png: await addApprovalLink(a.admin, png.approvalId, a.anita),
    doc: await addApprovalLink(a.admin, doc.approvalId, a.anita),
    link: await addApprovalLink(a.admin, link.approvalId, a.anita),
  };

  await open(page, tokens.pdf);
  await expect(panel(page).locator("figure.pframe figcaption")).toContainText("homepage-round2-v3.pdf");
  await expect(panel(page).locator("figure.pframe figcaption")).toContainText("Version 1, PDF");
  await expect(panel(page).locator('iframe[title="Preview of homepage-round2-v3.pdf"]')).toBeVisible();
  await shot(page, "S44", "preview-pdf");

  await open(page, tokens.png);
  await expect(panel(page).locator('img[alt="Preview of hero-banner.png"]')).toBeVisible();
  await shot(page, "S44", "preview-image");

  await open(page, tokens.doc);
  const card = panel(page).locator(".dlcard");
  await expect(card).toContainText("brand-guide-draft.pptx");
  await expect(card).toContainText("This file cannot be previewed here.");
  await expect(card.getByRole("link", { name: "Download file" })).toHaveAttribute("href", `/approve/${tokens.doc}/file`);
  await shot(page, "S44", "preview-download");

  await open(page, tokens.link);
  const linkCard = panel(page).locator(".linkcard");
  await expect(linkCard).toContainText("www.figma.com");
  await expect(linkCard).toContainText("Link shared by Brightlane Studio");
  await expect(linkCard).toContainText("Opens a page outside this page. We do not check what is on it.");
  const open_ = linkCard.getByRole("link", { name: /Open link/ });
  await expect(open_).toHaveAttribute("target", "_blank");
  await expect(open_).toHaveAttribute("rel", "noopener noreferrer");
  await shot(page, "S44", "preview-link");

  // The file route: served for a working link, 404 with the same words for any other.
  const served = await api.get(`/approve/${tokens.pdf}/file?inline=1`);
  expect(served.status()).toBe(200);
  expect(served.headers()["content-type"]).toBe("application/pdf");
  expect(served.headers()["content-disposition"]).toContain("inline");
  expect(served.headers()["referrer-policy"]).toBe("no-referrer");
  expect(served.headers()["cache-control"]).toContain("no-store");
  const attached = await api.get(`/approve/${tokens.doc}/file`);
  expect(attached.headers()["content-disposition"]).toContain("attachment");
  // A link version has no file, and an unknown or malformed token has none either.
  const answers: [number, string, string | undefined][] = [];
  for (const bad of [tokens.link, "f".repeat(64), "not-a-token"]) {
    const response = await api.get(`/approve/${bad}/file`);
    answers.push([response.status(), await response.text(), response.headers()["content-type"]]);
  }
  expect(answers.every((one) => JSON.stringify(one) === JSON.stringify(answers[0]))).toBe(true);
  expect(answers[0][0]).toBe(404);
  // Decided: no file any more, the same answer.
  await query("UPDATE approvals SET status = 'APPROVED', decided_by_id = $2, decided_at = now(), decided_via = 'PORTAL' WHERE id = $1", [
    pdf.approvalId,
    a.rohan.membershipId,
  ]);
  const gone = await api.get(`/approve/${tokens.pdf}/file`);
  expect([gone.status(), await gone.text()]).toEqual([answers[0][0], answers[0][1]]);
});

// A preview that does not load (mockup state 3, last crop).
test("a preview that cannot be read says so and still offers the download", async ({ page }) => {
  const a = await agency();
  const t = await request(a, { of: "missing-file.pdf" });
  const token = await addApprovalLink(a.admin, t.approvalId, a.anita);
  await page.goto(url(token));
  const failed = panel(page).locator("figure.pframe.failed");
  await expect(failed).toBeVisible();
  await expect(failed).toContainText("The preview did not load.");
  await expect(failed.getByRole("link", { name: "Download PDF" })).toHaveAttribute("href", `/approve/${token}/file`);
  await expect(failed.getByRole("button", { name: "Try the preview again" })).toBeVisible();
  // S120: a secondary button, as the S44 mockup has it.
  await expect(failed.getByRole("link", { name: "Download PDF" })).toHaveClass(
    "btn btn-secondary btn-small",
  );
  await shot(page, "S44", "preview-failed");
});

// State 4: nothing identifies the request until the link has been judged.
test("while the link is being checked the page says it is loading, and nothing about the request", async ({
  page,
}) => {
  const a = await agency();
  const t = await request(a);
  const token = await addApprovalLink(a.admin, t.approvalId, a.anita);
  // The server's own answer up to where the page streams in, and no script.
  await page.route("**/_next/**/*.js*", (route) => route.abort());
  await page.route(`**${url(token)}`, async (route) => {
    const response = await route.fetch();
    const html = await response.text();
    const streamed = html.indexOf('<div hidden id="S:');
    expect(streamed).toBeGreaterThan(0);
    await route.fulfill({ response, body: html.slice(0, streamed) });
  });
  await page.goto(url(token));
  await expect(page.getByRole("status")).toHaveText("Loading your approval request...");
  await expect(page.getByRole("banner")).toHaveText("Approval request");
  await expect(page.locator(".lpage .skel").first()).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Homepage design");
  await expect(page.locator("body")).not.toContainText("Brightlane");
  await shot(page, "S44", "loading");
});

// Acceptance criterion 2.
test("a scanner that only loads the page decides nothing, however often; then one decision is made", async ({
  page,
  request: api,
}) => {
  const a = await agency();
  const t = await request(a);
  const token = await addApprovalLink(a.admin, t.approvalId, a.anita);
  const before = { row: await approvalRow(a, t.key), links: await linkRow(a, t.approvalId), counts: await counts(a, t.key) };

  // A bot: plain GETs, with and without a browser, and a HEAD.
  for (let i = 0; i < 2; i++) {
    const response = await api.get(url(token));
    expect(response.status()).toBe(200);
    expect(await response.text()).toContain("Homepage design, round 2");
  }
  await api.head(url(token));
  await open(page, token);
  await open(page, token);
  expect({ row: await approvalRow(a, t.key), links: await linkRow(a, t.approvalId), counts: await counts(a, t.key) }).toEqual(before);
  expect(before.row.status).toBe("PENDING");
  expect(before.links[0].used_at).toBeNull();

  // The person then decides, once.
  await action(page, "Approve").click();
  await inDialog(page, "Approve").click();
  await expect(main(page).getByRole("status").first()).toContainText("Approved. Thank you.");
  const after = await approvalRow(a, t.key);
  expect(after).toMatchObject({ status: "APPROVED", decided_via: "TOKEN", decided_by_id: a.anita.membershipId });
  const [link] = await linkRow(a, t.approvalId);
  expect(link.used_at).not.toBeNull();
});

// Acceptance criterion 3; states 18 to 20.
test("every link that does not work gets the same page, with no task details", async ({ page }) => {
  const a = await agency();
  const title = "Quarterly campaign launch";
  const links: [string, string][] = [];
  links.push(["unknown", "a".repeat(64)]);
  links.push(["malformed", "not-a-link"]);
  const expired = await request(a, { title });
  links.push(["expired", await addApprovalLink(a.admin, expired.approvalId, a.anita, { expires: new Date(Date.now() - 1000).toISOString() })]);
  const revoked = await request(a, { title });
  links.push(["revoked", await addApprovalLink(a.admin, revoked.approvalId, a.anita, { revoked: new Date().toISOString() })]);
  const withdrawn = await request(a, { title, status: "SUPERSEDED" });
  links.push(["withdrawn", await addApprovalLink(a.admin, withdrawn.approvalId, a.anita)]);
  const replaced = await request(a, { title, status: "SUPERSEDED", supersededByVersion: 2 });
  links.push(["replaced", await addApprovalLink(a.admin, replaced.approvalId, a.anita)]);
  const gone = await request(a, { title });
  const lost = await addApprovalLink(a.admin, gone.approvalId, a.rohan);
  await query("UPDATE memberships SET deactivated_at = now() WHERE id = $1", [a.rohan.membershipId]);
  links.push(["deactivated recipient", lost]);
  // And a link of another company's user for this company's request.
  const foreign = await request(a, { title });
  links.push(["recipient of another company", await addApprovalLink(a.admin, foreign.approvalId, a.gita)]);

  const seen: { reason: string; status: number; title: string; banner: string; text: string; cache: string | undefined }[] = [];
  for (const [reason, token] of links) {
    const response = await page.goto(url(token));
    await expect(main(page)).toBeVisible();
    seen.push({
      reason,
      status: response!.status(),
      title: await page.title(),
      banner: await page.getByRole("banner").innerText(),
      text: await main(page).innerText(),
      cache: response!.headers()["cache-control"],
    });
    // No task, project, person, company or agency anywhere in the page.
    const html = await page.content();
    for (const hidden of [title, "Brightlane", "Acme", "Neha", "Anita", "Rohan", "figma"]) {
      expect(html, `${reason}: ${hidden}`).not.toContain(hidden);
    }
    await expect(page.getByRole("heading", { level: 1, name: "This link does not work" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
    expect(await page.context().cookies()).toEqual([]);
  }
  for (const one of seen) {
    expect({ ...one, reason: "" }, one.reason).toEqual({ ...seen[0], reason: "" });
  }
  expect(seen[0].status).toBe(200);
  expect(seen[0].banner).toBe("Approval request");
  expect(seen[0].text).toContain("It may be incorrect, out of date or no longer needed. No decision has been made.");
  expect(seen[0].text).toContain("open the most recent message from the team");
  await shot(page, "S44", "link-does-not-work");
  // Nothing was decided by any of them.
  for (const t of [expired, revoked, gone, foreign]) {
    expect((await approvalRow(a, t.key)).status).toBe("PENDING");
  }
});

// State 19: the request is taken back while the page is open.
test("deciding after the team withdrew the request gives the neutral page and saves nothing", async ({ page }) => {
  const a = await agency();
  const t = await request(a);
  const token = await addApprovalLink(a.admin, t.approvalId, a.anita);
  await open(page, token);
  await action(page, "Approve").click();
  await expect(dlg(page)).toBeVisible();
  // The team withdraws while the dialog is open (the database revokes the links).
  await query("UPDATE approvals SET status = 'SUPERSEDED' WHERE id = $1", [t.approvalId]);
  await inDialog(page, "Approve").click();
  await expect(page.getByRole("heading", { level: 1, name: "This link does not work" })).toBeVisible();
  await expect(page.locator("html")).not.toContainText("Homepage design");
  expect(await approvalRow(a, t.key)).toMatchObject({ status: "SUPERSEDED", decided_by_id: null });
});

// State 5: a failed read is not "This link does not work".
test("a page that could not be read says so, and shows nothing about the request", async ({ page }) => {
  const response = await page.goto("/approve/e2e-force-read-failure");
  expect(response).not.toBeNull();
  const failed = main(page).getByRole("alert");
  await expect(failed).toContainText("We could not load this request.");
  await expect(failed).toContainText("Check your connection and try again. Nothing has been changed.");
  await expect(failed.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(main(page)).not.toContainText("This link does not work");
  await expect(page.getByRole("banner")).toHaveText("Approval request");
  await shot(page, "S44", "could-not-load");
});

// States 6, 7, 9, 16 and staff "by link".
test("approving: the dialog, the confirmation, a read-only page afterwards, and the team sees it by link", async ({ page }) => {
  const a = await agency();
  const t = await request(a);
  const token = await addApprovalLink(a.admin, t.approvalId, a.anita);
  await open(page, token);

  const opener = action(page, "Approve");
  await opener.click();
  // State 6.
  await expect(dlg(page).getByRole("heading", { name: "Approve version 1?" })).toBeVisible();
  await expect(dlg(page)).toContainText("Deciding as Anita Rao (Acme Retail)");
  await expect(dlg(page)).toContainText("Homepage design, round 2");
  await expect(dlg(page)).toContainText("This closes the request for everyone at Acme Retail.");
  const note = dlg(page).getByLabel(/Note for the team/);
  await expect(note).toBeFocused();
  await expect(dlg(page)).toContainText("Plain text, up to 5,000 characters. Your colleagues at Acme Retail and the team will see it.");
  // Escape closes it, and focus returns to the button that opened it.
  await page.keyboard.press("Escape");
  await expect(dlg(page)).toHaveCount(0);
  await expect(opener).toBeFocused();
  expect((await approvalRow(a, t.key)).status).toBe("PENDING");

  await opener.click();
  await note.fill(NOTE);
  await shot(page, "S44", "approve-dialog");

  // State 7: saving. Both buttons are off, Escape does nothing.
  const release = await holdServerCalls(page);
  await inDialog(page, "Approve").click();
  await expect(dlg(page).getByRole("button", { name: "Approving..." })).toBeDisabled();
  await expect(inDialog(page, "Cancel")).toBeDisabled();
  await expect(dlg(page).getByRole("status")).toContainText("Saving your approval.");
  await page.keyboard.press("Escape");
  await expect(dlg(page)).toBeVisible();
  await shot(page, "S44", "approve-saving");
  release();

  // State 9.
  const banner = main(page).getByRole("status").first();
  await expect(banner).toContainText("Approved. Thank you.");
  await expect(banner).toContainText("The team will see this in their task.");
  await expect(banner).toBeFocused();
  await expect(main(page)).toContainText("Version 1 was approved");
  await expect(main(page).locator(".decision .tag")).toHaveText(/^Approved by Anita Rao \(Acme Retail\) by link, \d+ \w+ 20\d\d, \d\d:\d\d IST$/);
  await expect(main(page).locator(".decision blockquote")).toHaveText(NOTE);
  await expect(main(page)).toContainText("Nothing more is needed from you. You can close this page.");
  await expect(page.locator("footer.lfoot")).toContainText("This link no longer allows any decision.");
  await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await shot(page, "S44", "approved");
  expect(await approvalRow(a, t.key)).toMatchObject({ status: "APPROVED", note: NOTE, decided_via: "TOKEN", decided_by_id: a.anita.membershipId });
  expect(await page.context().cookies()).toEqual([]);

  // State 16: opened again, by the person or a scanner.
  await page.reload();
  await expect(main(page).getByRole("heading", { name: "Already decided" })).toBeVisible();
  await expect(main(page)).toContainText("You are viewing as Anita Rao (Acme Retail)");
  await expect(main(page)).toContainText("This request has already been decided. Nothing more can be done from this link.");
  await expect(main(page).locator(".decision .tag")).toContainText("Approved by Anita Rao (Acme Retail) by link");
  await expect(main(page)).toContainText("Version decided");
  await expect(main(page)).toContainText("Version 1 (www.figma.com)");
  // S120: the facts are plain text in the panel, not a box in a box, and the
  // value has the whole width for its one line.
  const facts = main(page).locator("dl.facts");
  await expect(facts).toHaveCSS("border-top-width", "0px");
  await expect(facts).toHaveCSS("padding-left", "0px");
  const value = facts.locator("dd");
  expect((await value.boundingBox())!.width).toBe((await facts.boundingBox())!.width);
  if (!isNarrow(page)) expect((await value.boundingBox())!.height).toBeLessThan(30);
  await expect(main(page).getByRole("button")).toHaveCount(0);
  await expect(main(page).locator("textarea")).toHaveCount(0);
  await expect(main(page)).not.toContainText(NOTE);
  await shot(page, "S44", "already-decided");

  // The team's Client approval panel says "by link".
  await openAs(page, a.admin, `/tasks/${t.key}`);
  await expect(main(page)).toContainText("Approved by Anita Rao (Acme Retail) by link");
});

// States 8 and 13 (failed).
test("an approval that did not save keeps the note and the link still works", async ({ page }) => {
  const a = await agency();
  const t = await request(a);
  const token = await addApprovalLink(a.admin, t.approvalId, a.anita);
  await open(page, token);
  await action(page, "Approve").click();
  await dlg(page).getByLabel(/Note for the team/).fill(NOTE);
  const restore = await breakServerCalls(page);
  await inDialog(page, "Approve").click();
  const failed = dlg(page).getByRole("alert");
  await expect(failed).toContainText("Your approval was not saved.");
  await expect(failed).toContainText("Nothing has changed and the request is still waiting. Try again in a moment.");
  await expect(dlg(page).getByLabel(/Note for the team/)).toHaveValue(NOTE);
  await shot(page, "S44", "approve-failed");
  expect((await approvalRow(a, t.key)).status).toBe("PENDING");
  await restore();
  await inDialog(page, "Try again").click();
  await expect(main(page).getByRole("status").first()).toContainText("Approved. Thank you.");
  expect((await approvalRow(a, t.key)).status).toBe("APPROVED");
});

// States 10, 11, 12, 13 (saving) and 14, and the comment it also posts.
test("requesting changes needs a note of at most 5,000 characters, closes the request and tells the team by link", async ({ page }) => {
  const a = await agency();
  const t = await request(a);
  const token = await addApprovalLink(a.admin, t.approvalId, a.anita);
  await open(page, token);
  await action(page, "Request changes").click();
  await expect(dlg(page).getByRole("heading", { name: "Request changes to version 1?" })).toBeVisible();
  await expect(dlg(page)).toContainText("This closes the request for everyone at Acme Retail. The team will be asked to send a new version.");
  const note = dlg(page).getByLabel(/What should change\?/);
  await expect(note).toBeFocused();
  await expect(dlg(page)).toContainText("Also shown to your colleagues and the team as a comment.");

  // State 11: empty.
  await inDialog(page, "Request changes").click();
  const error = dlg(page).locator("p.error-text");
  await expect(error).toHaveText("Tell the team what needs to change before you send this back.");
  await expect(note).toHaveAttribute("aria-invalid", "true");
  await expect(note).toBeFocused();
  expect((await approvalRow(a, t.key)).status).toBe("PENDING");
  await shot(page, "S44", "changes-missing");

  // State 12: too long (typed past the limit), and the counter.
  await note.fill("x".repeat(4600));
  await expect(dlg(page)).toContainText("4,600 of 5,000 characters.");
  await note.fill("x".repeat(5001));
  await inDialog(page, "Request changes").click();
  await expect(error).toContainText("5,001");
  await expect(error).toContainText("Shorten it to send.");
  expect((await approvalRow(a, t.key)).status).toBe("PENDING");
  await shot(page, "S44", "changes-too-long");

  // State 13 (it did not save, then saving), then 14.
  await note.fill(CHANGES);
  const restore = await breakServerCalls(page);
  await inDialog(page, "Request changes").click();
  await expect(dlg(page).getByRole("alert")).toContainText("Your request was not saved.");
  await expect(note).toHaveValue(CHANGES);
  await dialogShot(page, "changes-failed");
  expect((await approvalRow(a, t.key)).status).toBe("PENDING");
  await restore();
  const release = await holdServerCalls(page);
  await inDialog(page, "Try again").click();
  await expect(dlg(page).getByRole("button", { name: "Sending..." })).toBeDisabled();
  await expect(dlg(page).getByRole("status")).toContainText("Saving your request.");
  await dialogShot(page, "changes-saving");
  release();
  const banner = main(page).getByRole("status").first();
  await expect(banner).toContainText("Changes requested.");
  await expect(banner).toContainText("The team will see this in their task.");
  // S120: focus moves to it, with a ring.
  await expect(banner).toBeFocused();
  await expect(banner).toHaveCSS("outline-style", "solid");
  await expect(banner).toHaveCSS("outline-width", "3px");
  await expect(main(page)).toContainText("Changes were requested on version 1");
  await expect(main(page).locator(".decision .tag")).toContainText("Changes requested by Anita Rao (Acme Retail) by link");
  await expect(main(page).locator(".decision blockquote")).toHaveText(CHANGES);
  await expect(main(page)).toContainText("The team will send a new version for approval.");
  await shot(page, "S44", "changes-requested");
  expect(await approvalRow(a, t.key)).toMatchObject({ status: "CHANGES_REQUESTED", note: CHANGES, decided_via: "TOKEN" });
  const [comment] = await query<{ visibility: string; via_link: boolean; author_id: string }>(
    "SELECT c.visibility::text, c.via_link, c.author_id FROM comments c JOIN tasks t ON t.id = c.task_id WHERE t.workspace_id = $1 AND t.number = $2",
    [a.admin.workspaceId, numberOf(t.key)],
  );
  expect(comment).toEqual({ visibility: "SHARED", via_link: true, author_id: a.anita.membershipId });

  // The team sees both, marked by link.
  await openAs(page, a.admin, `/tasks/${t.key}`);
  await expect(main(page)).toContainText("Changes requested by Anita Rao (Acme Retail) by link");
  await expect(main(page).locator("li.comment").filter({ hasText: CHANGES }).locator(".badge", { hasText: "by link" })).toBeVisible();
});

// State 15.
test("a comment by link is shared, marked by link, and leaves the request waiting", async ({ page }) => {
  const a = await agency();
  const t = await request(a);
  const token = await addApprovalLink(a.admin, t.approvalId, a.anita);
  await open(page, token);
  const toggle = action(page, "Add comment");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const box = panel(page).getByLabel("Your comment for the team");
  await expect(box).toBeVisible();

  // Empty.
  await panel(page).getByRole("button", { name: "Post comment" }).click();
  await expect(panel(page).locator("p.error-text")).toHaveText("Write a comment first.");
  await expect(box).toHaveAttribute("aria-invalid", "true");
  await shot(page, "S44", "comment-empty");

  // Did not post: the text is kept.
  await box.fill("Is the second tile meant to say Services or Packages?");
  const restore = await breakServerCalls(page);
  await panel(page).getByRole("button", { name: "Post comment" }).click();
  await expect(panel(page).getByRole("alert")).toContainText("Your comment was not posted.");
  await expect(panel(page).getByRole("alert")).toContainText("The text is kept. Try again in a moment.");
  await expect(box).toHaveValue("Is the second tile meant to say Services or Packages?");
  await shot(page, "S44", "comment-failed");
  await restore();

  // Being posted, then posted.
  const release = await holdServerCalls(page);
  await panel(page).getByRole("button", { name: "Try again" }).click();
  await expect(panel(page).getByRole("button", { name: "Posting..." })).toBeDisabled();
  await expect(panel(page).getByRole("status")).toHaveText("Posting your comment.");
  await expect(box).toBeDisabled();
  await shot(page, "S44", "comment-posting");
  release();
  await expect(panel(page).getByRole("status")).toContainText("Comment posted.");
  await expect(panel(page).getByRole("status")).toContainText("The request is still waiting for your decision.");
  await expect(panel(page).locator(".decision")).toContainText("You, by link,");
  await expect(panel(page).locator(".decision")).toContainText("Is the second tile meant to say Services or Packages?");
  await expect(action(page, "Approve")).toBeVisible();
  await shot(page, "S44", "comment-posted");
  const [row] = await query<{ visibility: string; via_link: boolean; author_id: string; body: string }>(
    "SELECT c.visibility::text, c.via_link, c.author_id, c.body FROM comments c JOIN tasks t ON t.id = c.task_id WHERE t.workspace_id = $1 AND t.number = $2",
    [a.admin.workspaceId, numberOf(t.key)],
  );
  expect(row).toEqual({
    visibility: "SHARED",
    via_link: true,
    author_id: a.anita.membershipId,
    body: "Is the second tile meant to say Services or Packages?",
  });
  expect((await approvalRow(a, t.key)).status).toBe("PENDING");

  // Too long.
  await toggle.click();
  await panel(page).getByLabel("Your comment for the team").fill("y".repeat(5001));
  await panel(page).getByRole("button", { name: "Post comment" }).click();
  await expect(panel(page).locator("p.error-text")).toContainText("5,001");

  // The team sees it marked by link.
  await openAs(page, a.admin, `/tasks/${t.key}`);
  await expect(main(page).locator("li.comment").filter({ hasText: "second tile" }).locator(".badge", { hasText: "by link" })).toBeVisible();
});

// State 17.
test("a request a colleague decided first is read-only, names them and never shows their note", async ({ page }) => {
  const a = await agency();
  const t = await request(a);
  const token = await addApprovalLink(a.admin, t.approvalId, a.anita);

  await open(page, token);
  await action(page, "Approve").click();
  await expect(dlg(page)).toBeVisible();
  // While the dialog is open Rohan decides (the database revokes the links).
  await query(
    "UPDATE approvals SET status = 'APPROVED', decided_by_id = $2, decided_at = now(), decided_via = 'PORTAL', note = 'COLLEAGUE-PRIVATE-NOTE' WHERE id = $1",
    [t.approvalId, a.rohan.membershipId],
  );
  await dlg(page).getByLabel(/Note for the team/).fill("Mine too");
  await inDialog(page, "Approve").click();
  await expect(main(page).getByRole("heading", { name: "Already decided" })).toBeVisible();
  await expect(main(page)).toContainText("Someone at Acme Retail already decided this request. Your decision was not saved and nothing was changed.");
  await expect(main(page).locator(".decision .tag")).toHaveText(/^Approved by Rohan Kulkarni \(Acme Retail\), \d+ \w+ 20\d\d, \d\d:\d\d IST$/);
  await expect(page.locator("html")).not.toContainText("COLLEAGUE-PRIVATE-NOTE");
  await expect(main(page).getByRole("button")).toHaveCount(0);
  await shot(page, "S44", "decided-by-colleague");
  expect(await approvalRow(a, t.key)).toMatchObject({ decided_by_id: a.rohan.membershipId, note: "COLLEAGUE-PRIVATE-NOTE" });

  // Opened afresh: the same facts without "your decision was not saved".
  await page.reload();
  await expect(main(page)).toContainText("Someone at Acme Retail already decided this request. Nothing more can be done from this link.");
  await expect(main(page)).not.toContainText("COLLEAGUE-PRIVATE-NOTE");
});

// State 21.
test("long unbroken names, titles and file names wrap and nothing overflows", async ({ page }) => {
  const a = await agency();
  await query("UPDATE workspaces SET name = $2 WHERE id = $1", [
    a.admin.workspaceId,
    "Brightlane Digital Design and Brand Studio Private Limited",
  ]);
  const company = await addClient(a.admin, "Acme Retail and Wholesale Distribution Holdings Private Limited", [a.arjun]);
  const person = await addClientUser(a.admin, "Venkatasubramanian Raghunathan-Iyengar", company);
  const title = "Homepage_redesign_round_2_final_FINAL_with_all_stakeholder_feedback_merged_v7_approved_by_marketing";
  const file = `${title}_20261209.pptx`;
  const t = await request(a, { title, of: file, clientId: company });
  const token = await addApprovalLink(a.admin, t.approvalId, person);
  await open(page, token);
  await expect(page.getByText("Venkatasubramanian Raghunathan-Iyengar")).toBeVisible();
  await expect(panel(page).locator(".dlcard")).toContainText(file);
  await expect(action(page, "Approve")).toBeVisible();
  await shot(page, "S44", "long-values");
  await action(page, "Approve").click();
  await expect(dlg(page)).toBeVisible();
  await shot(page, "S44", "long-values-dialog");
});


// Scope: a link reaches its own request and nothing of anyone else's.
test("a link shows its own request only, not another approval, client or workspace's", async ({ page }) => {
  const a = await agency();
  const mine = await request(a, { title: "Mine only" });
  const other = await request(a, { title: "Another task of Acme" });
  const gitas = await request(a, { title: "GreenLeaf task", clientId: a.greenleaf });
  const token = await addApprovalLink(a.admin, mine.approvalId, a.anita);
  const elsewhere = await agency();
  const foreign = await request(elsewhere, { title: "Other workspace task" });
  await open(page, token);
  const html = await page.content();
  for (const hidden of ["Another task of Acme", "GreenLeaf", "Other workspace task", other.key, gitas.key, "Gita", "Rohan"]) {
    expect(html, hidden).not.toContain(hidden);
  }
  await expect(page.getByRole("heading", { level: 1, name: "Mine only" })).toBeVisible();
  // A token of one workspace cannot decide another's request: nothing changes.
  expect((await approvalRow(elsewhere, foreign.key)).status).toBe("PENDING");
  expect((await approvalRow(a, other.key)).status).toBe("PENDING");
});
