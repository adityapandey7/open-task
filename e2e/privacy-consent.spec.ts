// E11 S92: the privacy notice gate, consent records and withdrawing WhatsApp
// consent, on the staff app and in the client portal. Mockup states are named in
// the comments; every check runs at both viewports. Not drawn here: the loading
// fallback of the notice page, a flash that Playwright cannot hold in a
// production build.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import {
  createSession,
  createUser,
  query,
  readLink,
  sessionCount,
  type TestUser,
} from "./auth-db";
import {
  addApproval,
  addApprovalLink,
  addClientUser,
  addMember,
  addTasks,
  addVersion,
  shot,
  studio,
} from "./client-work-db";
import {
  breakServerCalls,
  button,
  captureCall,
  hasSessionCookie,
  heading,
  holdServerCalls,
} from "./helpers";
import { saveScreenshot } from "./screenshot";

const TITLE = "Before you start: our privacy notice";
const baseURL = () => test.info().project.use.baseURL!;
const MOMENT = /\w{3} \d{1,2} \w{3} 20\d\d, \d{1,2}:\d{2} [ap]m/;

const accepted = (userId: string) =>
  query<{ action: string; version: number; recorded_at: Date }>(
    `SELECT action::text, version, recorded_at FROM consent_records
     WHERE user_id = $1 AND kind::text = 'PRIVACY_NOTICE' ORDER BY recorded_at, id`,
    [userId],
  );
const whatsappChoices = (userId: string) =>
  query<{ action: string; version: number }>(
    `SELECT action::text, version FROM consent_records
     WHERE user_id = $1 AND kind::text = 'WHATSAPP' ORDER BY recorded_at, id`,
    [userId],
  );

/** A user who has not seen the notice, signed in by a session made directly. */
async function newcomer(
  page: Page,
  over: { role?: string; name?: string; workspaceName?: string } = {},
): Promise<TestUser> {
  const user = await createUser({
    workspaceName: "Brightside Studio",
    ...over,
    accept: false,
  });
  await page.context().addCookies([await createSession(user.userId, baseURL())]);
  return user;
}

/** Accepted, with a phone number; opted in to WhatsApp when asked. */
async function member(
  page: Page,
  over: { role?: string; name?: string; whatsapp?: boolean; phone?: boolean } = {},
): Promise<TestUser> {
  const { whatsapp = true, phone = true, ...rest } = over;
  const user = await createUser({ workspaceName: "Brightside Studio", ...rest });
  if (phone) {
    await query("UPDATE users SET phone = '+919876543210' WHERE id = $1", [user.userId]);
  }
  if (phone && whatsapp) {
    await query("UPDATE users SET whatsapp_opt_in_at = now() - interval '1 day' WHERE id = $1", [
      user.userId,
    ]);
  }
  await page.context().addCookies([await createSession(user.userId, baseURL())]);
  return user;
}

async function queue(user: TestUser, statuses: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const status of statuses) {
    const id = randomUUID();
    ids.push(id);
    await query(
      `INSERT INTO outbound_whatsapp (id, user_id, template, params, status, updated_at)
       VALUES ($1, $2, 'approval_request', '{"link":"https://x.test/a"}', $3::"WhatsAppStatus", now())`,
      [id, user.userId, status],
    );
  }
  return ids;
}
const statuses = (ids: string[]) =>
  query<{ status: string }>(
    `SELECT status::text FROM outbound_whatsapp WHERE id = ANY($1) ORDER BY id`,
    [ids],
  ).then((rows) => rows.map((row) => row.status));

const tick = (page: Page) =>
  page.getByRole("checkbox", { name: /I have read the (updated )?privacy notice/ });
// By position, not name: while saving, the button's name is "Saving...".
const accept = (page: Page) => page.locator("main .pnfoot button.btn-primary");
const signOut = (page: Page) => page.getByRole("button", { name: "Sign out", exact: true });
const gateStatus = (page: Page) => page.locator("main p.pnstatus");
const gateAlert = (page: Page) => page.locator("main .pnerror");

const panel = (page: Page) => page.locator("main section.pvpanel");
const toggle = (page: Page) =>
  panel(page).getByRole("switch", { name: /WhatsApp (approval )?reminders/ });
const withdrawDialog = (page: Page) =>
  page.getByRole("dialog", { name: "Withdraw WhatsApp consent?" });

async function openProfile(page: Page, path = "/profile") {
  await page.goto(path);
  await expect(heading(page, "My profile")).toBeVisible();
  await expect(panel(page)).toBeVisible();
  await page.waitForLoadState("networkidle");
}

// ---- Criterion 1: first sign-in shows the notice; acceptance is recorded ----

test("a new user is shown the privacy notice at first sign-in, and acceptance is recorded with version and time", async ({
  page,
}) => {
  // State 1 (staff, default): signs in with a real link, as a new user would.
  const user = await createUser({
    name: "Priya Nair",
    workspaceName: "Brightside Studio",
    accept: false,
  });
  await page.goto("/sign-in");
  await page.getByLabel("Email address").fill(user.email);
  await button(page, "Email me a sign-in link").click();
  await expect(heading(page, "Check your email")).toBeVisible();
  await page.goto(await readLink(user.email));
  await button(page, "Sign in").click();

  await expect(page).toHaveURL(/\/privacy\/accept$/);
  await expect(heading(page, TITLE)).toBeVisible();
  await expect(page.getByText("Priya, please read how Brightside Studio and Open Task")).toBeVisible();
  // The placeholder is labelled, and the version is shown.
  await expect(
    page.locator("main").getByRole("note").getByText("Placeholder text, pending legal review."),
  ).toBeVisible();
  await expect(page.locator("main .pnbadge")).toHaveText("Version 1");
  await expect(
    page.getByRole("region", { name: "Privacy notice text" }).getByRole("heading", {
      name: "What we collect",
    }),
  ).toBeVisible();
  expect(await accepted(user.userId)).toEqual([]);

  // Unticked: the button explains itself and does nothing.
  await expect(accept(page)).toHaveAttribute("aria-disabled", "true");
  await expect(accept(page)).toHaveText("Accept and continue");
  await expect(gateStatus(page)).toHaveText("Tick the box to continue.");
  // Playwright will not click what is aria-disabled, so force it, as a person would.
  await accept(page).click({ force: true });
  await expect(page).toHaveURL(/\/privacy\/accept$/);
  expect(await accepted(user.userId)).toEqual([]);
  await shot(page, "S92", "notice-staff");
  // S138: the text goes on below the edge, and the shadow that says so
  // (drawn by the box, behind the text) is gone at the end.
  const text = page.getByRole("region", { name: "Privacy notice text" });
  expect(await text.evaluate((box) => box.scrollHeight - box.clientHeight)).toBeGreaterThan(20);
  await expect(text).toHaveCSS("background-attachment", "local, scroll, scroll");
  await text.evaluate((box) => box.scrollTo(0, box.scrollHeight));
  await expect(text.getByRole("heading", { name: "Your rights" })).toBeInViewport();
  await saveScreenshot(page, "S92", "notice-end");
  await text.evaluate((box) => box.scrollTo(0, 0));

  // Ticked, with the keyboard focus ring on the box.
  await tick(page).focus();
  await page.keyboard.press("Space");
  await expect(tick(page)).toBeChecked();
  await expect(accept(page)).not.toHaveAttribute("aria-disabled", "true");
  await expect(gateStatus(page)).toHaveText("Ready. Accepting records version 1 and the time.");
  await saveScreenshot(page, "S92", "notice-ticked");

  const before = Date.now();
  await accept(page).click();
  await expect(heading(page, "My Work")).toBeVisible();
  await expect(page).toHaveURL(/\/home$/);

  const [record, ...rest] = await accepted(user.userId);
  expect(rest).toEqual([]);
  expect(record).toMatchObject({ action: "ACCEPTED", version: 1 });
  expect(Math.abs(record.recorded_at.getTime() - before)).toBeLessThan(60_000);

  // It is not asked again, on this page or the next.
  await page.goto("/profile");
  await expect(heading(page, "My profile")).toBeVisible();
  await page.goto("/privacy/accept");
  await expect(page).toHaveURL(/\/home$/);
  expect(await accepted(user.userId)).toHaveLength(1);
});

test("every signed-in page sends someone who has not accepted to the notice", async ({ page }) => {
  await newcomer(page);
  for (const path of ["/home", "/dashboard", "/profile", "/people", "/notifications", "/clients"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/privacy\/accept$/);
    await expect(heading(page, TITLE)).toBeVisible();
  }
});

test("a portal Client sees the notice in the portal and lands on the portal after accepting", async ({
  page,
}) => {
  // State 1b.
  const user = await newcomer(page, { role: "CLIENT", name: "Marcus Lee" });
  await page.goto("/portal");
  await expect(page).toHaveURL(/\/privacy\/accept$/);
  await expect(heading(page, TITLE)).toBeVisible();
  await expect(page.getByText("Marcus, please read how Brightside Studio")).toBeVisible();
  // Visible: while a page streams in, React keeps a hidden copy of it.
  const portalBar = page.locator(".pnbar").filter({ visible: true });
  await expect(portalBar).toContainText("Client portal - Brightside Studio");
  await expect(portalBar.locator(".pnrole")).toHaveText("Client");
  // The portal text, not the staff text.
  const text = page.getByRole("region", { name: "Privacy notice text" });
  await expect(text).toContainText("approvals and comments you submit");
  await expect(text).not.toContainText("WhatsApp");
  await shot(page, "S92", "notice-portal");

  await tick(page).check();
  await accept(page).click();
  await expect(page).toHaveURL(/\/portal$/);
  expect((await accepted(user.userId))[0]).toMatchObject({ action: "ACCEPTED", version: 1 });
});

test("the notice page needs a sign-in, and goes on for someone who already accepted", async ({
  page,
}) => {
  await page.goto("/privacy/accept");
  await expect(page).toHaveURL(/\/sign-in\?notice=required$/);

  await member(page);
  await page.goto("/privacy/accept");
  await expect(page).toHaveURL(/\/home$/);
});

test("Sign out is available from the notice, and the notice is not blocked for the public page", async ({
  page,
}) => {
  const user = await newcomer(page);
  await page.goto("/home");
  await expect(heading(page, TITLE)).toBeVisible();
  expect(await sessionCount(user.userId)).toBe(1);

  await signOut(page).click();
  await expect(page).toHaveURL(/\/sign-in\?notice=signed-out$/);
  expect(await hasSessionCookie(page)).toBe(false);
  expect(await sessionCount(user.userId)).toBe(0);
  expect(await accepted(user.userId)).toEqual([]);

  // Anyone can read the notice, with nothing to accept.
  await page.goto("/privacy");
  await expect(heading(page, "Privacy notice")).toBeVisible();
  await expect(page.locator("main .pnbadge")).toHaveText("Version 1");
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByRole("button")).toHaveCount(0);
  await shot(page, "S92", "public-notice");
});

// ---- States 2 and 3: saving, and an error with Try again ----

test("shows Saving while the acceptance is written, with the controls locked", async ({ page }) => {
  const user = await newcomer(page);
  await page.goto("/privacy/accept");
  await tick(page).check();
  const release = await holdServerCalls(page);

  await accept(page).click();
  await expect(accept(page)).toHaveText("Saving...");
  await expect(accept(page)).toHaveAttribute("aria-disabled", "true");
  await expect(tick(page)).toBeDisabled();
  await expect(signOut(page)).toBeDisabled();
  await expect(gateStatus(page)).toHaveText("Saving your acceptance...");
  await shot(page, "S92", "saving");

  release();
  await expect(page).toHaveURL(/\/home$/);
  expect(await accepted(user.userId)).toHaveLength(1);
});

test("a failed save lets nobody through, keeps the tick, and Try again repeats it", async ({
  page,
}) => {
  const user = await newcomer(page);
  await page.goto("/privacy/accept");
  await tick(page).check();
  const heal = await breakServerCalls(page);

  await accept(page).click();
  await expect(gateAlert(page).getByText("We could not save your acceptance.")).toBeVisible();
  await expect(gateAlert(page)).toContainText("Nothing was recorded and you have not been signed out.");
  await expect(gateStatus(page)).toHaveText("Error: acceptance not saved.");
  await expect(tick(page)).toBeChecked();
  expect(await accepted(user.userId)).toEqual([]);
  expect(await hasSessionCookie(page)).toBe(true);
  await expect(page).toHaveURL(/\/privacy\/accept$/);
  await shot(page, "S92", "error");

  await heal();
  await gateAlert(page).getByRole("button", { name: "Try again" }).click();
  await expect(page).toHaveURL(/\/home$/);
  expect(await accepted(user.userId)).toHaveLength(1);
});

test("a forged or stale version records nothing and does not let anyone through", async ({
  page,
  request,
}) => {
  const user = await newcomer(page);
  await page.goto("/privacy/accept");
  await tick(page).check();
  const replay = await captureCall(page, accept(page));

  for (const version of [99, 0, "1", null]) {
    const response = await replay(page.request, [version]);
    expect(response.ok()).toBe(true);
    expect(await response.text()).toContain("stale");
  }
  expect(await accepted(user.userId)).toEqual([]);
  // And with no session at all nothing is recorded either.
  await replay(request, [1]);
  expect(await accepted(user.userId)).toEqual([]);

  await page.goto("/home");
  await expect(page).toHaveURL(/\/privacy\/accept$/);
});

// ---- State 4: a new version asks again ----

test("a new notice version asks again, says what was accepted before, and keeps the old record", async ({
  page,
}) => {
  const user = await member(page, { name: "Priya Nair", phone: false });
  await page.goto("/home");
  await expect(heading(page, "My Work")).toBeVisible();

  // The test header raises the version in force, as a later release would.
  await page.setExtraHTTPHeaders({ "x-test-notice-version": "2" });
  await page.goto("/home");
  await expect(page).toHaveURL(/\/privacy\/accept$/);
  await expect(heading(page, "We updated our privacy notice")).toBeVisible();
  await expect(
    page.getByText("Please review the changes and accept version 2 to keep using your workspace."),
  ).toBeVisible();
  const diff = page.locator("main dl.pndiff");
  await expect(diff).toContainText("Version 1 on");
  await expect(diff).toContainText("Version 2, effective 20 Dec 2026");
  await expect(diff.getByText("What changed")).toBeVisible();
  await expect(tick(page)).not.toBeChecked();
  await expect(tick(page)).toHaveAccessibleName(/updated privacy notice \(version 2\)/);
  await shot(page, "S92", "reprompt");

  await tick(page).check();
  await accept(page).click();
  await expect(page).toHaveURL(/\/home$/);
  const records = await accepted(user.userId);
  expect(records.map((record) => record.version)).toEqual([1, 2]);

  // Back at the real version, nothing is asked.
  await page.setExtraHTTPHeaders({});
  await page.goto("/profile");
  await expect(heading(page, "My profile")).toBeVisible();
});

// ---- State 7: the no-login approval page ----

test("the emailed approval page is not blocked and links to the notice", async ({ page }) => {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  const anita = await addClientUser(all.admin, "Anita Rao", all.acme);
  const [key] = await addTasks(all.admin, [
    {
      title: "Spring campaign landing page",
      owner: neha,
      clientId: all.acme,
      visibility: "SHARED",
      status: "Waiting for client",
      due: "2026-12-11",
    },
  ]);
  const versionId = await addVersion(all.admin, key, {
    version: 1,
    of: "https://www.figma.com/file/8Qk2/homepage",
    by: neha,
    added: "2026-12-09T09:00:00Z",
    shared: "2026-12-09T09:58:00Z",
  });
  const approvalId = await addApproval(all.admin, key, versionId, {
    status: "PENDING",
    requestedBy: neha,
    requested: "2026-12-09T09:58:00Z",
  });
  const token = await addApprovalLink(all.admin, approvalId, anita);

  await page.goto(`/approve/${token}`);
  await expect(page.locator("main h1")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/approve/${token}$`));
  const footer = page.locator("footer.sitefoot");
  await expect(footer).toContainText("via Open Task");
  const link = footer.getByRole("link", { name: /Privacy notice/ });
  await expect(link).toHaveAttribute("href", "/privacy");
  await expect(link).toHaveAttribute("target", "_blank");
  // Nothing to tick on this page.
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await shot(page, "S92", "approval-footer");

  const [popup] = await Promise.all([page.waitForEvent("popup"), link.click()]);
  await expect(heading(popup, "Privacy notice")).toBeVisible();
  await expect(popup).toHaveURL(/\/privacy$/);
  await popup.close();
});

// ---- States 5 and 5b: the Privacy section of My profile ----

for (const surface of [
  { name: "staff", path: "/profile", role: "MEMBER", state: "profile-staff", kind: "task reminders" },
  { name: "portal", path: "/portal/profile", role: "CLIENT", state: "profile-portal", kind: "approval reminders" },
]) {
  test(`${surface.name} My profile shows the accepted notice and the WhatsApp consent switch`, async ({
    page,
  }) => {
    const user = await member(page, { role: surface.role, name: "Priya Nair" });
    await openProfile(page, surface.path);

    await expect(panel(page).getByRole("heading", { name: "Privacy", level: 2 })).toBeVisible();
    await expect(panel(page).getByText("Privacy notice", { exact: true })).toBeVisible();
    await expect(panel(page)).toContainText("Version 1 accepted on");
    await expect(panel(page)).toContainText(MOMENT);
    const read = panel(page).getByRole("link", { name: /Read the privacy notice/ });
    await expect(read).toHaveAttribute("href", "/privacy");
    await expect(read).toHaveAttribute("target", "_blank");
    await expect(panel(page)).toContainText("pending legal review");

    await expect(toggle(page)).toHaveAttribute("aria-checked", "true");
    await expect(toggle(page)).toHaveText("On");
    await expect(panel(page)).toContainText(`You agreed to receive ${surface.kind} on WhatsApp, saved`);
    await shot(page, "S92", surface.state);
    expect(await whatsappChoices(user.userId)).toEqual([]);
  });
}

test("the profile of someone with no WhatsApp consent shows the switch off, and needs a number to turn on", async ({
  page,
}) => {
  const user = await member(page, { phone: false });
  await openProfile(page);
  await expect(toggle(page)).toHaveAttribute("aria-checked", "false");
  await expect(toggle(page)).toHaveText("Off");

  await toggle(page).click();
  await expect(panel(page).getByRole("alert")).toContainText(
    "Add your phone number to turn on WhatsApp. Nothing was saved.",
  );
  await expect(toggle(page)).toHaveAttribute("aria-checked", "false");
  expect(await whatsappChoices(user.userId)).toEqual([]);
});

// ---- Criterion 2: withdrawing WhatsApp consent stops messaging ----

test("withdrawing WhatsApp consent asks first, then stops messaging and cancels queued messages", async ({
  page,
}) => {
  const user = await member(page, { name: "Priya Nair" });
  const other = await createUser();
  const mine = await queue(user, ["PENDING", "PENDING", "FAILED", "SENT"]);
  const theirs = await queue(other, ["PENDING"]);
  await openProfile(page);
  await expect(toggle(page)).toHaveAttribute("aria-checked", "true");

  // State 6: the confirm dialog, with Cancel as the safe default.
  await toggle(page).click();
  await expect(withdrawDialog(page)).toBeVisible();
  await expect(withdrawDialog(page)).toContainText("Reminders stop immediately.");
  await expect(withdrawDialog(page)).toContainText(
    "Messages already queued for you (3 right now) are cancelled and will not be sent.",
  );
  await expect(withdrawDialog(page)).toContainText("Your withdrawal time is kept on record.");
  await expect(withdrawDialog(page).getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.screenshot({
    path: `e2e/__screenshots__/S92-${test.info().project.name}-withdraw-dialog.png`,
  });

  // Escape cancels: nothing changed, and focus is back on the switch.
  await page.keyboard.press("Escape");
  await expect(withdrawDialog(page)).toBeHidden();
  await expect(toggle(page)).toBeFocused();
  await expect(toggle(page)).toHaveAttribute("aria-checked", "true");
  expect(await whatsappChoices(user.userId)).toEqual([]);
  expect(await statuses(mine)).toEqual(expect.arrayContaining(["PENDING"]));

  await toggle(page).click();
  await withdrawDialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(toggle(page)).toBeFocused();
  expect(await whatsappChoices(user.userId)).toEqual([]);

  // Withdraw. State 6b "in progress" is checked in its own test below.
  await toggle(page).click();
  await withdrawDialog(page).getByRole("button", { name: "Withdraw consent" }).click();
  await expect(toggle(page)).toHaveAttribute("aria-checked", "false");
  const done = panel(page).getByRole("status").filter({ hasText: "WhatsApp consent withdrawn." });
  await expect(done).toContainText("Reminders have stopped. 3 queued messages were cancelled.");
  await expect(done.locator("svg.xp-ic")).toBeVisible();
  await expect(toggle(page)).toHaveText("Off");
  await expect(panel(page)).toContainText("You withdrew consent on");
  await expect(panel(page)).toContainText("No WhatsApp messages are sent to you.");
  await expect(toggle(page)).toBeFocused();
  await shot(page, "S92", "withdrawn");

  // Saved: the user, the record and the queue agree.
  const [row] = await query<{ opt_out: Date | null; opt_in: Date | null }>(
    "SELECT whatsapp_opt_out_at AS opt_out, whatsapp_opt_in_at AS opt_in FROM users WHERE id = $1",
    [user.userId],
  );
  expect(row.opt_out).not.toBeNull();
  expect(row.opt_out!.getTime()).toBeGreaterThan(row.opt_in!.getTime());
  expect(await whatsappChoices(user.userId)).toEqual([{ action: "WITHDRAWN", version: 1 }]);
  expect(await statuses(mine)).toEqual(expect.arrayContaining(["SKIPPED", "SENT"]));
  expect((await statuses(mine)).filter((status) => status === "SKIPPED")).toHaveLength(3);
  expect(await statuses(theirs)).toEqual(["PENDING"]);

  // The phone form on the same page shows the same choice, after a refresh.
  await expect(
    page.locator("main form#phone-whatsapp").getByLabel("Send me WhatsApp messages on this number"),
  ).not.toBeChecked();
  await page.reload();
  await expect(toggle(page)).toHaveAttribute("aria-checked", "false");
  await expect(panel(page)).toContainText("You withdrew consent on");

  // Turned on again: a new record, and the history keeps both.
  await toggle(page).click();
  await expect(
    panel(page).getByRole("status").filter({ hasText: "WhatsApp consent saved." }),
  ).toBeVisible();
  await expect(toggle(page)).toHaveAttribute("aria-checked", "true");
  expect((await whatsappChoices(user.userId)).map((choice) => choice.action)).toEqual([
    "WITHDRAWN",
    "GRANTED",
  ]);
});

test("shows the switch working while consent is withdrawn", async ({ page }) => {
  const user = await member(page);
  await openProfile(page);
  await toggle(page).click();
  const release = await holdServerCalls(page);
  await withdrawDialog(page).getByRole("button", { name: "Withdraw consent" }).click();

  // State 6b, in progress.
  await expect(withdrawDialog(page)).toBeHidden();
  await expect(toggle(page)).toHaveAttribute("aria-disabled", "true");
  await expect(toggle(page)).toHaveAttribute("aria-checked", "false");
  await expect(panel(page)).toContainText("Saving your choice...");
  await expect(panel(page).locator("p.sr[role=status]")).toHaveText("Withdrawing consent...");
  await shot(page, "S92", "withdrawing");

  release();
  await expect(
    panel(page).getByRole("status").filter({ hasText: "WhatsApp consent withdrawn." }),
  ).toBeVisible();
  expect(await whatsappChoices(user.userId)).toEqual([{ action: "WITHDRAWN", version: 1 }]);
});

test("a failed withdrawal changes nothing and says so", async ({ page }) => {
  const user = await member(page);
  const [queued] = await queue(user, ["PENDING"]);
  await openProfile(page);
  await toggle(page).click();
  const heal = await breakServerCalls(page);
  await withdrawDialog(page).getByRole("button", { name: "Withdraw consent" }).click();

  await expect(panel(page).getByRole("alert")).toContainText("We could not save your choice.");
  await expect(panel(page).getByRole("alert")).toContainText("Nothing was changed.");
  await expect(toggle(page)).toHaveAttribute("aria-checked", "true");
  expect(await whatsappChoices(user.userId)).toEqual([]);
  expect(await statuses([queued])).toEqual(["PENDING"]);
  await heal();
});

test("unticking WhatsApp in the phone form and saving withdraws consent in the same way", async ({
  page,
}) => {
  const user = await member(page);
  const [queued] = await queue(user, ["PENDING"]);
  await openProfile(page);
  const form = page.locator("main form#phone-whatsapp");

  await form.getByLabel("Send me WhatsApp messages on this number").uncheck();
  await form.getByRole("button", { name: "Save" }).click();
  await expect(form.getByRole("status")).toContainText("Saved.");

  expect(await whatsappChoices(user.userId)).toEqual([{ action: "WITHDRAWN", version: 1 }]);
  expect(await statuses([queued])).toEqual(["SKIPPED"]);
  // The Privacy section follows.
  await expect(toggle(page)).toHaveAttribute("aria-checked", "false");
});
