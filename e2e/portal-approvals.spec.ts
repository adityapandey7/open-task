// S36: the client portal's approvals inbox, its previews and the scoped file
// route. Mockup states are named in the comments; every check runs at both
// viewports (desktop shows list and detail side by side, a phone one at a time).
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addApproval,
  addClientUser,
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
  studio,
  type Member,
} from "./client-work-db";
import {
  button,
  expectOnOneLine,
  expectRealHeights,
  heading,
  heights,
  isNarrow,
} from "./helpers";

// A 1x1 PNG and a minimal PDF, real files in the run's storage directory.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
);

/** Gives a seeded version a real stored file, so that it can be read. */
async function store(versionId: string, bytes: Buffer) {
  const key = randomBytes(16).toString("hex");
  const directory = process.env.E2E_FILE_STORAGE_DIR!;
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, key), bytes);
  await query(
    "UPDATE deliverables SET storage_key = $2, size = $3 WHERE id = $1",
    [versionId, key, bytes.length],
  );
}

const WHEN = {
  t12: "2026-12-09T09:00:00Z",
  t18: "2026-12-08T09:00:00Z",
  t31: "2026-12-07T09:00:00Z",
  t27: "2026-12-04T09:00:00Z",
};

/** The workspace of the mockups, with Acme Retail's and GreenLeaf's client users. */
async function agency() {
  const all = await studio();
  const { admin, acme, greenleaf, arjun } = all;
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const anita = await addClientUser(admin, "Anita Rao", acme);
  const rohan = await addClientUser(admin, "Rohan Kulkarni", acme);
  const gita = await addClientUser(admin, "Gita Rao", greenleaf);
  return { ...all, neha, anita, rohan, gita, arjun };
}
type Agency = Awaited<ReturnType<typeof agency>>;

interface Waiting {
  key: string;
  versionId: string;
}

const day = (days: number) =>
  new Date(Date.UTC(2026, 11, 9 + days)).toISOString().slice(0, 10);

/** The four waiting requests of the mockup (states 1 to 5). */
async function waitingFour(a: Agency) {
  const { admin, neha, arjun, acme } = a;
  const web = await addProject(admin, acme, "Website redesign");
  const diwali = await addProject(admin, acme, "Diwali campaign");
  const brand = await addProject(admin, acme, "Brand refresh");
  const shared = {
    owner: neha,
    clientId: acme,
    visibility: "SHARED" as const,
    status: "Waiting for client",
  };
  const [t12, t18, t31, t27] = await addTasks(admin, [
    { ...shared, title: "Homepage design, round 2", projectId: web, due: day(2) },
    { ...shared, title: "Festive sale banner set", projectId: diwali, due: day(5) },
    { ...shared, title: "Store locator wireframes", projectId: web, due: day(7) },
    { ...shared, title: "Brand guidelines summary", projectId: brand },
  ]);
  const version = (key: string, number: number, of: string, by: Member) =>
    addVersion(admin, key, {
      version: number,
      of,
      by,
      added: "2026-12-02T09:00:00Z",
      shared: "2026-12-02T10:00:00Z",
    });
  const v12 = await version(t12, 3, "homepage-round2-v3.pdf", neha);
  const v18 = await version(t18, 2, "banner-set-v2.png", neha);
  const v31 = await version(
    t31,
    1,
    "https://www.figma.com/file/8Qk2/store-locator-wireframes",
    arjun,
  );
  const v27 = await version(t27, 2, "brand-guidelines-summary.pptx", neha);
  await store(v12, PDF);
  await store(v18, PNG);
  await store(v27, Buffer.from("PK pretend presentation"));
  const send = (key: string, id: string, by: Member, requested: string) =>
    addApproval(admin, key, id, { status: "PENDING", requestedBy: by, requested });
  await send(t12, v12, neha, WHEN.t12);
  await send(t18, v18, neha, WHEN.t18);
  await send(t31, v31, arjun, WHEN.t31);
  await send(t27, v27, neha, WHEN.t27);
  return {
    t12: { key: t12, versionId: v12 } as Waiting,
    t18: { key: t18, versionId: v18 } as Waiting,
    t31: { key: t31, versionId: v31 } as Waiting,
    t27: { key: t27, versionId: v27 } as Waiting,
  };
}

const list = (page: Page) => page.locator("main ul.alist");
const items = (page: Page) => list(page).locator("a.aitem");
const detail = (page: Page) => page.locator("main article.adetail");
const tabs = (page: Page) =>
  page.getByRole("navigation", { name: "Approvals views" });
const selected = (page: Page) => items(page).and(page.locator('[aria-current="true"]'));
const approvalId = async (key: string, workspaceId: string, version?: number) =>
  (
    await query<{ id: string }>(
      `SELECT a.id FROM approvals a
         JOIN tasks t ON t.id = a.task_id AND t.workspace_id = a.workspace_id
         JOIN deliverables d ON d.id = a.deliverable_id
       WHERE t.workspace_id = $1 AND t.number = $2
         AND ($3::int IS NULL OR d.version = $3)`,
      [workspaceId, Number(key.slice(2)), version ?? null],
    )
  )[0].id;

/** The Approvals link of the portal navigation (in the menu on a phone). */
async function approvalsLink(page: Page) {
  if (isNarrow(page)) {
    const dialog = page.getByRole("dialog", { name: "Portal menu" });
    if (!(await dialog.isVisible())) await button(page, "Open menu").click();
    return dialog.getByRole("link", { name: /^Approvals/ });
  }
  return page
    .getByRole("navigation", { name: "Portal", exact: true })
    .getByRole("link", { name: /^Approvals/ });
}

// Acceptance criterion 1, and states 1, 19.
test("the inbox lists only their company's waiting requests, newest sent first", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const a = await agency();
  const four = await waitingFour(a);
  // Not theirs: another company's, an Internal task's, an unshared version's.
  const { admin, neha, greenleaf, acme } = a;
  const [other, internal, unshared] = await addTasks(admin, [
    { title: "GreenLeaf shoot plan", owner: neha, clientId: greenleaf, visibility: "SHARED", status: "Waiting for client" },
    { title: "Internal budget notes", owner: neha, clientId: acme, status: "Waiting for client" },
    { title: "Draft not yet shared", owner: neha, clientId: acme, visibility: "SHARED", status: "Waiting for client" },
  ]);
  const share = (key: string, shared?: string) =>
    addVersion(admin, key, { version: 1, of: "other.pdf", by: neha, added: "2026-12-02T09:00:00Z", shared });
  await addApproval(admin, other, await share(other, "2026-12-02T10:00:00Z"), { status: "PENDING", requestedBy: neha, requested: WHEN.t12 });
  await addApproval(admin, internal, await share(internal, "2026-12-02T10:00:00Z"), { status: "PENDING", requestedBy: neha, requested: WHEN.t12 });
  await addApproval(admin, unshared, await share(unshared), { status: "PENDING", requestedBy: neha, requested: WHEN.t12 });

  await openAs(page, a.anita, "/portal/approvals");
  await expect(heading(page, "Approvals")).toBeVisible();
  await expect(page).toHaveTitle("Approvals - Open Task");
  await expect(page.locator("main p.lead")).toHaveText(
    "Versions your team has sent for your decision. Anyone at Acme Retail can decide.",
  );
  await expect(tabs(page).getByRole("link")).toHaveText(["Waiting for you4", "Decided"]);
  await expect(tabs(page).getByRole("link", { name: /^Waiting for you/ })).toHaveAttribute("aria-current", "page");
  await expect(items(page)).toHaveCount(4);
  await expect(items(page).locator("strong")).toHaveText([
    "Homepage design, round 2",
    "Festive sale banner set",
    "Store locator wireframes",
    "Brand guidelines summary",
  ]);
  await expect(items(page).first()).toContainText("T-" + four.t12.key.slice(2));
  await expect(items(page).first()).toContainText("Website redesign, version 3");
  await expect(items(page).first()).toContainText("Sent by Neha Iyer on 9 Dec");
  await expect(items(page).first()).toContainText("Due Fri 11 Dec");
  await expect(items(page).nth(2)).toContainText("Sent by Arjun Mehta on 7 Dec");
  await expect(items(page).nth(3)).toContainText("No due date");
  for (const hidden of ["GreenLeaf shoot plan", "Internal budget notes", "Draft not yet shared"]) {
    await expect(page.locator("main")).not.toContainText(hidden);
  }

  // The first is selected on arrival; a phone shows the list first.
  await expect(selected(page)).toHaveCount(1);
  await expect(selected(page)).toContainText("Homepage design, round 2");
  if (isNarrow(page)) {
    await expect(detail(page)).toBeHidden();
  } else {
    await expect(detail(page).getByRole("heading", { level: 2 })).toHaveText("Homepage design, round 2");
    await expect(detail(page).locator("dl.facts2")).toContainText("Version waiting");
    await expect(detail(page).locator("dl.facts2")).toContainText("Version 3");
  }
  await shot(page, "S36", "inbox");

  // Opening another one selects it.
  await items(page).nth(1).click();
  await expect(page).toHaveURL(/\/portal\/approvals\?id=/);
  await expect(detail(page).getByRole("heading", { level: 2 })).toHaveText("Festive sale banner set");
  await expect(selected(page)).toContainText("Festive sale banner set");
  await expect(detail(page).getByRole("link", { name: "Review and decide" })).toHaveAttribute(
    "href",
    `/portal/tasks/${four.t18.key}`,
  );
  if (isNarrow(page)) {
    await expect(list(page)).toBeHidden();
    await detail(page).getByRole("link", { name: /All approvals/ }).click();
    await expect(list(page)).toBeVisible();
  }

  // The other company's user sees their own request and nothing of Acme's.
  await openAs(page, a.gita, "/portal/approvals");
  await expect(items(page)).toHaveCount(1);
  await expect(items(page)).toContainText("GreenLeaf shoot plan");
  await expect(page.locator("main")).not.toContainText("Homepage design");
  await expect(tabs(page).getByRole("link").first()).toHaveText("Waiting for you1");
  expect(errors).toEqual([]);
});

// The nav count badge, on every portal page.
test("the Approvals link in the navigation counts what waits, and is gone at zero", async ({
  page,
}) => {
  const a = await agency();
  await waitingFour(a);
  await openAs(page, a.anita, "/portal/projects");
  let link = await approvalsLink(page);
  await expect(link.locator(".navcount")).toHaveText("4");
  await expect(link.getByLabel("4 waiting")).toBeVisible();
  await shot(page, "S36", "nav-count");
  if (isNarrow(page)) await button(page, "Close menu").click();

  // Another company's user has nothing waiting: no badge at all.
  await openAs(page, a.gita, "/portal/projects");
  link = await approvalsLink(page);
  await expect(link).toBeVisible();
  await expect(link.locator(".navcount")).toHaveCount(0);
  await expect(page.locator(".navcount")).toHaveCount(0);
});

// Acceptance criterion 2 and states 2 to 5: previews by type.
test("a PDF and an image preview in place; other files download; a link opens in a new tab", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const outside: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).host.includes("figma")) outside.push(request.url());
  });
  const a = await agency();
  const four = await waitingFour(a);
  const open = async (key: string) => {
    await openAs(page, a.anita, `/portal/approvals?id=${await approvalId(key, a.admin.workspaceId)}`);
  };

  // State 2: a PDF, shown from the portal's own route in a frame.
  await open(four.t12.key);
  const frame = detail(page).locator("figure.pframe");
  await expect(frame.locator("figcaption")).toContainText("homepage-round2-v3.pdf");
  await expect(frame.locator("figcaption")).toContainText(`PDF, ${PDF.length} bytes`);
  await expect(frame.locator("iframe")).toHaveAttribute("title", "Preview of homepage-round2-v3.pdf");
  await expect(frame.locator("iframe")).toHaveAttribute("src", /^blob:/);
  await expect(detail(page).getByRole("link", { name: "Download homepage-round2-v3.pdf" })).toHaveAttribute(
    "href",
    `/portal/tasks/${four.t12.key}/files/${four.t12.versionId}`,
  );
  await expect(detail(page).getByRole("link", { name: "Review and decide" })).toBeVisible();
  await shot(page, "S36", "preview-pdf");

  // State 3: an image, with alt text naming the file.
  await open(four.t18.key);
  const image = detail(page).locator("figure.pframe img");
  await expect(image).toHaveAttribute("alt", "Preview of banner-set-v2.png");
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
  await shot(page, "S36", "preview-image");

  // State 4: anything else is a download card, with no preview frame.
  await open(four.t27.key);
  const card = detail(page).locator(".dlcard");
  await expect(card).toContainText("brand-guidelines-summary.pptx");
  await expect(card).toContainText("PowerPoint presentation, 23 bytes");
  await expect(card).toContainText("This type of file cannot be previewed here.");
  await expect(card.getByRole("link", { name: "Download" })).toHaveAttribute(
    "href",
    `/portal/tasks/${four.t27.key}/files/${four.t27.versionId}`,
  );
  await expect(detail(page).locator("figure.pframe")).toHaveCount(0);
  await shot(page, "S36", "preview-download");

  // State 5: a link shows its host and Open link, and is not fetched.
  await open(four.t31.key);
  const link = detail(page).locator(".linkcard");
  await expect(link).toContainText("www.figma.com");
  await expect(link).toContainText("Link shared by Brightlane Studio");
  await expect(link).toContainText("https://www.figma.com/file/8Qk2/store-locator-wireframes");
  await expect(link).toContainText("Opens a page outside this portal. We do not check what is on it.");
  await expect(link.locator(".outside svg")).toBeVisible();
  const open_ = link.getByRole("link", { name: /Open link/ });
  await expect(open_).toHaveAttribute("href", "https://www.figma.com/file/8Qk2/store-locator-wireframes");
  await expect(open_).toHaveAttribute("target", "_blank");
  await expect(open_).toHaveAttribute("rel", "noopener noreferrer");
  await expect(detail(page).getByRole("link", { name: /^Download/ })).toHaveCount(0);
  await expect(detail(page).locator("figure.pframe")).toHaveCount(0);
  await shot(page, "S36", "preview-link");
  // Nothing in the page went to the linked site.
  expect(outside).toEqual([]);
  expect(errors).toEqual([]);
});

// States 6 and 7.
test("the preview shows loading, falls back to a download when it fails, and can be tried again", async ({
  page,
}) => {
  const a = await agency();
  const four = await waitingFour(a);
  const id = await approvalId(four.t12.key, a.admin.workspaceId);
  await signIn(page, a.anita);
  const file = new RegExp(`/files/${four.t12.versionId}\\?inline=1`);

  // State 7: the detail is there at once; only the preview is busy.
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(file, async (route) => {
    await released;
    await route.continue();
  });
  await page.goto(`/portal/approvals?id=${id}`);
  const frame = detail(page).locator("figure.pframe");
  await expect(detail(page).getByRole("heading", { level: 2 })).toHaveText("Homepage design, round 2");
  await expect(frame).toHaveAttribute("aria-busy", "true");
  await expect(frame).toContainText("Loading preview");
  await expect(detail(page).getByRole("link", { name: "Review and decide" })).toBeVisible();
  await shot(page, "S36", "preview-loading");
  release();
  await expect(frame.locator("iframe")).toBeVisible();
  await page.unroute(file);

  // State 6: the file cannot be read.
  await page.route(file, (route) => route.abort());
  await page.reload();
  await expect(frame.getByRole("alert")).toContainText("The preview did not load.");
  await expect(frame.getByRole("link", { name: "Download PDF" })).toHaveAttribute(
    "href",
    `/portal/tasks/${four.t12.key}/files/${four.t12.versionId}`,
  );
  await expect(detail(page).getByRole("link", { name: "Review and decide" })).toBeVisible();
  await shot(page, "S36", "preview-failed");
  await page.unroute(file);
  await button(page, "Try the preview again").click();
  await expect(frame.locator("iframe")).toBeVisible();
  await expect(frame.getByRole("alert")).toHaveCount(0);
});

// The scoped route behind the previews and downloads.
test("the file route serves only their company's shared versions, never sniffed", async ({
  page,
  request,
}) => {
  const a = await agency();
  const four = await waitingFour(a);
  const { admin, neha, greenleaf, acme } = a;
  // Another company's file, an Internal task's file, a version never shared.
  const [other, internal, unshared] = await addTasks(admin, [
    { title: "GreenLeaf shoot plan", owner: neha, clientId: greenleaf, visibility: "SHARED" },
    { title: "Internal file", owner: neha, clientId: acme },
    { title: "Shared task, newer version not shared", owner: neha, clientId: acme, visibility: "SHARED" },
  ]);
  const seed = async (key: string, shared: boolean, version = 1) => {
    const id = await addVersion(admin, key, {
      version,
      of: "private.pdf",
      by: neha,
      added: "2026-12-02T09:00:00Z",
      shared: shared ? "2026-12-02T10:00:00Z" : undefined,
    });
    await store(id, PDF);
    return id;
  };
  const otherId = await seed(other, true);
  const internalId = await seed(internal, false);
  await seed(unshared, true);
  const draftId = await seed(unshared, false, 2);
  await signIn(page, a.anita);
  const get = (path: string, accept = "*/*") =>
    page.request.get(path, { maxRedirects: 0, headers: { accept } });
  const url = (key: string, id: string, query = "") => `/portal/tasks/${key}/files/${id}${query}`;

  // To show: an inline type, with the headers that keep it just a picture.
  const shown = await get(url(four.t12.key, four.t12.versionId, "?inline=1"));
  expect(shown.status()).toBe(200);
  expect(shown.headers()["content-type"]).toBe("application/pdf");
  expect(shown.headers()["content-disposition"]).toMatch(/^inline; filename="homepage-round2-v3.pdf"/);
  expect(shown.headers()["x-content-type-options"]).toBe("nosniff");
  expect(shown.headers()["cache-control"]).toBe("private, no-store");
  expect(shown.headers()["content-security-policy"]).toBe("default-src 'none'; sandbox");
  expect(Buffer.from(await shown.body()).equals(PDF)).toBe(true);
  // To save, unless asked to show.
  const saved = await get(url(four.t12.key, four.t12.versionId));
  expect(saved.headers()["content-disposition"]).toMatch(/^attachment; filename=/);
  expect(saved.headers()["x-content-type-options"]).toBe("nosniff");
  // A type that is never shown in the page is saved even when asked to show it.
  const pptx = await get(url(four.t27.key, four.t27.versionId, "?inline=1"));
  expect(pptx.status()).toBe(200);
  expect(pptx.headers()["content-disposition"]).toMatch(/^attachment; filename=/);

  // Nothing else is served, and every refusal reads the same.
  const refusals = [
    url(other, otherId), // another company's
    url(internal, internalId), // an Internal task's
    url(unshared, draftId), // never shared
    url(four.t12.key, otherId), // another task's file under this key
    url(four.t12.key, randomUUID()), // a guessed id
    url(four.t12.key, encodeURIComponent("../x")),
    url("T-99999", four.t12.versionId),
    url("nonsense", four.t12.versionId),
    url(four.t31.key, four.t31.versionId), // a link: nothing to read
  ];
  for (const path of refusals) {
    const response = await get(path);
    expect(response.status(), path).toBe(404);
    expect(await response.text(), path).toBe("Not found");
    const navigated = await get(path, "text/html");
    expect(navigated.status(), path).toBe(303);
    expect(navigated.headers().location).toBe("/page-not-found");
  }
  expect((await page.request.head(url(four.t12.key, four.t12.versionId))).status()).toBe(405);

  // Not for the team (they have their own route), nor for anyone signed out.
  await signIn(page, a.admin);
  expect((await get(url(four.t12.key, four.t12.versionId))).status()).toBe(404);
  const signedOut = await request.get(url(four.t12.key, four.t12.versionId), { maxRedirects: 0 });
  expect(signedOut.status()).toBe(307);
  expect(signedOut.headers().location).toBe("/sign-in?notice=required");
  // Another company's client user, with the right ids.
  await signIn(page, a.gita);
  expect((await get(url(four.t12.key, four.t12.versionId))).status()).toBe(404);
  // A deactivated client user at once.
  await signIn(page, a.anita);
  expect((await get(url(four.t12.key, four.t12.versionId))).status()).toBe(200);
  await query("UPDATE memberships SET deactivated_at = now() WHERE id = $1", [a.anita.membershipId]);
  const gone = await get(url(four.t12.key, four.t12.versionId));
  expect([307, 401, 404]).toContain(gone.status());
  expect(Buffer.from(await gone.body()).equals(PDF)).toBe(false);
});

// Acceptance criterion 3, and states 10, 17.
test("an empty inbox says so, and offers the decided requests", async ({ page }) => {
  const a = await agency();
  await openAs(page, a.anita, "/portal/approvals");
  await expect(heading(page, "Approvals")).toBeVisible();
  const empty = page.locator("main section.empty");
  await expect(empty.getByRole("heading", { name: "Nothing is waiting for your approval" })).toBeVisible();
  await expect(empty).toContainText(
    "When Brightlane Studio sends something for you to review, it will appear here. Earlier decisions are under Decided.",
  );
  await expect(items(page)).toHaveCount(0);
  await expect(page.locator(".navcount, .badge.warn")).toHaveCount(0);
  await shot(page, "S36", "empty");

  // State 17: Decided is empty too.
  await empty.getByRole("link", { name: "See decided requests" }).click();
  await expect(page).toHaveURL(/tab=decided/);
  await expect(page.locator("main section.empty")).toContainText("Nothing has been decided yet");
  await expect(page.locator("main section.empty")).toContainText(
    "Requests you and your colleagues approve or send back will be listed here.",
  );
  await expect(tabs(page).getByRole("link", { name: "Decided" })).toHaveAttribute("aria-current", "page");
  await shot(page, "S36", "decided-empty");
});

// States 15 and 16.
test("Decided lists who decided and when, newest first, and leaves out withdrawn requests", async ({
  page,
}) => {
  const a = await agency();
  const { admin, neha, acme, anita, rohan } = a;
  const diwali = await addProject(admin, acme, "Diwali campaign");
  const web = await addProject(admin, acme, "Website redesign");
  const brand = await addProject(admin, acme, "Brand refresh");
  const done = { owner: neha, clientId: acme, visibility: "SHARED" as const };
  const [t9, t14, t22, t40] = await addTasks(admin, [
    { ...done, title: "Diwali campaign brief", projectId: diwali, status: "Completed" },
    { ...done, title: "Newsletter template", projectId: web, status: "In progress" },
    { ...done, title: "Store signage artwork", projectId: brand, status: "In progress" },
    { ...done, title: "Withdrawn banner", status: "In progress" },
  ]);
  const version = (key: string, number: number, of: string, shared = "2026-12-01T10:00:00Z") =>
    addVersion(admin, key, { version: number, of, by: neha, added: "2026-12-01T09:00:00Z", shared });
  const v9 = await version(t9, 3, "diwali-brief-v3.png");
  await store(v9, PNG);
  const v14a = await version(t14, 1, "newsletter-v1.pdf");
  const v14b = await version(t14, 2, "newsletter-v2.pdf");
  const v22 = await version(t22, 1, "signage-v1.pdf");
  await version(t22, 2, "signage-v2.pdf", "2026-12-01T12:00:00Z");
  const v40 = await version(t40, 1, "withdrawn.pdf");
  for (const id of [v14a, v14b, v22, v40]) await store(id, PDF);
  await addApproval(admin, t9, v9, { status: "APPROVED", requestedBy: neha, requested: "2026-12-08T09:00:00Z", decidedBy: anita, decided: "2026-12-09T10:05:00Z" });
  await addApproval(admin, t14, v14b, { status: "APPROVED", requestedBy: neha, requested: "2026-12-05T09:00:00Z", decidedBy: rohan, decided: "2026-12-06T09:40:00Z" });
  await addApproval(admin, t14, v14a, { status: "CHANGES_REQUESTED", requestedBy: neha, requested: "2026-12-02T09:00:00Z", decidedBy: rohan, decided: "2026-12-03T14:12:00Z", note: "Make the logo bigger" });
  await addApproval(admin, t22, v22, { status: "SUPERSEDED", requestedBy: neha, requested: "2026-11-30T09:00:00Z", supersededByVersion: 2, settled: "2026-12-02T12:00:00Z" });
  await addApproval(admin, t40, v40, { status: "SUPERSEDED", requestedBy: neha, requested: "2026-12-02T09:00:00Z" });

  await openAs(page, anita, "/portal/approvals?tab=decided");
  await expect(list(page)).toHaveAttribute("aria-label", "Decided requests");
  await expect(items(page)).toHaveCount(4);
  await expect(items(page).locator("strong")).toHaveText([
    "Diwali campaign brief",
    "Newsletter template",
    "Newsletter template",
    "Store signage artwork",
  ]);
  await expect(items(page).nth(0)).toContainText("Approved by Anita Rao (you)");
  await expect(items(page).nth(0)).toContainText("9 Dec 2026, 15:35");
  await expect(items(page).nth(1)).toContainText("Approved by Rohan Kulkarni");
  await expect(items(page).nth(1)).toContainText("Website redesign, version 2");
  await expect(items(page).nth(2)).toContainText("Changes requested by Rohan Kulkarni");
  await expect(items(page).nth(2)).toContainText("Website redesign, version 1");
  await expect(items(page).nth(3)).toContainText("Replaced by version 2 before anyone decided. 2 Dec 2026");
  await expectOnOneLine(items(page).nth(3).getByText("2 Dec 2026", { exact: true }));
  await expect(page.locator("main")).not.toContainText("Withdrawn banner");
  // Nothing waits, so the tab carries no count.
  await expect(tabs(page).getByRole("link", { name: "Decided" })).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".navcount")).toHaveCount(0);
  await shot(page, "S36", "decided");

  // State 16: a decided request opens read-only, with the decision on it.
  await items(page).nth(0).click();
  await expect(page).toHaveURL(/tab=decided&id=/);
  await expect(detail(page).locator(".decision.approved")).toContainText(
    "Approved by Anita Rao (you), 9 Dec 2026, 15:35",
  );
  await expect(detail(page).locator("dl.facts2")).toContainText("Version decided");
  await expect(detail(page).locator("dl.facts2")).toContainText("Task status now");
  await expect(detail(page).locator("dl.facts2")).toContainText("Completed");
  await expect(detail(page).locator("figure.pframe img")).toHaveAttribute("alt", "Preview of diwali-brief-v3.png");
  await expect(detail(page).getByRole("link", { name: "View task" })).toHaveAttribute("href", `/portal/tasks/${t9}`);
  await expect(detail(page).getByRole("link", { name: "Review and decide" })).toHaveCount(0);
  await shot(page, "S36", "decided-open");
  if (isNarrow(page)) {
    await detail(page).getByRole("link", { name: /All decided/ }).click();
    await expect(list(page)).toBeVisible();
  }

  // The changes request carries its note; a colleague's is not "(you)".
  await openAs(page, anita, `/portal/approvals?tab=decided&id=${await approvalId(t14, admin.workspaceId, 1)}`);
  await expect(detail(page).locator(".decision.changes")).toContainText("Changes requested by Rohan Kulkarni, 3 Dec 2026, 19:42");
  await expect(detail(page).locator(".decision.changes blockquote")).toHaveText("Make the logo bigger");
  // The replaced one says so.
  await openAs(page, anita, `/portal/approvals?tab=decided&id=${await approvalId(t22, admin.workspaceId)}`);
  await expect(detail(page).locator(".decision.superseded")).toContainText(
    "Replaced by version 2 before anyone decided on 2 Dec 2026",
  );
  await expectOnOneLine(
    detail(page).locator(".decision.superseded").getByText("2 Dec 2026", { exact: true }),
  );
  await shot(page, "S36", "decided-replaced");
  // A withdrawn one is not under Decided: asking for it opens the first.
  await openAs(page, anita, `/portal/approvals?tab=decided&id=${await approvalId(t40, admin.workspaceId)}`);
  await expect(selected(page)).toContainText("Diwali campaign brief");
  if (!isNarrow(page)) {
    await expect(detail(page).getByRole("heading", { level: 2 })).toHaveText("Diwali campaign brief");
  }
});

// States 13 and 14.
test("a request decided or withdrawn meanwhile says it is no longer waiting", async ({
  page,
}) => {
  const a = await agency();
  const four = await waitingFour(a);
  const { admin, rohan } = a;
  await openAs(page, a.anita, "/portal/approvals");
  await expect(items(page)).toHaveCount(4);
  if (isNarrow(page)) {
    // Open the first one, as the phone shows the list first.
    await items(page).first().click();
    await detail(page).getByRole("link", { name: /All approvals/ }).click();
    // Wait for the list to be back before the data changes underneath it:
    // otherwise the list that renders is already the new one.
    await expect(page).toHaveURL(/\/portal\/approvals$/);
    await expect(list(page)).toBeVisible();
    await expect(items(page)).toHaveCount(4);
  }

  // Rohan approves T-12 while this page is open: its stale link says so.
  const decidedId = await approvalId(four.t12.key, admin.workspaceId);
  await query(
    `UPDATE approvals SET status = 'APPROVED', decided_by_id = $2,
       decided_at = '2026-12-10T10:12:00Z', decided_via = 'PORTAL'
     WHERE id = $1`,
    [decidedId, rohan.membershipId],
  );
  await items(page).first().click();
  await expect(page).toHaveURL(new RegExp(`id=${decidedId}`));
  const notice = detail(page).locator(".alert.alert-info");
  await expect(notice).toHaveAttribute("role", "status");
  await expect(notice).toContainText("This request is no longer waiting.");
  await expect(notice).toContainText(
    `Rohan Kulkarni approved ${four.t12.key} on 10 Dec 2026, 15:42. You can see it under Decided.`,
  );
  // The latest is showing, with the count down by one.
  await expect(detail(page).getByRole("heading", { level: 2 })).toHaveText("Festive sale banner set");
  await expect(items(page)).toHaveCount(3);
  await expect(tabs(page).getByRole("link").first()).toHaveText("Waiting for you3");
  await expect(selected(page)).toContainText("Festive sale banner set");
  await shot(page, "S36", "no-longer-waiting");
  await tabs(page).getByRole("link", { name: "Decided" }).click();
  await expect(items(page).first()).toContainText("Approved by Rohan Kulkarni");

  // State 14: the team withdrew T-31.
  const withdrawnId = await approvalId(four.t31.key, admin.workspaceId);
  await query("UPDATE approvals SET status = 'SUPERSEDED' WHERE id = $1", [withdrawnId]);
  await page.goto(`/portal/approvals?id=${withdrawnId}`);
  await expect(detail(page).locator(".alert.alert-info")).toContainText(
    `The team withdrew the request for ${four.t31.key}. It is not under Decided.`,
  );
  await expect(items(page)).toHaveCount(2);
  await shot(page, "S36", "withdrawn");
  // It is not in Decided.
  await page.goto("/portal/approvals?tab=decided");
  await expect(items(page)).toHaveCount(1);

  // Another company's request, a guessed or a waiting id: no notice, no hint.
  const other = await approvalId(four.t27.key, admin.workspaceId);
  for (const id of [randomUUID(), "nonsense"]) {
    await page.goto(`/portal/approvals?id=${id}`);
    await expect(detail(page).locator(".alert")).toHaveCount(0);
  }
  await openAs(page, a.gita, `/portal/approvals?id=${other}`);
  await expect(page.locator("main")).not.toContainText("no longer waiting");
  await expect(page.locator("main")).not.toContainText("Brand guidelines");
  await expect(page.locator("main section.empty")).toContainText("Nothing is waiting for your approval");
});

// States 11, 12, 18.
test("the inbox shows loading, and says so when a list cannot load", async ({ page }) => {
  const a = await agency();
  const four = await waitingFour(a);
  const ready = prefetched(page, "/portal/approvals");
  await openAs(page, a.anita, "/portal/projects");
  const release = await holdNavigation(page, "/portal/approvals");
  if (isNarrow(page)) await button(page, "Open menu").click();
  await ready;
  await (await approvalsLink(page)).click();
  await expect(page.locator("main .inbox[role='status']")).toContainText("Loading approvals...");
  await expect(heading(page, "Approvals")).toBeVisible();
  // S115: the lead text and the tabs too, and rows as high as real ones. Which
  // tab is open is not known yet, so neither is current. (The page left behind
  // stays in the document, hidden.)
  const lead = page.locator("main#content p.lead:visible");
  await expect(lead).toHaveText(
    "Versions your team has sent for your decision. Anyone at Acme Retail can decide.",
  );
  await expect(tabs(page).getByRole("link")).toHaveText(["Waiting for you", "Decided"]);
  await expect(tabs(page).locator("[aria-current]")).toHaveCount(0);
  const skeleton = await heights(page.locator("main#content li.aitem"));
  await shot(page, "S36", "loading");
  release();
  await expect(items(page)).toHaveCount(4);
  await expect(lead).toBeVisible();
  expectRealHeights(skeleton, await heights(items(page)));
  await page.unrouteAll({ behavior: "wait" });

  // A date the app cannot read breaks only the list; the shell stays.
  await query(
    "UPDATE tasks SET due_date = 'infinity' WHERE workspace_id = $1 AND number = $2",
    [a.admin.workspaceId, Number(four.t12.key.slice(2))],
  );
  await page.reload();
  await expect(alert(page)).toContainText("We could not load your approvals.");
  await expect(alert(page)).toContainText("Check your connection and try again. Nothing has been changed.");
  await expect(heading(page, "Approvals")).toBeVisible();
  await expect(tabs(page)).toBeVisible();
  await expect(page.getByRole("banner")).toContainText("Brightlane Studio");
  await expect(page.locator("main")).not.toContainText("Error:");
  await shot(page, "S36", "error");
  await query(
    "UPDATE tasks SET due_date = NULL WHERE workspace_id = $1 AND number = $2",
    [a.admin.workspaceId, Number(four.t12.key.slice(2))],
  );
  await button(page, "Try again").click();
  await expect(items(page)).toHaveCount(4);
  await expect(alert(page)).toHaveCount(0);
});

test("Decided says so when it cannot load, and Waiting still works", async ({ page }) => {
  const a = await agency();
  const four = await waitingFour(a);
  const { admin, neha, acme } = a;
  const [done] = await addTasks(admin, [
    { title: "Finished", owner: neha, clientId: acme, visibility: "SHARED", due: "2026-12-20" },
  ]);
  const version = await addVersion(admin, done, { version: 1, of: "done.pdf", by: neha, added: "2026-12-01T09:00:00Z", shared: "2026-12-01T10:00:00Z" });
  await addApproval(admin, done, version, { status: "APPROVED", requestedBy: neha, requested: "2026-12-02T09:00:00Z", decidedBy: a.anita, decided: "2026-12-03T09:00:00Z" });
  // The waiting list reads its own tasks only, so this breaks Decided alone.
  await query("UPDATE tasks SET due_date = 'infinity' WHERE workspace_id = $1 AND number = $2", [admin.workspaceId, Number(done.slice(2))]);
  await openAs(page, a.anita, "/portal/approvals?tab=decided");
  await expect(alert(page)).toContainText("We could not load decided requests.");
  await expect(alert(page)).toContainText("Check your connection and try again.");
  await shot(page, "S36", "decided-error");
  await tabs(page).getByRole("link", { name: /Waiting for you/ }).click();
  await expect(items(page)).toHaveCount(4);
  expect(four.t12.key).toBeTruthy();
});

// State 9.
test("long unbroken names wrap and push nothing off the screen", async ({ page }) => {
  const a = await agency();
  const { admin, neha, acme } = a;
  const project = await addProject(admin, acme, "Website_redesign_and_migration_programme_2026_phase_two");
  const title = "Homepage_design_round_2_FINAL_approved_by_marketing_director_v3_REALLYFINAL";
  const [key] = await addTasks(admin, [
    { title, owner: neha, clientId: acme, projectId: project, visibility: "SHARED", status: "Waiting for client" },
  ]);
  const name = "Homepage_design_round_2_FINAL_approved_by_marketing_director_v3_REALLYFINAL_for_print_and_web.pdf";
  const version = await addVersion(admin, key, { version: 3, of: name, by: neha, added: "2026-12-01T09:00:00Z", shared: "2026-12-01T10:00:00Z" });
  await store(version, PDF);
  await addApproval(admin, key, version, { status: "PENDING", requestedBy: neha, requested: WHEN.t12 });
  await openAs(page, a.anita, `/portal/approvals?id=${await approvalId(key, admin.workspaceId)}`);
  await expect(detail(page).getByRole("heading", { level: 2 })).toHaveText(title);
  await expect(detail(page).getByRole("link", { name: "Review and decide" })).toBeVisible();
  await shot(page, "S36", "long-names");
});

// State 8.
test("the list is reachable and operable by keyboard, with a visible focus ring", async ({
  page,
}) => {
  const a = await agency();
  const four = await waitingFour(a);
  await openAs(page, a.anita, "/portal/approvals");
  const second = items(page).nth(1);
  await second.focus();
  await expect(second).toBeFocused();
  const outline = await second.evaluate((element) => getComputedStyle(element).outlineStyle);
  expect(outline).not.toBe("none");
  await shot(page, "S36", "focus");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/portal\/approvals\?id=/);
  await expect(detail(page).getByRole("heading", { level: 2 })).toHaveText("Festive sale banner set");
  expect(four.t18.key).toBeTruthy();
});

// The page is a client's alone.
test("the team and signed-out visitors do not get the inbox", async ({ page }) => {
  const a = await agency();
  await waitingFour(a);
  await page.context().clearCookies();
  await page.goto("/portal/approvals");
  await expect(page).toHaveURL(/\/sign-in/);
  await openAs(page, a.admin, "/home");
  await page.goto("/portal/approvals");
  await expect(page).toHaveURL(/\/home$/);
  // Their own My Work, once it has loaded. It may name the same tasks, which the
  // Admin assigned, but it is not the client's inbox.
  await expect(heading(page, "My Work")).toBeVisible();
  await expect(page.getByRole("main")).toContainText("Homepage design");
  await expect(heading(page, "Approvals")).toHaveCount(0);
  await expect(items(page)).toHaveCount(0);
});
