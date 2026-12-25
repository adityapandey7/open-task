// S11: inviting and managing team members and guests.
import { createHash, randomUUID } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  companyFor,
  createSession,
  createUser,
  insertUser,
  query,
  readLink,
  sessionCount,
  type TestUser,
} from "./auth-db";
import {
  acceptPrivacyNotice,
  breakServerCalls,
  button,
  captureCall,
  expectNoSidewaysScroll,
  hasSessionCookie,
  heading,
  holdServerCalls,
  isNarrow,
  menu,
  openAccount,
} from "./helpers";
import { saveScreenshot } from "./screenshot";

const INTRO = "Your team and guests, and what each can do.";
const DENIED = "You do not have access to this page";
const SOLE =
  "You are the only Admin. Make someone else an Admin before changing your role or deactivating your account.";

const baseURL = () => test.info().project.use.baseURL!;
const dialog = (page: Page) => page.getByRole("dialog");
// Next adds its own empty alert region, so look inside the page content.
const alert = (page: Page) => page.locator("main").getByRole("alert");
const status = (page: Page) => page.locator("main").getByRole("status");
// Scoped: while a page streams in, a hidden copy can sit outside the content.
const intro = (page: Page) => page.locator("main").getByText(INTRO);
const row = (page: Page, text: string) =>
  page.locator("li.person").filter({ hasText: text });
const act = (page: Page, action: string, who: string) =>
  button(page, `${action}: ${who}`);
const emailField = (page: Page) => page.getByLabel("Email address");

const address = (name: string, domain = "brightlane.in") =>
  `${name}-${randomUUID().slice(0, 12)}@${domain}`;

async function shot(page: Page, state?: string) {
  await expectNoSidewaysScroll(page);
  await saveScreenshot(page, "S11", state);
}

async function signIn(page: Page, user: TestUser) {
  await page.context().clearCookies();
  await page
    .context()
    .addCookies([await createSession(user.userId, baseURL())]);
}

interface Member extends TestUser {
  membershipId: string;
  workspaceId: string;
}

async function withIds(user: TestUser): Promise<Member> {
  const [found] = await query<{ id: string; workspace_id: string }>(
    "SELECT id, workspace_id FROM memberships WHERE user_id = $1",
    [user.userId],
  );
  return { ...user, membershipId: found.id, workspaceId: found.workspace_id };
}

const newAdmin = async (name = "Priya Sharma") =>
  withIds(
    await createUser({
      role: "ADMIN",
      name,
      email: address("priya"),
      workspaceName: "Brightlane Studio",
    }),
  );

async function addMember(
  admin: Member,
  name: string,
  role: string,
  { deactivated = false, email = "" } = {},
): Promise<Member> {
  const user = {
    userId: randomUUID(),
    name,
    email: email || address(name.split(" ")[0].toLowerCase()),
  };
  await insertUser(user);
  await query(
    `INSERT INTO memberships
       (id, workspace_id, user_id, role, updated_at, deactivated_at, client_id)
     VALUES ($1, $2, $3, $4, now(), $5, $6)`,
    [
      randomUUID(),
      admin.workspaceId,
      user.userId,
      role,
      deactivated ? new Date(Date.now() - 7 * 86_400_000) : null,
      await companyFor(admin.workspaceId, role),
    ],
  );
  return withIds(user);
}

/** An invitation made directly; returns the link token. */
async function addInvitation(
  admin: Member,
  email: string,
  role = "MEMBER",
  ageDays = 1,
) {
  await query(
    `INSERT INTO invitations (id, workspace_id, email, role, invited_by_id,
       token_hash, created_at, expires)
     VALUES ($1, $2, $3, $4, $5, $6,
       now() - make_interval(days => $7),
       now() - make_interval(days => $7) + interval '7 days')`,
    [
      randomUUID(),
      admin.workspaceId,
      email,
      role,
      admin.membershipId,
      createHash("sha256").update(randomUUID()).digest("hex"),
      ageDays,
    ],
  );
}

const memberOf = (email: string) =>
  query<{ role: string; deactivated_at: Date | null; workspace_id: string }>(
    `SELECT m.role, m.deactivated_at, m.workspace_id FROM memberships m
     JOIN users u ON u.id = m.user_id WHERE u.email = $1`,
    [email],
  );
const invitationsTo = (email: string) =>
  query("SELECT * FROM invitations WHERE email = $1", [email]);

/** Signs in as `user` and opens People, ready to be clicked. */
async function openPeople(page: Page, user: TestUser) {
  await signIn(page, user);
  await page.goto("/people");
  await expect(intro(page)).toBeVisible();
  await page.waitForLoadState("networkidle");
}

async function sendInvitation(page: Page, email: string, role: string) {
  await button(page, "Invite someone").click();
  await emailField(page).fill(email);
  await dialog(page)
    .getByRole("radio", { name: new RegExp(`^${role}`) })
    .check();
  await button(page, "Send invitation").click();
  await expect(status(page)).toHaveText(
    `Invitation sent to ${email}. The link expires in 7 days.`,
  );
}

async function visitor(browser: Browser) {
  const context = await browser.newContext({
    baseURL: baseURL(),
    viewport: test.info().project.use.viewport,
  });
  return context.newPage();
}

async function openInvite(page: Page, link: string) {
  await page.goto(link);
  await page.waitForLoadState("networkidle");
}

// Acceptance criterion 1.
test("an invited person joins with the invited role", async ({
  page,
  browser,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const admin = await newAdmin();
  await openPeople(page, admin);
  await expect(page).toHaveTitle("People - Open Task");

  for (const [role, label, areas] of [
    ["MEMBER", "Member", ["My Work", "Tasks", "Recurring", "Projects", "Clients"]],
    [
      "MANAGER",
      "Manager",
      ["My Work", "Dashboard", "Tasks", "Recurring", "Projects", "Clients", "Import"],
    ],
    ["GUEST", "Guest", ["My Work", "Tasks", "Recurring"]],
  ] as const) {
    const email = address("rohan");
    await sendInvitation(page, email, label);
    await expect(row(page, email)).toContainText("Invited today. Expires");
    await expect(row(page, email)).toContainText(label);
    if (role === "MEMBER") await shot(page, "invite-sent");
    expect(await memberOf(email)).toEqual([]);

    const invitee = await visitor(browser);
    const link = await readLink(email);
    // Opening it, twice, uses nothing.
    await openInvite(invitee, link);
    await openInvite(invitee, link);
    await expect(heading(invitee, "Join Brightlane Studio")).toBeVisible();
    await expect(invitee.locator(".card p").first()).toHaveText(
      `Priya Sharma invited ${email} to join as a ${label}.`,
    );
    expect(await memberOf(email)).toEqual([]);
    if (role === "MEMBER") await shot(invitee, "accept");

    await invitee.getByLabel("Your name").fill("Rohan Das");
    await button(invitee, "Join workspace").click();

    await acceptPrivacyNotice(invitee);
    await expect(invitee).toHaveURL("/home?welcome=1");
    // My Work streams its sections, so a "Loading your sections" status can
    // sit beside the welcome notice for a moment: look for the notice itself.
    await expect(
      status(invitee).filter({ hasText: "Welcome to Brightlane Studio." }),
    ).toHaveText(`Welcome to Brightlane Studio. You joined as a ${label}.`);
    expect(await memberOf(email)).toEqual([
      { role, deactivated_at: null, workspace_id: admin.workspaceId },
    ]);
    if (role === "MEMBER") await shot(invitee, "accept-success");
    if (isNarrow(invitee)) await openAccount(invitee);
    await expect(
      invitee.getByRole("navigation", { name: "Main" }).getByRole("link"),
    ).toHaveText([...areas]);

    await invitee.goto(link);
    await expect(heading(invitee, "This link was already used")).toBeVisible();
    if (role === "MEMBER") await shot(invitee, "used");
    await invitee.context().close();

    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(row(page, email)).toContainText("Rohan Das");
  }
  expect(errors).toEqual([]);
});

// S144: someone else entered the address, so the email says where the notice is.
test("an invited person can read the privacy notice from the email, before joining", async ({
  page,
  browser,
}) => {
  const admin = await newAdmin();
  await openPeople(page, admin);
  const email = address("rohan");
  await sendInvitation(page, email, "Member");
  await readLink(email); // Waits for the email.
  const [{ body }] = await query<{ body: string }>(
    `SELECT body FROM outbound_emails WHERE "to" = $1`,
    [email],
  );
  const link = body.match(/How your data is used: (\S+)$/)![1];
  expect(link).not.toContain("token");

  const invitee = await visitor(browser);
  await invitee.goto(link);
  await expect(heading(invitee, "Privacy notice")).toBeVisible();
  await expect(invitee).toHaveURL(/\/privacy$/);
  await expect(invitee.getByRole("button")).toHaveCount(0);
  await expect(invitee.locator("main")).toContainText("If you use the client portal");
  expect(await memberOf(email)).toEqual([]);
  await invitee.context().close();
});

// Acceptance criterion 2.
test("a non-Admin cannot invite or change roles", async ({ page, browser }) => {
  const admin = await newAdmin();
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  await openPeople(page, admin);
  const manager = await addMember(admin, "Arjun Mehta", "MANAGER");
  const other = await visitor(browser);
  await signIn(other, manager);

  // The very requests the Admin's screen makes, sent by a Manager.
  await button(page, "Invite someone").click();
  const email = address("rohan");
  await emailField(page).fill(email);
  const replayInvite = await captureCall(page, "Send invitation");
  await page.reload();
  await page.waitForLoadState("networkidle");
  await act(page, "Change role", "Neha Iyer").click();
  await dialog(page)
    .getByRole("radio", { name: /^Admin/ })
    .check();
  const replayRole = await captureCall(page, "Save role");

  for (const screen of [admin.membershipId, manager.membershipId]) {
    await replayInvite(other.request, [screen, email, "MEMBER"]);
    await replayRole(other.request, [screen, manager.membershipId, "ADMIN"]);
  }
  expect(await invitationsTo(email)).toEqual([]);
  expect((await memberOf(manager.email))[0].role).toBe("MANAGER");
  expect((await memberOf(neha.email))[0].role).toBe("MEMBER");

  await other.goto("/people");
  await expect(heading(other, DENIED)).toBeVisible();
  expect(await other.content()).not.toContain(neha.email);
  await shot(other, "denied");
  await other.context().close();
});

test("an Admin demoted while the page is open changes nothing", async ({
  page,
}) => {
  const admin = await newAdmin();
  await addMember(admin, "Arjun Mehta", "ADMIN");
  await openPeople(page, admin);
  await button(page, "Invite someone").click();
  const email = address("rohan");
  await emailField(page).fill(email);
  await query("UPDATE memberships SET role = 'MEMBER' WHERE id = $1", [
    admin.membershipId,
  ]);

  await button(page, "Send invitation").click();

  await expect(page).toHaveURL("/people?notice=forbidden");
  await expect(alert(page)).toHaveText(
    "Nothing changed. You no longer have permission to manage people.",
  );
  await expect(heading(page, DENIED)).toBeVisible();
  expect(await invitationsTo(email)).toEqual([]);
  await shot(page, "denied-action");
  if (isNarrow(page)) await openAccount(page);
  await expect(
    page.getByRole("navigation", { name: "Main" }).getByRole("link"),
  ).toHaveText(["My Work", "Tasks", "Recurring", "Projects", "Clients"]);
});

// Acceptance criterion 3.
test("a deactivated person is refused next time, and their record stays", async ({
  page,
  browser,
}) => {
  const admin = await newAdmin();
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const theirs = await visitor(browser);
  await signIn(theirs, neha);
  await theirs.goto("/home");
  await expect(heading(theirs, "My Work")).toBeVisible();
  await theirs.waitForLoadState("networkidle");
  await openPeople(page, admin);

  await act(page, "Deactivate", "Neha Iyer").click();
  await expect(button(page, "Cancel")).toBeFocused();
  await expect(dialog(page)).toContainText(
    "They are signed out and can no longer open this workspace or sign in. Their history stays. You can reactivate them later.",
  );
  await shot(page, "deactivate");
  await dialog(page)
    .getByRole("button", { name: "Deactivate", exact: true })
    .click();

  await expect(status(page)).toHaveText(
    "Neha Iyer is deactivated. They have been signed out.",
  );
  await expect(row(page, neha.email)).toContainText("Deactivated today");
  await expect(act(page, "Reactivate", "Neha Iyer")).toBeVisible();
  await shot(page, "deactivated");
  expect(await sessionCount(neha.userId)).toBe(0);
  expect(await memberOf(neha.email)).toMatchObject([{ role: "MEMBER" }]);

  if (isNarrow(theirs)) await openAccount(theirs);
  await theirs
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Tasks" })
    .click();
  await expect(theirs).toHaveURL("/sign-in?notice=required");
  await expect(heading(theirs, "Sign in")).toBeVisible();
  await shot(theirs, "deactivated-user");
  await theirs.context().close();

  await act(page, "Reactivate", "Neha Iyer").click();
  await expect(button(page, "Cancel")).toBeFocused();
  await expect(dialog(page)).toContainText(
    "They will be able to sign in again as a Member.",
  );
  await shot(page, "reactivate");
  await button(page, "Reactivate").click();
  await expect(status(page)).toHaveText("Neha Iyer can sign in again.");
  await expect(act(page, "Change role", "Neha Iyer")).toBeVisible();
  await shot(page, "reactivated");
});

// Acceptance criterion 4.
test("the only Admin cannot be demoted or deactivated", async ({ page }) => {
  const admin = await newAdmin();
  await addMember(admin, "Neha Iyer", "MEMBER");
  await openPeople(page, admin);

  for (const action of ["Change role", "Deactivate"]) {
    const control = act(page, action, "Priya Sharma");
    await expect(control).toHaveAttribute("aria-disabled", "true");
    await expect(control).toHaveAccessibleDescription(SOLE);
    await control.focus();
    await expect(control).toBeFocused();
    await control.click({ force: true });
    await expect(dialog(page)).toHaveCount(0);
  }
  await shot(page, "sole-admin");

  // The server holds the rule whatever the screen shows.
  await act(page, "Change role", "Neha Iyer").click();
  await dialog(page)
    .getByRole("radio", { name: /^Guest/ })
    .check();
  const replay = await captureCall(page, "Save role");
  await replay(page.request, [admin.membershipId, admin.membershipId, "GUEST"]);
  expect(await memberOf(admin.email)).toMatchObject([
    { role: "ADMIN", deactivated_at: null },
  ]);
});

for (const action of ["Change role", "Deactivate"] as const) {
  test(`${action}: refused if you have become the only Admin`, async ({
    page,
  }) => {
    const admin = await newAdmin();
    const arjun = await addMember(admin, "Arjun Mehta", "ADMIN");
    await openPeople(page, admin);
    await act(page, action, "Priya Sharma").click();
    if (action === "Change role") {
      await dialog(page)
        .getByRole("radio", { name: /^Member/ })
        .check();
      await expect(dialog(page).getByRole("status")).toHaveText(
        "This is your own account. You will lose access to People and Settings. Only another Admin can give it back.",
      );
      await shot(page, "role-self");
    } else {
      await expect(
        heading2(page, "Deactivate your own account?"),
      ).toBeVisible();
      await shot(page, "deactivate-self");
    }
    await query("UPDATE memberships SET role = 'MEMBER' WHERE id = $1", [
      arjun.membershipId,
    ]);

    await button(
      page,
      action === "Change role" ? "Save role" : "Deactivate my account",
    ).click();

    await expect(dialog(page).getByRole("alert")).toHaveText(
      "Nothing changed. The workspace needs at least one Admin, and you are now the only one.",
    );
    // The list behind has reloaded.
    await expect(row(page, admin.email)).toContainText(SOLE);
    await shot(
      page,
      action === "Change role" ? "role-blocked" : "deactivate-blocked",
    );
    expect(await memberOf(admin.email)).toMatchObject([
      { role: "ADMIN", deactivated_at: null },
    ]);
  });

  test(`${action}: an Admin may do it to themselves with another there`, async ({
    page,
  }) => {
    const admin = await newAdmin();
    await addMember(admin, "Arjun Mehta", "ADMIN");
    await openPeople(page, admin);
    await shot(page, "two-admins");
    await act(page, action, "Priya Sharma").click();

    if (action === "Change role") {
      await dialog(page)
        .getByRole("radio", { name: /^Member/ })
        .check();
      await button(page, "Save role").click();
      await expect(page).toHaveURL("/home");
      if (isNarrow(page)) await openAccount(page);
      await expect(
        page.getByRole("navigation", { name: "Main" }).getByRole("link"),
      ).toHaveText(["My Work", "Tasks", "Recurring", "Projects", "Clients"]);
    } else {
      await button(page, "Deactivate my account").click();
      await expect(page).toHaveURL("/sign-in?notice=signed-out");
      expect(await sessionCount(admin.userId)).toBe(0);
      await page.goBack();
      await expect(page).toHaveURL("/sign-in?notice=required");
    }
  });
}

const heading2 = (page: Page, name: string) =>
  page.getByRole("heading", { level: 2, name });

test("changing someone's role, with progress and failure", async ({ page }) => {
  const admin = await newAdmin();
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  await openPeople(page, admin);

  await act(page, "Change role", "Neha Iyer").click();
  await expect(heading2(page, "Change role for Neha Iyer")).toBeVisible();
  await expect(dialog(page)).toContainText(
    "Current role: Member. The change applies from the next click.",
  );
  await dialog(page)
    .getByRole("radio", { name: /^Manager/ })
    .check();
  await shot(page, "role");

  const restore = await breakServerCalls(page);
  await button(page, "Save role").click();
  await expect(dialog(page).getByRole("alert")).toHaveText(
    "We could not change the role. Nothing changed. Please try again.",
  );
  await shot(page, "role-failed");
  await restore();

  const release = await holdServerCalls(page);
  await button(page, "Save role").click();
  await expect(button(page, "Saving...")).toBeDisabled();
  await expect(button(page, "Cancel")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeVisible();
  await shot(page, "role-saving");
  release();

  await expect(status(page)).toHaveText("Neha Iyer is now a Manager.");
  await expect(dialog(page)).toHaveCount(0);
  await expect(row(page, neha.email).locator(".badge")).toHaveText("Manager");
  await shot(page, "role-changed");
});

test("deactivating shows progress, and says if it failed", async ({ page }) => {
  const admin = await newAdmin();
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  await openPeople(page, admin);
  await act(page, "Deactivate", "Neha Iyer").click();
  const confirm = dialog(page).getByRole("button", {
    name: "Deactivate",
    exact: true,
  });

  const restore = await breakServerCalls(page);
  await confirm.click();
  await expect(dialog(page).getByRole("alert")).toHaveText(
    "We could not deactivate Neha. They still have access. Please try again.",
  );
  await shot(page, "deactivate-failed");
  await restore();

  const release = await holdServerCalls(page);
  await confirm.click();
  await expect(button(page, "Deactivating...")).toBeDisabled();
  await shot(page, "deactivating");
  release();
  await expect(status(page)).toContainText("Neha Iyer is deactivated.");
  expect((await memberOf(neha.email))[0].deactivated_at).not.toBeNull();
});

// ---- S104: something changed meanwhile, or a step failed ----

const content = (page: Page) => page.locator("#content");
const closeButton = (page: Page) =>
  dialog(page).getByRole("button", { name: "Close", exact: true });
const shot104 = async (page: Page, state: string) => {
  await expectNoSidewaysScroll(page);
  await saveScreenshot(page, "S104", state);
};

test("a failed step gives the focus back to the button, and Enter tries again", async ({ page }) => {
  const admin = await newAdmin();
  await addMember(admin, "Neha Iyer", "MEMBER");
  await openPeople(page, admin);

  await act(page, "Change role", "Neha Iyer").press("Enter");
  await dialog(page).getByRole("radio", { name: /^Member/ }).press("ArrowUp");
  await expect(dialog(page).getByRole("radio", { name: /^Manager/ })).toBeChecked();
  let restore = await breakServerCalls(page);
  await button(page, "Save role").press("Enter");
  await expect(dialog(page).getByRole("alert")).toContainText("We could not change the role.");
  await expect(button(page, "Save role")).toBeFocused();
  await expect(button(page, "Save role")).toHaveCSS("outline-width", "3px");
  await expect(dialog(page).getByRole("radio", { name: /^Manager/ })).toBeChecked();
  await shot104(page, "role-failed");
  await restore();
  await page.keyboard.press("Enter");
  await expect(status(page)).toHaveText("Neha Iyer is now a Manager.");
  // The button that opened it is still there.
  await expect(act(page, "Change role", "Neha Iyer")).toBeFocused();

  await act(page, "Deactivate", "Neha Iyer").press("Enter");
  const confirm = dialog(page).getByRole("button", { name: "Deactivate", exact: true });
  restore = await breakServerCalls(page);
  await confirm.press("Enter");
  await expect(dialog(page).getByRole("alert")).toContainText("We could not deactivate Neha.");
  await expect(confirm).toBeFocused();
  await expect(confirm).toHaveCSS("outline-width", "3px");
  await shot104(page, "failed");
  await restore();
  await page.keyboard.press("Enter");
  await expect(status(page)).toContainText("Neha Iyer is deactivated.");
  // Neha has left the list with the button, so the page area has the focus.
  await expect(content(page)).toBeFocused();
  // From there Tab goes on to the first control of the page.
  await page.keyboard.press("Tab");
  // On a narrow screen Quick add is folded behind its button (S151).
  await expect(
    isNarrow(page)
      ? page.getByRole("button", { name: "Quick add", exact: true })
      : page.getByLabel("Type what needs doing"),
  ).toBeFocused();
});

test("changing the role of someone deactivated meanwhile says so", async ({ page }) => {
  const admin = await newAdmin();
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  await openPeople(page, admin);
  await act(page, "Change role", "Neha Iyer").click();
  await dialog(page).getByRole("radio", { name: /^Manager/ }).check();
  await query("UPDATE memberships SET deactivated_at = now() WHERE id = $1", [neha.membershipId]);
  await button(page, "Save role").click();

  await expect(dialog(page).getByRole("alert")).toHaveText(
    "Nothing changed. Neha Iyer was deactivated while this was open. Reactivate them first, then change their role.",
  );
  await expect(heading2(page, "Change role for Neha Iyer")).toBeVisible();
  await expect(dialog(page).getByRole("button")).toHaveText(["Close"]);
  await expect(closeButton(page)).toBeFocused();
  await shot104(page, "role-deactivated");
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toHaveCount(0);
  await expect(act(page, "Reactivate", "Neha Iyer")).toBeVisible();
  await expect(content(page)).toBeFocused();
  await shot104(page, "closed");
  expect((await memberOf(neha.email))[0].role).toBe("MEMBER");
});

test("someone erased meanwhile is no longer here, for a role and for Reactivate", async ({ page }) => {
  const admin = await newAdmin();
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  const vikram = await addMember(admin, "Vikram Nair", "ADMIN", { deactivated: true });
  await openPeople(page, admin);
  const erase = async (member: Member) => {
    await query("UPDATE memberships SET deactivated_at = coalesce(deactivated_at, now()) WHERE id = $1", [
      member.membershipId,
    ]);
    await query("UPDATE users SET erased_at = now() WHERE id = $1", [member.userId]);
  };

  await act(page, "Change role", "Neha Iyer").click();
  await dialog(page).getByRole("radio", { name: /^Manager/ }).check();
  await erase(neha);
  await button(page, "Save role").click();
  await expect(dialog(page).getByRole("alert")).toHaveText(
    "Nothing changed. Neha Iyer is no longer in this workspace.",
  );
  await expect(closeButton(page)).toBeFocused();
  await shot104(page, "gone");
  await closeButton(page).click();
  await expect(dialog(page)).toHaveCount(0);

  await act(page, "Reactivate", "Vikram Nair").click();
  await erase(vikram);
  await dialog(page).getByRole("button", { name: "Reactivate", exact: true }).click();
  await expect(heading2(page, "Reactivate Vikram Nair?")).toBeVisible();
  await expect(dialog(page).getByRole("alert")).toHaveText(
    "Nothing changed. Vikram Nair is no longer in this workspace.",
  );
  await shot104(page, "gone-reactivate");
  await closeButton(page).click();
  expect((await memberOf(vikram.email))[0].deactivated_at).not.toBeNull();

  // From then on the list says so and offers nothing for them.
  await page.reload();
  await expect(intro(page)).toBeVisible();
  for (const name of ["Neha Iyer", "Vikram Nair"]) {
    await expect(row(page, name)).toBeVisible();
    await expect(row(page, name)).toContainText("Personal data erased");
    await expect(row(page, name).getByRole("button")).toHaveCount(0);
  }
  await shot104(page, "erased");
});

test("resending an invitation cancelled meanwhile says no email was sent", async ({ page }) => {
  const admin = await newAdmin();
  const email = address("rohan");
  await addInvitation(admin, email);
  await openPeople(page, admin);
  await query("DELETE FROM invitations WHERE email = $1", [email]);
  await act(page, "Resend", email).press("Enter");
  await expect(alert(page)).toHaveText(
    `The invitation to ${email} was cancelled. No email was sent. Use Invite someone to send a new one.`,
  );
  await expect(row(page, email)).toHaveCount(0);
  await expect(content(page)).toBeFocused();
  await shot104(page, "resend-gone");
  expect(await query(`SELECT 1 FROM outbound_emails WHERE "to" = $1`, [email])).toEqual([]);
});

test("the list, its empty state and the dialog's errors", async ({ page }) => {
  const admin = await newAdmin();
  await openPeople(page, admin);
  await expect(heading2(page, "It is just you so far")).toBeVisible();
  await shot(page, "empty");

  await page.keyboard.press("Tab");
  await button(page, "Invite someone").focus();
  await shot(page, "focus");

  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  await addMember(admin, "Arjun Mehta", "MANAGER");
  await addMember(admin, "Farah Khan", "GUEST", {
    email: address("farah.khan", "freelance.example"),
  });
  const vikram = await addMember(admin, "Vikram Nair", "MEMBER", {
    deactivated: true,
  });
  const client = await addMember(admin, "Sanjay Rao", "CLIENT");
  const pending = address("rohan");
  await addInvitation(admin, pending);
  await addInvitation(
    admin,
    address("meera.d", "designco.example"),
    "GUEST",
    8,
  );
  await page.reload();
  await page.waitForLoadState("networkidle");

  await expect(page.getByRole("heading", { level: 2 })).toHaveText([
    "Invitations 2",
    "Active 4",
    "Deactivated 1",
  ]);
  await expect(row(page, pending)).toContainText(/Invited .+\. Expires /);
  await expect(row(page, "meera.d")).toContainText(/Expired /);
  expect(await page.content()).not.toContain(client.email);
  await shot(page);

  await button(page, "Invite someone").click();
  await expect(emailField(page)).toBeFocused();
  await expect(
    dialog(page).getByRole("radio", { name: /^Member/ }),
  ).toBeChecked();
  await expect(dialog(page).getByRole("radio")).toHaveCount(3);
  await shot(page, "invite");

  for (const [typed, message, state] of [
    ["", "Enter an email address.", "invite-missing"],
    [
      "rohan@brightlane",
      "Enter a full email address, like name@company.com.",
      "invite-invalid",
    ],
    [neha.email, "Neha Iyer is already in this workspace.", "invite-member"],
    [
      pending,
      "This address already has an invitation. Use Resend on the People page.",
      "invite-pending",
    ],
    [
      vikram.email,
      "Vikram Nair is deactivated. Use Reactivate on the People page.",
      "invite-deactivated",
    ],
  ]) {
    await emailField(page).fill(typed);
    await button(page, "Send invitation").click();
    await expect(dialog(page).getByRole("alert")).toHaveText(message);
    await expect(emailField(page)).toHaveAttribute("aria-invalid", "true");
    await expect(emailField(page)).toBeFocused();
    await shot(page, state);
  }

  const email = address("new");
  await emailField(page).fill(email);
  const restore = await breakServerCalls(page);
  await button(page, "Send invitation").click();
  await expect(dialog(page).getByRole("alert")).toHaveText(
    "We could not create the invitation. Please try again.",
  );
  await expect(emailField(page)).toHaveValue(email);
  await shot(page, "invite-failed");
  await restore();

  const release = await holdServerCalls(page);
  await button(page, "Send invitation").click();
  await expect(button(page, "Sending invitation...")).toBeDisabled();
  await expect(emailField(page)).not.toBeEditable();
  await shot(page, "invite-sending");
  release();
  await expect(status(page)).toContainText(`Invitation sent to ${email}.`);
  await expect(button(page, "Invite someone")).toBeFocused();

  if (isNarrow(page)) {
    await button(page, "Open menu").click();
    await expect(menu(page)).toBeVisible();
    await shot(page, "menu");
  }
});

test("resend and cancel, and the links they end", async ({ page, browser }) => {
  const admin = await newAdmin();
  const email = address("rohan");
  await openPeople(page, admin);
  await sendInvitation(page, email, "Member");
  const first = await readLink(email);

  const release = await holdServerCalls(page);
  await act(page, "Resend", email).click();
  await expect(act(page, "Sending...", email)).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await shot(page, "resending");
  release();
  await expect(status(page)).toHaveText(
    `New invitation sent to ${email}. Earlier links no longer work.`,
  );
  await shot(page, "resent");
  await page.unrouteAll({ behavior: "ignoreErrors" });
  const second = await readLink(email, 2);
  expect(second).not.toBe(first);

  const invitee = await visitor(browser);
  await invitee.goto(first);
  await expect(
    heading(invitee, "This invitation is no longer valid"),
  ).toBeVisible();
  await shot(invitee, "expired");

  const restore = await breakServerCalls(page);
  await act(page, "Resend", email).click();
  await expect(alert(page)).toHaveText(
    "We could not resend the invitation. Please try again.",
  );
  await restore();

  await act(page, "Cancel invite", email).click();
  await expect(button(page, "Keep it")).toBeFocused();
  await expect(dialog(page)).toContainText(
    `The link sent to ${email} will stop working.`,
  );
  await shot(page, "cancel");
  await button(page, "Cancel invitation").click();
  await expect(status(page)).toHaveText("Invitation cancelled.");
  await expect(row(page, email)).toHaveCount(0);
  await shot(page, "cancelled");

  await invitee.goto(second);
  await expect(
    heading(invitee, "This invitation is no longer valid"),
  ).toBeVisible();
  await invitee.context().close();
});

test("an email that cannot be sent is said, and kept on the row", async ({
  page,
}) => {
  const admin = await newAdmin();
  const email = address("unsendable");
  const name = `refuse_${randomUUID().replaceAll("-", "")}`;
  await query(
    `CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql
     AS $$ BEGIN RAISE EXCEPTION 'refused for a test'; END $$`,
  );
  await query(
    `CREATE TRIGGER ${name} BEFORE INSERT ON outbound_emails
     FOR EACH ROW WHEN (NEW."to" = '${email}') EXECUTE FUNCTION ${name}()`,
  );
  try {
    await openPeople(page, admin);
    await button(page, "Invite someone").click();
    await emailField(page).fill(email);
    await button(page, "Send invitation").click();

    await expect(alert(page)).toHaveText(
      "The invitation was saved, but the email was not sent. Use Resend to try again.",
    );
    await expect(row(page, email)).toContainText("Email not sent");
    await shot(page, "send-failed");
  } finally {
    await query(`DROP FUNCTION ${name}() CASCADE`);
  }
});

test("the list says when it cannot load, and can be retried", async ({
  page,
}) => {
  const admin = await newAdmin();
  const neha = await addMember(admin, "Neha Iyer", "MEMBER");
  await signIn(page, admin);
  // A role the app cannot read, on someone else: only the list fails.
  await query(`ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'UNREADABLE'`);
  const setRole = (role: string) =>
    query("UPDATE memberships SET role = $2 WHERE id = $1", [
      neha.membershipId,
      role,
    ]);
  await setRole("UNREADABLE");

  await page.goto("/people");

  await expect(alert(page)).toHaveText(
    "We could not load your people. Please try again.",
  );
  await expect(heading(page, "People")).toBeVisible();
  await shot(page, "load-failed");
  await setRole("MEMBER");
  await button(page, "Try again").click();
  await expect(intro(page)).toBeVisible();
});

test("the list shows its own loading state", async ({ page }) => {
  await signIn(page, await newAdmin());
  await page.goto("/home");
  await expect(heading(page, "My Work")).toBeVisible();
  await page.waitForLoadState("networkidle");
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/people*", async (route) => {
    const headers = route.request().headers();
    const prefetch =
      "next-router-prefetch" in headers ||
      "next-router-segment-prefetch" in headers;
    if (!prefetch) await released;
    await route.continue();
  });
  if (isNarrow(page)) {
    // Opening the menu makes the links visible, which starts their prefetch,
    // some time later. The loading screen only shows once the prefetch of
    // /people has finished, so wait for that response itself: an idle network
    // can be seen before the prefetch has started (this test failed that way
    // again in the E08 pre-work verify run).
    const prefetched = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/people" &&
        (response.request().headers()["next-router-prefetch"] !== undefined ||
          response.request().headers()["next-router-segment-prefetch"] !== undefined),
    );
    await openAccount(page);
    await prefetched;
  }
  await page.waitForLoadState("networkidle");
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "People" })
    .click();

  await expect(status(page)).toHaveText("Loading people...");
  await shot(page, "loading");
  release();
  await expect(intro(page)).toBeVisible();
});

test("joining: name needed, progress, failure and retry", async ({ page }) => {
  const admin = await newAdmin();
  const email = address("rohan");
  await openPeople(page, admin);
  await sendInvitation(page, email, "Member");
  const link = await readLink(email);
  await page.context().clearCookies();
  await openInvite(page, link);

  await button(page, "Join workspace").click();
  await expect(alert(page)).toHaveText("Enter your name.");
  await expect(page.getByLabel("Your name")).toBeFocused();
  await shot(page, "accept-invalid");

  await page.getByLabel("Your name").fill("Rohan Das");
  const restore = await breakServerCalls(page);
  await button(page, "Join workspace").click();
  await expect(alert(page)).toHaveText(
    "We could not add you to the workspace. Please try again.",
  );
  await expect(page.getByLabel("Your name")).toHaveValue("Rohan Das");
  await shot(page, "accept-failed");
  await restore();

  const release = await holdServerCalls(page);
  await button(page, "Try again").click();
  await expect(button(page, "Joining...")).toBeDisabled();
  await shot(page, "accept-joining");
  expect(await memberOf(email)).toEqual([]);
  release();
  await acceptPrivacyNotice(page);
  await expect(page).toHaveURL("/home?welcome=1");
});

test("someone signed in as another must sign out first", async ({ page }) => {
  const admin = await newAdmin();
  const email = address("rohan");
  await openPeople(page, admin);
  await sendInvitation(page, email, "Guest");
  const link = await readLink(email);

  await openInvite(page, link);

  await expect(
    heading(page, "You are signed in as someone else"),
  ).toBeVisible();
  await expect(page.locator(".card p").filter({ visible: true })).toHaveText(
    `This invitation is for ${email}. You are signed in as ${admin.email}.`,
  );
  await expect(
    page.getByRole("link", { name: "Stay signed in" }),
  ).toBeVisible();
  await shot(page, "signed-in-other");
  expect(await memberOf(email)).toEqual([]);

  await button(page, "Sign out and continue").click();

  await expect(heading(page, "Join Brightlane Studio")).toBeVisible();
  expect(page.url()).toBe(link);
  expect(await hasSessionCookie(page)).toBe(false);
});

test("an address that has since made its own account is refused", async ({
  page,
}) => {
  const admin = await newAdmin();
  const email = address("rohan");
  await openPeople(page, admin);
  await sendInvitation(page, email, "Member");
  const link = await readLink(email);
  await createUser({ email, role: "ADMIN" });
  await page.context().clearCookies();

  await page.goto(link);

  await expect(heading(page, "You already have an account")).toBeVisible();
  await expect(page.locator(".card p").filter({ visible: true })).toHaveText(
    `${email} already belongs to a workspace. Ask to be invited with a different email address.`,
  );
  await shot(page, "has-account");
});
