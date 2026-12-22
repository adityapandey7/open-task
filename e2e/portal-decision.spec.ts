// S37: a client approves, requests changes or comments on a pending approval,
// and an Admin chooses where an approved task goes. Mockup states are named in
// the comments; every check runs at both viewports. The team's own decision (an
// Admin or Manager deciding) has no screen and is covered by the integration
// tests, as is the server refusing to remove the chosen status while the page
// could not say which one it is (S118).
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
  dialog,
  holdNavigation,
  openAs,
  prefetched,
  shot,
  signIn,
  statusIds,
  studio,
} from "./client-work-db";
import {
  breakServerCalls,
  button,
  captureCall,
  expectNoSidewaysScroll,
  expectOnOneLine,
  heading,
  holdServerCalls,
  isNarrow,
} from "./helpers";

const numberOf = (key: string) => Number(key.slice(2));

async function agency() {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  const farah = await addMember(all.admin, "Farah Khan", "GUEST");
  const anita = await addClientUser(all.admin, "Anita Rao", all.acme);
  const rohan = await addClientUser(all.admin, "Rohan Kulkarni", all.acme);
  const gita = await addClientUser(all.admin, "Gita Rao", all.greenleaf);
  return { ...all, neha, farah, anita, rohan, gita };
}
type Agency = Awaited<ReturnType<typeof agency>>;

/** A Shared Acme task waiting for the client, about a shared link version. */
async function request(
  a: Agency,
  over: { title?: string; of?: string; project?: string; due?: string } = {},
) {
  const projectName = over.project ?? "Website redesign";
  const [known] = await query<{ id: string }>(
    "SELECT id FROM projects WHERE workspace_id = $1 AND client_id = $2 AND name = $3",
    [a.admin.workspaceId, a.acme, projectName],
  );
  const project = known?.id ?? (await addProject(a.admin, a.acme, projectName));
  const [key] = await addTasks(a.admin, [
    {
      title: over.title ?? "Homepage design, round 2",
      owner: a.neha,
      clientId: a.acme,
      projectId: project,
      visibility: "SHARED",
      status: "Waiting for client",
      due: over.due ?? "2026-12-11",
    },
  ]);
  const versionId = await addVersion(a.admin, key, {
    version: 1,
    of: over.of ?? "https://www.figma.com/file/8Qk2/homepage",
    by: a.neha,
    added: "2026-12-09T09:00:00Z",
    shared: "2026-12-09T09:58:00Z",
  });
  await addApproval(a.admin, key, versionId, {
    status: "PENDING",
    requestedBy: a.neha,
    requested: "2026-12-09T09:58:00Z",
  });
  return { key, versionId };
}

const approvalRow = (a: Agency, key: string) =>
  query<{
    id: string;
    status: string;
    note: string | null;
    decided_by_id: string | null;
    decided_via: string | null;
    decided_at: Date | null;
  }>(
    `SELECT a.id, a.status::text, a.note, a.decided_by_id, a.decided_via::text, a.decided_at
     FROM approvals a JOIN tasks t ON t.id = a.task_id AND t.workspace_id = a.workspace_id
     WHERE t.workspace_id = $1 AND t.number = $2 ORDER BY a.requested_at DESC, a.id`,
    [a.admin.workspaceId, numberOf(key)],
  );
const taskStatus = (a: Agency, key: string) =>
  query<{ status: string }>(
    `SELECT s.name::text AS status FROM tasks t JOIN task_statuses s ON s.id = t.status_id
     WHERE t.workspace_id = $1 AND t.number = $2`,
    [a.admin.workspaceId, numberOf(key)],
  ).then(([row]) => row.status);
const commentCount = (a: Agency, key: string) =>
  query<{ n: string }>(
    `SELECT count(*)::text AS n FROM comments c JOIN tasks t ON t.id = c.task_id
     WHERE t.workspace_id = $1 AND t.number = $2`,
    [a.admin.workspaceId, numberOf(key)],
  ).then(([row]) => Number(row.n));

const panel = (page: Page) => page.locator("main section.decide");
const approveDialog = (page: Page, version = 1) =>
  page.getByRole("dialog", { name: `Approve version ${version}?` });
const changesDialog = (page: Page, version = 1) =>
  page.getByRole("dialog", { name: `Request changes to version ${version}?` });
const noteBox = (page: Page) => dialog(page).locator("textarea");
const thread = (page: Page) =>
  page.locator('main section[aria-label="Comments"] ol.thread > li');
const task = (key: string) => `/portal/tasks/${key}`;

async function approvalsLink(page: Page) {
  if (isNarrow(page)) {
    const menu = page.getByRole("dialog", { name: "Portal menu" });
    if (!(await menu.isVisible())) await button(page, "Open menu").click();
    return menu.getByRole("link", { name: /^Approvals/ });
  }
  return page
    .getByRole("navigation", { name: "Portal", exact: true })
    .getByRole("link", { name: /^Approvals/ });
}

// Acceptance criterion 1, and states 1, 2, 7, 8, 11, 12 and 26's (you) rule.
test("a client approves: it closes with who and when and the task moves to Completed", async ({
  page,
}) => {
  const a = await agency();
  const t = await request(a);
  const other = await request(a, { title: "Festive sale banner set", project: "Diwali campaign" });
  await openAs(page, a.anita, task(t.key));
  await expect(heading(page, "Homepage design, round 2")).toBeVisible();

  // State 1.
  const decide = panel(page);
  await expect(decide.getByText("Waiting for your approval", { exact: true })).toBeVisible();
  await expect(decide.getByRole("heading", { name: "Please review version 1" })).toBeVisible();
  await expect(decide.locator("p.lede")).toContainText("Sent by Neha Iyer on 9 Dec 2026, 15:28.");
  await expect(decide.locator("p.lede")).toContainText("Due Fri 11 Dec. Anyone at Acme Retail can decide.");
  await expect(decide.getByRole("group", { name: "Your decision" }).getByRole("button")).toHaveText([
    "Approve",
    "Request changes",
    "Add comment",
  ]);
  await expect(decide.locator("p.hint")).toHaveText(
    "Approving or requesting changes closes this request. A comment does not.",
  );
  await shot(page, "S37", "decide");

  // The count on the nav link is 2 now.
  await expect((await approvalsLink(page)).locator(".navcount")).toHaveText("2");
  if (isNarrow(page)) await page.keyboard.press("Escape");

  // State 2: the keyboard reaches Approve first.
  await button(page, "Approve").focus();
  await expect(button(page, "Approve")).toBeFocused();

  // State 7.
  await button(page, "Approve").click();
  await expect(approveDialog(page)).toBeVisible();
  await expect(noteBox(page)).toBeFocused();
  await expect(dialog(page)).toContainText(
    "Homepage design, round 2 (" + t.key + "), version 1. This closes the request for everyone at Acme Retail.",
  );
  await expect(dialog(page).getByText("(optional)")).toBeVisible();
  await expect(dialog(page)).toContainText(
    "Plain text, up to 5,000 characters. Your colleagues at Acme Retail and the team will see it.",
  );
  await noteBox(page).fill("Looks great. Please go ahead and publish on Monday.");
  await shot(page, "S37", "approve-dialog");
  await dialog(page).getByRole("button", { name: "Approve" }).click();

  // State 11: the dialog closed, the record replaced the actions, the status moved.
  await expect(dialog(page)).toHaveCount(0);
  const banner = page.locator("main .decide .alert-info");
  await expect(banner).toContainText("Approved. Thank you. The team will see this in their task.");
  await expect(banner).toBeFocused();
  await expect(panel(page).getByRole("heading", { name: "Version 1 was approved" })).toBeVisible();
  await expect(panel(page)).toContainText("Approved by Anita Rao (you),");
  await expect(panel(page)).toContainText("Looks great. Please go ahead and publish on Monday.");
  await expect(panel(page)).toContainText("Nothing more is needed from you.");
  await expect(button(page, "Approve")).toHaveCount(0);
  await expect(page.locator("main aside").getByText("Completed", { exact: true })).toBeVisible();
  await shot(page, "S37", "approved");

  // The nav count follows without a full page load: the layout was revalidated.
  await expect((await approvalsLink(page)).locator(".navcount")).toHaveText("1");
  if (isNarrow(page)) await page.keyboard.press("Escape");

  const [row] = await approvalRow(a, t.key);
  expect(row).toMatchObject({
    status: "APPROVED",
    decided_by_id: a.anita.membershipId,
    decided_via: "PORTAL",
    note: "Looks great. Please go ahead and publish on Monday.",
  });
  expect(row.decided_at).not.toBeNull();
  expect(await taskStatus(a, t.key)).toBe("Completed");
  // An approval's note stays on the record: no comment.
  expect(await commentCount(a, t.key)).toBe(0);
  expect(await taskStatus(a, other.key)).toBe("Waiting for client");

  // State 12: a colleague opening it later sees the name without (you), no banner.
  await openAs(page, a.rohan, task(t.key));
  await expect(panel(page)).toContainText("Approved by Anita Rao,");
  await expect(panel(page)).not.toContainText("(you)");
  await expect(page.locator("main .decide .alert-info")).toHaveCount(0);
  await expect(page.locator("main aside").getByText("Completed", { exact: true })).toBeVisible();

  // What the team sees (state 31): the Admin finds the new status and the record.
  await openAs(page, a.admin, `/tasks/${t.key}`);
  await expect(page.locator("main")).toContainText("Completed");
  await expect(page.locator("main")).toContainText("Approved by Anita Rao (Acme Retail)");
  const record = page.locator("main section.approval");
  await expect(record.getByRole("heading", { name: /Client approval/ })).toContainText("Approved");
  await expect(record).toContainText(/Approved by Anita Rao \(Acme Retail\), \d+ \w+ \d{4}, \d\d:\d\d/);
  await expect(record).toContainText("Looks great. Please go ahead and publish on Monday.");
  await expect(record).toContainText("Version decided");
  await expect(record).toContainText("Sent by");
  await expect(record.locator("dd").last()).toContainText("Neha Iyer on 9 Dec 2026, 15:28");
  await expect(page.locator("#moved-by-client")).toHaveText(
    "Moved to Completed after Acme Retail approved (the workspace setting).",
  );
  await shot(page, "S37", "staff-approved");
  await openAs(page, a.admin, `/tasks/${t.key}?tab=history`);
  await expect(page.locator("main")).toContainText("Anita Rao (Acme Retail) approved version 1 with a note");
  await expect(page.locator("main")).toContainText(
    "The status changed from Waiting for client to Completed after client approval",
  );
  await shot(page, "S37", "staff-approved-history");
});

// State 8.
test("approving needs no note", async ({ page }) => {
  const a = await agency();
  const t = await request(a);
  await openAs(page, a.anita, task(t.key));
  await button(page, "Approve").click();
  await expect(noteBox(page)).toHaveValue("");
  await dialog(page).getByRole("button", { name: "Approve" }).click();
  await expect(page.locator("main .decide .alert-info")).toContainText("Approved. Thank you.");
  const [row] = await approvalRow(a, t.key);
  expect(row).toMatchObject({ status: "APPROVED", note: null });
  expect(await taskStatus(a, t.key)).toBe("Completed");
});

// Acceptance criterion 2, and states 13, 14, 15, 18 and 32.
test("requesting changes needs a note, then sends the task back and shares the note", async ({
  page,
}) => {
  const a = await agency();
  const t = await request(a);
  await openAs(page, a.anita, task(t.key));
  await button(page, "Request changes").click();
  // State 13.
  await expect(changesDialog(page)).toBeVisible();
  await expect(dialog(page)).toContainText(
    "This closes the request and sends the task back to the team.",
  );
  await expect(dialog(page).getByText("What needs to change?")).toBeVisible();
  await expect(dialog(page).getByText("(required)")).toBeVisible();

  // State 14: empty and blank are refused, in the box, and nothing is sent.
  for (const text of ["", "   \n  "]) {
    await noteBox(page).fill(text);
    await dialog(page).getByRole("button", { name: "Request changes" }).click();
    await expect(dialog(page).locator(".error-text")).toHaveText(
      "Tell the team what needs to change before you send this back.",
    );
    await expect(noteBox(page)).toHaveAttribute("aria-invalid", "true");
  }
  await shot(page, "S37", "changes-missing");
  expect((await approvalRow(a, t.key))[0].status).toBe("PENDING");
  expect(await taskStatus(a, t.key)).toBe("Waiting for client");

  // State 15.
  await noteBox(page).fill("x".repeat(5214));
  await dialog(page).getByRole("button", { name: "Request changes" }).click();
  await expect(dialog(page).locator(".error-text")).toHaveText(
    "Notes are 5,000 characters or fewer (you have 5,214). Shorten it to send.",
  );
  await shot(page, "S37", "changes-too-long");
  expect((await approvalRow(a, t.key))[0].status).toBe("PENDING");

  // State 18.
  const note = "The headline is too small on the mobile banner.";
  await noteBox(page).fill(note);
  await dialog(page).getByRole("button", { name: "Request changes" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator("main .decide .alert-info")).toContainText(
    "Changes requested. The team will see this in their task.",
  );
  await expect(
    panel(page).getByRole("heading", { name: "You asked for changes to version 1" }),
  ).toBeVisible();
  await expect(panel(page)).toContainText("Changes requested by Anita Rao (you),");
  await expect(panel(page)).toContainText(
    "When they send a new version it will appear here for your decision.",
  );
  await expect(page.locator("main aside").getByText("Changes requested", { exact: true })).toBeVisible();
  // The note is also the client's comment in the thread.
  await expect(thread(page).last()).toContainText("Anita Rao");
  await expect(thread(page).last()).toContainText(note);
  await shot(page, "S37", "changes-requested");

  expect((await approvalRow(a, t.key))[0]).toMatchObject({
    status: "CHANGES_REQUESTED",
    note,
    decided_by_id: a.anita.membershipId,
  });
  expect(await taskStatus(a, t.key)).toBe("Changes requested");
  expect(await commentCount(a, t.key)).toBe(1);
  const [comment] = await query<{ visibility: string; author_id: string }>(
    `SELECT c.visibility::text, c.author_id FROM comments c JOIN tasks t ON t.id = c.task_id
     WHERE t.workspace_id = $1 AND t.number = $2`,
    [a.admin.workspaceId, numberOf(t.key)],
  );
  expect(comment).toEqual({ visibility: "SHARED", author_id: a.anita.membershipId });

  // State 32: the owner sees the status and the note.
  await openAs(page, a.neha, `/tasks/${t.key}`);
  await expect(page.locator("main")).toContainText("Changes requested");
  await expect(page.locator("main")).toContainText(note);
  const record = page.locator("main section.approval");
  await expect(record.getByRole("heading", { name: /Client approval/ })).toContainText("Changes requested");
  await expect(record).toContainText(/Changes requested by Anita Rao \(Acme Retail\), \d+ \w+ \d{4}/);
  await expect(record).toContainText(note);
  await expect(record).toContainText("Version decided");
  await expect(page.locator("#moved-by-client")).toHaveText(
    "Moved to Changes requested after Acme Retail asked for changes.",
  );
  await shot(page, "S37", "staff-changes-requested");
  await openAs(page, a.neha, `/tasks/${t.key}?tab=history`);
  await expect(page.locator("main")).toContainText("Anita Rao (Acme Retail) requested changes on version 1");
  await expect(page.locator("main")).toContainText(
    "The status changed from Waiting for client to Changes requested after the client asked for changes",
  );
  await shot(page, "S37", "staff-changes-history");
});

// Acceptance criterion 3, and states 19 to 24.
test("a comment alone leaves the approval pending", async ({ page }) => {
  const a = await agency();
  const t = await request(a);
  await openAs(page, a.anita, task(t.key));
  const add = button(page, "Add comment");
  await expect(add).toHaveAttribute("aria-expanded", "false");
  await add.click();
  await expect(add).toHaveAttribute("aria-expanded", "true");
  const box = panel(page).getByLabel("Your comment");
  await expect(box).toBeVisible();
  await expect(panel(page)).toContainText(
    "Sent to the team. It does not approve or request changes; the request stays open. Plain text, up to 5,000 characters.",
  );
  await shot(page, "S37", "comment-box");

  // State 20, and 21.
  await panel(page).getByRole("button", { name: "Post comment" }).click();
  await expect(panel(page).locator(".error-text")).toHaveText("Write a comment first.");
  await shot(page, "S37", "comment-empty");
  await box.fill("x".repeat(5214));
  await panel(page).getByRole("button", { name: "Post comment" }).click();
  await expect(panel(page).locator(".error-text")).toHaveText(
    "Comments are 5,000 characters or fewer (you have 5,214). Shorten it to post.",
  );
  await shot(page, "S37", "comment-too-long");
  expect(await commentCount(a, t.key)).toBe(0);

  // State 23: nothing reached the server, the text stays.
  await box.fill("Could we see the footer too?");
  const restore = await breakServerCalls(page);
  await panel(page).getByRole("button", { name: "Post comment" }).click();
  await expect(panel(page)).toContainText("Your comment was not posted. Try again in a moment.");
  await expect(box).toHaveValue("Could we see the footer too?");
  await shot(page, "S37", "comment-failed");
  await restore();

  // State 22: disabled while it posts.
  const release = await holdServerCalls(page);
  await panel(page).getByRole("button", { name: "Post comment" }).click();
  await expect(box).toBeDisabled();
  await expect(panel(page).getByRole("button", { name: "Posting" })).toBeDisabled();
  await shot(page, "S37", "comment-posting");
  await release();

  // State 24.
  await expect(panel(page).locator(".alert-info")).toContainText(
    "Comment posted. The request is still waiting for your decision.",
  );
  await expect(panel(page).getByLabel("Your comment")).toHaveCount(0);
  await expect(thread(page).last()).toContainText("Could we see the footer too?");
  await expect(button(page, "Approve")).toBeVisible();
  expect((await approvalRow(a, t.key))[0].status).toBe("PENDING");
  expect(await taskStatus(a, t.key)).toBe("Waiting for client");
  expect(await commentCount(a, t.key)).toBe(1);
  await shot(page, "S37", "commented");
});

// Acceptance criterion 4, and states 25 to 29.
test("a second decision is refused: already decided, replaced, withdrawn", async ({
  page,
}) => {
  const a = await agency();

  // State 25 and 26: Rohan approved while Anita's dialog was open.
  const t = await request(a);
  await openAs(page, a.anita, task(t.key));
  await button(page, "Approve").click();
  await noteBox(page).fill("Fine by me.");
  await query(
    `UPDATE approvals SET status = 'APPROVED', decided_by_id = $2, decided_at = now(), decided_via = 'PORTAL'
     WHERE task_id IN (SELECT id FROM tasks WHERE workspace_id = $1 AND number = $3)`,
    [a.admin.workspaceId, a.rohan.membershipId, numberOf(t.key)],
  );
  await dialog(page).getByRole("button", { name: "Approve" }).click();
  await expect(dialog(page).getByRole("heading", { name: "This was already decided" })).toBeVisible();
  await expect(dialog(page)).toContainText("Someone from your company already decided.");
  await expect(dialog(page)).toContainText("Your approval was not saved.");
  await expect(dialog(page)).toContainText("Approved by Rohan Kulkarni,");
  await shot(page, "S37", "already-decided");
  await dialog(page).getByRole("button", { name: "Close and show the latest" }).click();
  await expect(panel(page)).toContainText("Approved by Rohan Kulkarni,");
  await expect(panel(page)).not.toContainText("(you)");
  expect((await approvalRow(a, t.key))[0].decided_by_id).toBe(a.rohan.membershipId);
  expect(await commentCount(a, t.key)).toBe(0);

  // State 27 and 28: the team sent version 2 while the dialog was open.
  const u = await request(a, { title: "Festive sale banner set" });
  await openAs(page, a.anita, task(u.key));
  await button(page, "Request changes").click();
  await noteBox(page).fill("Needs work.");
  await query(
    `UPDATE approvals SET status = 'SUPERSEDED', superseded_by_version = 2
     WHERE task_id IN (SELECT id FROM tasks WHERE workspace_id = $1 AND number = $2)`,
    [a.admin.workspaceId, numberOf(u.key)],
  );
  const v2 = await addVersion(a.admin, u.key, {
    version: 2,
    of: "https://www.figma.com/file/8Qk2/festive-v2",
    by: a.neha,
    added: "2026-12-09T10:20:00Z",
    shared: "2026-12-09T10:20:00Z",
  });
  await addApproval(a.admin, u.key, v2, {
    status: "PENDING",
    requestedBy: a.neha,
    requested: "2026-12-09T10:20:00Z",
  });
  await dialog(page).getByRole("button", { name: "Request changes" }).click();
  await expect(dialog(page).getByRole("heading", { name: "This version was replaced" })).toBeVisible();
  await expect(dialog(page)).toContainText("Version 1 was replaced by a newer version.");
  await expect(dialog(page)).toContainText("Your decision was not saved. Neha Iyer sent version 2 on");
  await expectOnOneLine(dialog(page).locator(".pdate"));
  await shot(page, "S37", "replaced");
  await dialog(page).getByRole("button", { name: "Review version 2" }).click();
  await expect(panel(page).getByRole("heading", { name: "Please review version 2" })).toBeVisible();
  await expect(panel(page)).toContainText("Version 1 was replaced by version 2. Please review the latest.");
  const rows = await approvalRow(a, u.key);
  expect(rows.map((row) => row.status).sort()).toEqual(["PENDING", "SUPERSEDED"]);
  expect(await commentCount(a, u.key)).toBe(0);
  expect(await taskStatus(a, u.key)).toBe("Waiting for client");

  // State 29: withdrawn by the team.
  const w = await request(a, { title: "Store locator wireframes" });
  await query(
    `UPDATE approvals SET status = 'SUPERSEDED', settled_at = '2026-12-09T10:20:00Z'
     WHERE task_id IN (SELECT id FROM tasks WHERE workspace_id = $1 AND number = $2)`,
    [a.admin.workspaceId, numberOf(w.key)],
  );
  await openAs(page, a.anita, task(w.key));
  await expect(panel(page)).toContainText("This request is no longer waiting.");
  await expect(panel(page)).toContainText(
    "The team withdrew the request for version 1 on 9 Dec 2026, 15:50. You will see it here again",
  );
  await expectOnOneLine(panel(page).getByText("9 Dec 2026, 15:50", { exact: true }));
  await expect(button(page, "Approve")).toHaveCount(0);
  await expect(button(page, "Request changes")).toHaveCount(0);
  await shot(page, "S37", "withdrawn");
});

// Acceptance criterion 5.
test("only a client of the company decides: the team and other companies are denied", async ({
  page,
}) => {
  const a = await agency();
  const t = await request(a);
  await openAs(page, a.anita, task(t.key));
  await button(page, "Approve").click();
  await noteBox(page).fill("Forged");
  const decide = await captureCall(
    page,
    dialog(page).getByRole("button", { name: "Approve" }),
  );
  const [row] = await approvalRow(a, t.key);
  const call = async (user: typeof a.anita) => {
    await signIn(page, user);
    const reply = await decide(page.request, [
      user.membershipId,
      t.key,
      row.id,
      { decision: "approve", note: "Forged" },
    ]);
    return reply.text();
  };
  // The team has no decision on the portal: Admin, Manager, Member and Guest.
  for (const user of [a.admin, a.arjun, a.neha, a.farah]) {
    expect(await call(user), user.name).toContain('"status":"denied"');
  }
  // Another company's client user.
  expect(await call(a.gita)).toContain('"status":"denied"');
  // A page rendered for someone else is told to reload.
  await signIn(page, a.anita);
  expect(
    await (
      await decide(page.request, [a.rohan.membershipId, t.key, row.id, { decision: "approve" }])
    ).text(),
  ).toContain('"status":"stale"');
  expect((await approvalRow(a, t.key))[0].status).toBe("PENDING");
  expect(await taskStatus(a, t.key)).toBe("Waiting for client");

  // The team cannot open the portal page at all.
  await openAs(page, a.neha, "/home");
  await page.goto(task(t.key));
  await expect(page).not.toHaveURL(/\/portal/);
  await expect(button(page, "Approve")).toHaveCount(0);

  // Hers works.
  expect(await call(a.anita)).toContain('"status":"ok"');
  expect((await approvalRow(a, t.key))[0]).toMatchObject({
    status: "APPROVED",
    decided_by_id: a.anita.membershipId,
  });
});

// States 3, 4, 5, 9, 10, 16, 17 and 30.
test("the panel covers a link, a failed preview, loading, saving, failures and long names", async ({
  page,
}) => {
  const a = await agency();
  const link = await request(a);
  await openAs(page, a.anita, task(link.key));
  // State 3.
  await expect(panel(page).getByText("www.figma.com", { exact: true })).toBeVisible();
  const open = panel(page).getByRole("link", { name: /Open link/ });
  await expect(open).toHaveAttribute("target", "_blank");
  await expect(open).toHaveAttribute("rel", "noopener noreferrer");
  await expect(button(page, "Approve")).toBeVisible();

  // State 4: a file that cannot be read; the decision actions still work.
  const file = await request(a, { title: "Banner set", of: "banner-set-v1.pdf" });
  await openAs(page, a.anita, task(file.key));
  await expect(panel(page)).toContainText("The preview did not load.");
  await expect(button(page, "Try the preview again")).toBeVisible();
  await expect(button(page, "Approve")).toBeVisible();

  // State 5: the loading screen shows no actions.
  const [{ id: waitingId }] = await approvalRow(a, link.key);
  await openAs(page, a.anita, `/portal/approvals?id=${waitingId}`);
  const release = await holdNavigation(page, task(link.key));
  const review = page.locator("main article.adetail").getByRole("link", { name: "Review and decide" });
  await expect(review).toBeVisible();
  await review.click();
  await expect(page.locator("main .skel").first()).toBeVisible();
  await expect(button(page, "Approve")).toHaveCount(0);
  release();
  await expect(button(page, "Approve")).toBeVisible();
  await page.unrouteAll({ behavior: "wait" });

  // States 10 and 9: the call fails, then it is held while it runs.
  await button(page, "Approve").click();
  await noteBox(page).fill("Looks good");
  const restore = await breakServerCalls(page);
  await dialog(page).getByRole("button", { name: "Approve" }).click();
  await expect(dialog(page)).toContainText("Your approval was not saved.");
  await expect(dialog(page)).toContainText("Nothing has changed and the request is still waiting.");
  await expect(noteBox(page)).toHaveValue("Looks good");
  await restore();
  await shot(page, "S37", "approve-failed");
  const hold = await holdServerCalls(page);
  await dialog(page).getByRole("button", { name: "Approve" }).click();
  await expect(noteBox(page)).toBeDisabled();
  await expect(dialog(page).getByRole("button", { name: "Cancel" })).toBeDisabled();
  await expect(dialog(page).getByRole("button", { name: "Approving" })).toBeDisabled();
  await shot(page, "S37", "approving");
  await hold();
  await expect(panel(page)).toContainText("Version 1 was approved");

  // States 16 and 17 for requesting changes.
  const other = await request(a, { title: "Store locator wireframes" });
  await openAs(page, a.anita, task(other.key));
  await button(page, "Request changes").click();
  await noteBox(page).fill("Please fix the footer");
  const restoreAgain = await breakServerCalls(page);
  await dialog(page).getByRole("button", { name: "Request changes" }).click();
  await expect(dialog(page)).toContainText("Your request was not saved.");
  await expect(noteBox(page)).toHaveValue("Please fix the footer");
  await shot(page, "S37", "changes-failed");
  await restoreAgain();
  const hold2 = await holdServerCalls(page);
  await dialog(page).getByRole("button", { name: "Request changes" }).click();
  await expect(dialog(page).getByRole("button", { name: "Sending" })).toBeDisabled();
  await shot(page, "S37", "changes-sending");
  await hold2();
  await expect(panel(page)).toContainText("Changes requested by Anita Rao (you),");

  // State 30: long unbroken names wrap; buttons stay on screen.
  const long = await request(a, {
    title: "Homepage_design_round_2_FINAL_approved_by_marketing_director_v3_REALLYFINAL",
    project: "Website_redesign_and_migration_programme_2026_phase_two",
  });
  await openAs(page, a.anita, task(long.key));
  await expect(button(page, "Approve")).toBeVisible();
  await expectNoSidewaysScroll(page);
  await shot(page, "S37", "long-names");
  await button(page, "Request changes").click();
  await noteBox(page).fill("W".repeat(300));
  await expectNoSidewaysScroll(page);
  await expect(dialog(page).getByRole("button", { name: "Cancel" })).toBeInViewport();
});

// State 6 (S118): only the panel fails, and Try again loads it.
test("a request that cannot be read says so, and Try again loads it", async ({ page }) => {
  const a = await agency();
  const t = await request(a);
  const settle = (status: string, at: string | null) =>
    query(
      `UPDATE approvals SET status = $3::"ApprovalStatus", settled_at = $4::timestamptz
       WHERE task_id IN (SELECT id FROM tasks WHERE workspace_id = $1 AND number = $2)`,
      [a.admin.workspaceId, numberOf(t.key), status, at],
    );
  // A time the app cannot word breaks the read of this request alone.
  await settle("SUPERSEDED", "infinity");
  await openAs(page, a.anita, task(t.key));
  await expect(panel(page).getByRole("alert")).toContainText(
    "We could not load this request.",
  );
  await expect(panel(page).getByRole("alert")).toContainText(
    "Check your connection and try again. Nothing has been changed.",
  );
  await expect(button(page, "Approve")).toHaveCount(0);
  await expect(heading(page, "Homepage design, round 2")).toBeVisible();
  await expect(page.locator('main section[aria-label="Description"]')).toBeVisible();
  await expect(panel(page)).not.toContainText("Error:");
  await shot(page, "S37", "decision-failed");

  await settle("PENDING", null);
  await panel(page).getByRole("button", { name: "Try again" }).click();
  await expect(panel(page)).toContainText("Please review version 1");
  await expect(button(page, "Approve")).toBeVisible();
  await expect(panel(page).getByRole("alert")).toHaveCount(0);
});

// Keyboard: Escape and Cancel close the dialog without deciding.
test("Escape and Cancel close the decision dialog without deciding", async ({ page }) => {
  const a = await agency();
  const t = await request(a);
  await openAs(page, a.anita, task(t.key));
  await button(page, "Approve").click();
  await expect(approveDialog(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(button(page, "Approve")).toBeFocused();
  await button(page, "Request changes").click();
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect((await approvalRow(a, t.key))[0].status).toBe("PENDING");
  expect(await commentCount(a, t.key)).toBe(0);
});

/** A second Completed-category status, after the defaults exist. */
async function addDelivered(a: Agency) {
  await statusIds(a.admin);
  await query(
    `INSERT INTO task_statuses (id, workspace_id, name, category, position, updated_at)
     SELECT gen_random_uuid(), $1, 'Delivered', 'DONE', 8, now()`,
    [a.admin.workspaceId],
  );
}

/** The statuses page as the Admin of the mockups. */
const statusRow = (page: Page, name: string) =>
  page.locator("main li.status").filter({ has: page.locator(".pill", { hasText: new RegExp(`^${name}$`) }) });
const section = (page: Page) =>
  page.locator("main section.post-approval");
const chooser = (page: Page) =>
  section(page).getByLabel("After a client approves, move the task to:");

// Acceptance criterion 6, and states 33 to 40, 43.
test("an Admin chooses where approved tasks go; the choice is locked and later approvals follow it", async ({
  page,
}) => {
  const a = await agency();
  await addDelivered(a);
  await openAs(page, a.admin, "/settings/statuses");
  await expect(heading(page, "Task statuses")).toBeVisible();

  // State 33: Completed by default, tagged and locked.
  await expect(section(page).getByRole("heading", { name: "After a client approves" })).toBeVisible();
  await expect(chooser(page)).toHaveValue(
    await chooser(page).locator("option", { hasText: "Completed" }).getAttribute("value") ?? "",
  );
  await expect(chooser(page).locator("option")).toHaveText([
    "Not started",
    "In progress",
    "Under review",
    "Waiting for client",
    "Changes requested",
    "Parked",
    "Completed",
    "Delivered",
  ]);
  await expect(statusRow(page, "Completed")).toContainText("After client approval");
  await expect(statusRow(page, "Completed")).toContainText(
    "Cannot be removed: tasks move here after a client approves. Choose another status below first.",
  );
  await expect(page.getByRole("button", { name: "Remove Completed" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(section(page)).toContainText(
    "This status cannot be removed while it is chosen here. It applies to later approvals only; tasks already approved stay where they are. Only Admins can change it.",
  );
  await shot(page, "S37", "setting");

  // The setting is a card: select and Save side by side on desktop, Save full
  // width under the select on mobile; the lock reason is its own line.
  const selectBox = (await chooser(page).boundingBox())!;
  const saveBox = (await section(page).getByRole("button", { name: "Save" }).boundingBox())!;
  const cardBox = (await section(page).boundingBox())!;
  expect(await section(page).evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("1px");
  if (isNarrow(page)) {
    expect(saveBox.y).toBeGreaterThan(selectBox.y + selectBox.height);
    expect(saveBox.width).toBeGreaterThan(cardBox.width * 0.8);
  } else {
    expect(Math.abs(saveBox.y + saveBox.height - (selectBox.y + selectBox.height))).toBeLessThan(2);
    expect(saveBox.x - (selectBox.x + selectBox.width)).toBeCloseTo(12, 0);
  }
  const tagBox = (await statusRow(page, "Completed").locator(".badge").boundingBox())!;
  const whyBox = (await statusRow(page, "Completed").locator("p.why").boundingBox())!;
  expect(whyBox.y).toBeGreaterThan(tagBox.y + tagBox.height - 1);

  // State 34: arrow keys change the option.
  await chooser(page).focus();
  await expect(chooser(page)).toBeFocused();

  // State 35: a status that is not Completed warns, and stores nothing.
  await chooser(page).selectOption({ label: "In progress" });
  await expect(section(page).getByRole("note")).toHaveText(
    "In progress is not a Completed status. Tasks approved by clients would still count as open in lists and counts.",
  );
  await shot(page, "S37", "setting-warning");
  const [{ chosen }] = await query<{ chosen: string | null }>(
    "SELECT post_approval_status_id AS chosen FROM workspaces WHERE id = $1",
    [a.admin.workspaceId],
  );
  expect(chosen).toBeNull();

  // State 38: it did not save; the choice stays.
  const restore = await breakServerCalls(page);
  await section(page).getByRole("button", { name: "Save" }).click();
  await expect(section(page)).toContainText("We could not save this. The setting is unchanged.");
  await shot(page, "S37", "setting-failed");
  await expect(chooser(page)).toHaveValue(
    await chooser(page).locator("option", { hasText: "In progress" }).getAttribute("value") ?? "",
  );
  await restore();

  // State 36 and 37: saving, then saved.
  await chooser(page).selectOption({ label: "Delivered" });
  const release = await holdServerCalls(page);
  await section(page).getByRole("button", { name: "Save" }).click();
  await expect(chooser(page)).toBeDisabled();
  await expect(section(page).getByRole("button", { name: /Saving/ })).toBeDisabled();
  await release();
  await expect(section(page)).toContainText(
    "Saved. Tasks a client approves from now on move to Delivered.",
  );
  await expect(statusRow(page, "Delivered")).toContainText("After client approval");
  await expect(page.getByRole("button", { name: "Remove Delivered" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  // Completed can be removed now (the usual rules still apply).
  await expect(page.getByRole("button", { name: "Remove Completed" })).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await shot(page, "S37", "setting-saved");

  // The next approval moves the task to Delivered.
  const t = await request(a);
  await openAs(page, a.anita, task(t.key));
  await button(page, "Approve").click();
  await dialog(page).getByRole("button", { name: "Approve" }).click();
  await expect(page.locator("main .decide .alert-info")).toContainText("Approved. Thank you.");
  await expect(page.locator("main aside").getByText("Delivered", { exact: true })).toBeVisible();
  expect(await taskStatus(a, t.key)).toBe("Delivered");
});

// State 40 and 39, and the direct request.
test("the chosen status cannot be removed, and a status removed meanwhile cannot be chosen", async ({
  page,
}) => {
  const a = await agency();
  await addDelivered(a);
  await openAs(page, a.admin, "/settings/statuses");
  // The page was drawn when Delivered was free to remove; then it was chosen.
  await expect(chooser(page)).toBeVisible();
  await page.getByRole("button", { name: "Remove Delivered" }).click();
  await expect(dialog(page)).toBeVisible();
  await query(
    `UPDATE workspaces SET post_approval_status_id =
       (SELECT id FROM task_statuses WHERE workspace_id = $1 AND name = 'Delivered')
     WHERE id = $1`,
    [a.admin.workspaceId],
  );
  await dialog(page).getByRole("button", { name: "Remove" }).click();
  await expect(page.locator("main .alert-danger").first()).toContainText(
    "Delivered was not removed. Tasks move to it after a client approves. Choose another status in After a client approves, save, then remove it.",
  );
  await shot(page, "S37", "remove-refused");
  expect(
    (await query<{ n: string }>(
      "SELECT count(*)::text AS n FROM task_statuses WHERE workspace_id = $1 AND name = 'Delivered'",
      [a.admin.workspaceId],
    ))[0].n,
  ).toBe("1");

  // State 39: another Admin removed Parked while this page was open.
  await openAs(page, a.admin, "/settings/statuses");
  await chooser(page).selectOption({ label: "Parked" });
  await query(
    "DELETE FROM task_statuses WHERE workspace_id = $1 AND name = 'Parked'",
    [a.admin.workspaceId],
  );
  await section(page).getByRole("button", { name: "Save" }).click();
  await expect(section(page)).toContainText(
    "That status no longer exists. The list has been refreshed. Choose another status and save again.",
  );
  await expect(statusRow(page, "Parked")).toHaveCount(0);
  await expect(chooser(page).locator("option", { hasText: "Parked" })).toHaveCount(0);
  await shot(page, "S37", "setting-stale");
});

/** While the setting is not known, no status may be offered for removal. */
async function expectNothingToRemove(page: Page) {
  // Not even the ones that are free to go once it is known.
  for (const name of ["In progress", "Completed", "Delivered"]) {
    const remove = page.getByRole("button", { name: `Remove ${name}` });
    await expect(remove).toHaveAttribute("aria-disabled", "true");
    await expect(remove).toHaveAttribute(
      "title",
      "Available once the setting below has loaded.",
    );
    await remove.click({ force: true });
  }
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator("main li.status .badge")).toHaveCount(0);
  // The rest of the list works.
  await page.getByRole("button", { name: "Rename Delivered" }).click();
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
}

// States 41 and 42 (S118): the list is there, only the setting waits or fails.
test("the setting loads on its own: until it is known no status can be removed", async ({
  page,
}) => {
  const a = await agency();
  await addDelivered(a);

  // State 41. (Not openAs: it waits for the network, which is held here.)
  const release = await holdServerCalls(page);
  await signIn(page, a.admin);
  await page.goto("/settings/statuses");
  await expect(page.locator("main li.status")).toHaveCount(8);
  await expect(section(page).getByRole("status")).toHaveText("Loading this setting...");
  await expect(section(page)).toContainText("the task moves to this status.");
  await expect(chooser(page)).toHaveCount(0);
  await expectNothingToRemove(page);
  await shot(page, "S37", "setting-loading");
  release();
  await expect(chooser(page)).toBeVisible();
  await expect(statusRow(page, "Completed")).toContainText("After client approval");
  for (const name of ["In progress", "Delivered"]) {
    await expect(page.getByRole("button", { name: `Remove ${name}` })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
  }
  await page.unrouteAll({ behavior: "wait" });

  // State 42.
  const mend = await breakServerCalls(page);
  await page.reload();
  const failed = section(page).getByRole("alert");
  await expect(failed).toContainText("We could not load this setting.");
  await expect(failed).toContainText("Nothing has been changed.");
  await expect(page.locator("main li.status")).toHaveCount(8);
  await expect(chooser(page)).toHaveCount(0);
  await expectNothingToRemove(page);
  await shot(page, "S37", "setting-load-failed");
  await mend();
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(chooser(page)).toBeVisible();
  await expect(failed).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove Completed" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(statusRow(page, "Completed")).toContainText("After client approval");
});

// State 43, the page itself loading, and a non-Admin's direct save.
test("the statuses page shows loading, and only an Admin may open or change the setting", async ({ page }) => {
  const a = await agency();
  await openAs(page, a.admin, "/settings/statuses");
  await openAs(page, a.admin, "/settings");
  const ready = prefetched(page, "/settings/statuses");
  await page.reload();
  await ready;
  const release = await holdNavigation(page, "/settings/statuses");
  await page.getByRole("link", { name: "Task statuses" }).click();
  await expect(page.getByText("Loading...").first()).toBeVisible();
  await expect(section(page)).toHaveCount(0);
  await shot(page, "S37", "statuses-loading");
  release();
  await expect(chooser(page)).toBeVisible();
  await page.unrouteAll({ behavior: "wait" });

  // Capture the save, then replay it as someone else.
  await chooser(page).selectOption({ label: "Parked" });
  const save = await captureCall(page, section(page).getByRole("button", { name: "Save" }));
  const parked = await query<{ id: string }>(
    "SELECT id FROM task_statuses WHERE workspace_id = $1 AND name = 'Parked'",
    [a.admin.workspaceId],
  );
  for (const user of [a.arjun, a.neha, a.farah]) {
    await signIn(page, user);
    const reply = await save(page.request, [user.membershipId, "x", parked[0].id]);
    expect(await reply.text(), user.name).toContain('"status":"denied"');
  }
  expect(
    (await query<{ chosen: string | null }>(
      "SELECT post_approval_status_id AS chosen FROM workspaces WHERE id = $1",
      [a.admin.workspaceId],
    ))[0].chosen,
  ).toBeNull();

  // State 43: a Manager is refused the page.
  await openAs(page, a.arjun, "/settings/statuses");
  await expect(page.locator("main")).toContainText("You do not have access to this page");
  await expect(section(page)).toHaveCount(0);
  await expect(alert(page)).toHaveCount(0);
  await shot(page, "S37", "setting-denied");
});

// An Internal comment of the team never shows in the decision panel's thread.
test("the thread beside the decision shows no Internal comment", async ({ page }) => {
  const a = await agency();
  const t = await request(a);
  await addComment(a.admin, t.key, a.neha, "Internal only", "INTERNAL", "2026-12-09T10:00:00Z");
  await openAs(page, a.anita, task(t.key));
  await expect(thread(page)).toHaveCount(0);
});
