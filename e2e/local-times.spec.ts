// S106 and S136: times are shown on the workspace's clock (Asia/Kolkata), and
// calendar days never move. Everything here happened at 20:30 UTC on 8 Dec 2026,
// which is 02:00 on 9 Dec in India: a screen that still read UTC would say 8 Dec.
// The due date is 8 Dec, so a due date that was shifted would say 9 Dec. The
// browser is set to New York, so a time read from the browser's own zone fails.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { query } from "./auth-db";
import {
  addApproval,
  addApprovalLink,
  addClientUser,
  addComment,
  addMember,
  addTasks,
  addVersion,
  newAdmin,
  openAs,
  shot,
  studio,
} from "./client-work-db";

test.use({ timezoneId: "America/New_York" });

const LATE = "2026-12-08T20:30:00Z";
// By its id: while a page streams in, the loading screen's own <main> is there too.
const main = (page: Page) => page.locator("main#content");
const section = (page: Page, name: string) =>
  main(page).locator(`[aria-label="${name}"]`);

async function sentLate() {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  const anita = await addClientUser(all.admin, "Anita Rao", all.acme);
  const [key] = await addTasks(all.admin, [
    {
      title: "Homepage design, round 2",
      owner: neha,
      clientId: all.acme,
      visibility: "SHARED",
      status: "Waiting for client",
      start: "2026-12-01",
      due: "2026-12-08",
    },
  ]);
  const versionId = await addVersion(all.admin, key, {
    version: 1,
    of: "https://www.figma.com/file/8Qk2/homepage",
    by: neha,
    added: LATE,
    shared: LATE,
  });
  const approvalId = await addApproval(all.admin, key, versionId, {
    status: "PENDING",
    requestedBy: neha,
    requested: LATE,
  });
  await addComment(all.admin, key, neha, "Round 2 is attached.", "SHARED", LATE);
  return { ...all, neha, anita, key, approvalId };
}

test("S106: a task page shows local times, and its start and due dates stay put", async ({ page }) => {
  const t = await sentLate();
  await openAs(page, t.admin, `/tasks/${t.key}`);

  await expect(section(page, "Comments").locator("li.comment .when")).toHaveText("9 Dec 2026, 02:00");
  await expect(section(page, "Deliverable").locator("ol.vers > li").first()).toContainText(
    "Added by Neha Iyer, 9 Dec 2026, 02:00.",
  );
  await expect(main(page).locator("section#approval")).toContainText(
    "Waiting for Acme Retail since 9 Dec",
  );
  const details = section(page, "Task details").filter({ visible: true }).first();
  await expect(details).toContainText("1 Dec 2026");
  await expect(details).toContainText("8 Dec 2026");
  await expect(details).not.toContainText("9 Dec 2026");
  await expect(main(page)).not.toContainText("UTC");
  await shot(page, "S106", "task");
});

test("S106: the client portal shows local times with no zone name", async ({ page }) => {
  const t = await sentLate();
  await openAs(page, t.anita, `/portal/tasks/${t.key}`);
  await expect(section(page, "Deliverable").locator(".vmeta").first()).toContainText(
    "Shared by Neha Iyer on 9 Dec 2026, 02:00.",
  );
  await expect(section(page, "Comments")).toContainText("9 Dec 2026, 02:00");
  await expect(section(page, "Details")).toContainText("Tue 8 Dec 2026");
  await expect(main(page)).not.toContainText(/UTC|IST/);
  await shot(page, "S106", "portal-task");

  await page.goto("/portal/approvals");
  await expect(main(page)).toContainText("Sent by Neha Iyer on 9 Dec");
  await expect(main(page)).toContainText("Due Tue 8 Dec");
  await expect(main(page)).not.toContainText(/UTC|IST/);
});

test("S106: an approval link names the zone, for a reader who may be elsewhere", async ({ page }) => {
  const t = await sentLate();
  const token = await addApprovalLink(t.admin, t.approvalId, t.anita);
  await page.goto(`/approve/${token}`);
  // This page has no app frame, so no #content. Its text is in the document,
  // hidden, before it replaces the loading screen: wait until it can be seen.
  const decide = page.locator("main.lmain section.decide");
  await expect(decide).toBeVisible();
  await expect(page.getByText("Loading your approval request...")).toBeHidden();
  await expect(decide).toContainText("Sent by Neha Iyer on 9 Dec 2026, 02:00 IST.");
  await expect(decide).toContainText("Due Tue 8 Dec");
  await expect(page.locator("main.lmain")).not.toContainText("UTC");
  await shot(page, "S106", "approval-link");
});

test("S136: the export page shows local times", async ({ page }) => {
  const admin = await newAdmin();
  await query(
    `INSERT INTO workspace_exports (id, workspace_id, requested_by_id, status, step, progress,
       file_name, finished_at, expires_at, created_at, updated_at)
     VALUES ($1, $2, $3, 'EXPIRED', 'packing', 100, 'studio-export.zip',
       '2026-12-07T20:30:00Z', $4, '2026-12-07T20:29:00Z', now())`,
    [randomUUID(), admin.workspaceId, admin.membershipId, LATE],
  );
  await openAs(page, admin, "/settings/export");
  const latest = section(page, "Latest export");
  await expect(latest.locator("dd")).toContainText(["", "8 Dec 2026, 02:00", "9 Dec 2026, 02:00"]);
  await expect(latest.getByRole("status")).toHaveText("Last export expired on 9 Dec 2026.");
  await expect(main(page)).not.toContainText("UTC");
  await shot(page, "S136", "export");
});

test("S136: the personal data request pages show local times", async ({ page }) => {
  const admin = await newAdmin();
  const meera = await addMember(admin, "Meera Iyer", "MEMBER");
  const id = randomUUID();
  await query(
    `INSERT INTO data_requests (id, workspace_id, number, kind, status, requested_by_id, subject_membership_id,
       subject_role, step, progress, file_name, created_at, finished_at, expires_at, updated_at)
     VALUES ($1, $2, 1, 'ACCESS', 'EXPIRED', $3, $4, 'MEMBER', 'packing', 100, 'meera-access.zip',
       '2026-12-07T20:29:00Z', '2026-12-07T20:30:00Z', $5, now())`,
    [id, admin.workspaceId, admin.membershipId, meera.membershipId, LATE],
  );
  await openAs(page, admin, "/settings/data-requests");
  await expect(main(page).locator("table.dr-hist")).toContainText("8 Dec 2026, 01:59");
  await expect(main(page)).not.toContainText("UTC");
  await shot(page, "S136", "requests");

  await page.goto(`/settings/data-requests/${id}`);
  await expect(main(page).locator(".xp-status")).toHaveText("Access copy expired on 9 Dec 2026.");
  await expect(main(page)).toContainText("8 Dec 2026, 02:00");
  await expect(main(page)).not.toContainText("UTC");
  await shot(page, "S136", "request");
});
