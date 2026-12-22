// S11: attempts to get past the server with forged, replayed or stale requests.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import {
  companyFor,
  createSession,
  createUser,
  insertUser,
  query,
  readLink,
  type TestUser,
} from "./auth-db";
import { button, captureCall, heading } from "./helpers";

const baseURL = () => test.info().project.use.baseURL!;
const address = () => `adv-${randomUUID().slice(0, 8)}@brightlane.in`;
const row = (page: Page, text: string) =>
  page.locator("li.person").filter({ hasText: text });

async function signIn(page: Page, user: TestUser) {
  await page.context().clearCookies();
  await page
    .context()
    .addCookies([await createSession(user.userId, baseURL())]);
}

async function ids(user: TestUser) {
  const [found] = await query<{ id: string; workspace_id: string }>(
    "SELECT id, workspace_id FROM memberships WHERE user_id = $1",
    [user.userId],
  );
  return { ...user, membershipId: found.id, workspaceId: found.workspace_id };
}

const newAdmin = async () =>
  ids(
    await createUser({
      role: "ADMIN",
      email: address(),
      workspaceName: "Secret Studio",
    }),
  );

async function addMember(workspaceId: string, role: string, name: string) {
  const user = { userId: randomUUID(), name, email: address() };
  await insertUser(user);
  await query(
    `INSERT INTO memberships (id, workspace_id, user_id, role, client_id, updated_at)
     VALUES ($1, $2, $3, $4, $5, now())`,
    [randomUUID(), workspaceId, user.userId, role, await companyFor(workspaceId, role)],
  );
  return ids(user);
}

async function openPeople(page: Page, user: TestUser) {
  await signIn(page, user);
  await page.goto("/people");
  await expect(button(page, "Invite someone")).toBeVisible();
  await page.waitForLoadState("networkidle");
}

const state = async (workspaceId: string) => ({
  members: await query(
    `SELECT id, role, deactivated_at FROM memberships
     WHERE workspace_id = $1 ORDER BY id`,
    [workspaceId],
  ),
  invitations: await query(
    "SELECT * FROM invitations WHERE workspace_id = $1 ORDER BY id",
    [workspaceId],
  ),
});

async function invitation(page: Page, email: string) {
  await button(page, "Invite someone").click();
  await page.getByLabel("Email address").fill(email);
  await button(page, "Send invitation").click();
  await expect(row(page, email)).toBeVisible();
  return readLink(email);
}

test("forged calls change nothing, whoever sends them", async ({
  page,
  playwright,
}) => {
  const admin = await newAdmin();
  const neha = await addMember(admin.workspaceId, "MEMBER", "Neha Iyer");
  const manager = await addMember(admin.workspaceId, "MANAGER", "Arjun Mehta");
  const gone = await addMember(admin.workspaceId, "MEMBER", "Vikram Nair");
  await query("UPDATE memberships SET deactivated_at = now() WHERE id = $1", [
    gone.membershipId,
  ]);
  const outsider = await newAdmin();

  // One real call of each kind, captured and never sent.
  await openPeople(page, admin);
  const pending = address();
  await invitation(page, pending);
  const capture = async (open: string | null, press: string) => {
    await page.reload();
    await page.waitForLoadState("networkidle");
    if (open) await button(page, open).click();
    return captureCall(page, press);
  };
  await page.reload();
  await page.waitForLoadState("networkidle");
  await button(page, "Invite someone").click();
  await page.getByLabel("Email address").fill(address());
  const invite = await captureCall(page, "Send invitation");
  const resend = await capture(null, `Resend: ${pending}`);
  const cancel = await capture(
    `Cancel invite: ${pending}`,
    "Cancel invitation",
  );
  await page.reload();
  await page.waitForLoadState("networkidle");
  await button(page, "Change role: Neha Iyer").click();
  await page.getByRole("radio", { name: /^Guest/ }).check();
  const setRole = await captureCall(page, "Save role");
  await page.reload();
  await page.waitForLoadState("networkidle");
  await button(page, "Deactivate: Neha Iyer").click();
  const deactivate = await captureCall(page, "Deactivate");
  const reactivate = await capture("Reactivate: Vikram Nair", "Reactivate");

  const [{ id: invitationId }] = await query<{ id: string }>(
    "SELECT id FROM invitations WHERE email = $1",
    [pending],
  );
  const before = await state(admin.workspaceId);
  const calls = (screen: string) =>
    [
      [invite, [screen, address(), "MEMBER"]],
      [resend, [screen, invitationId]],
      [cancel, [screen, invitationId]],
      [setRole, [screen, neha.membershipId, "ADMIN"]],
      [deactivate, [screen, admin.membershipId]],
      [reactivate, [screen, gone.membershipId]],
    ] as const;

  const as = async (user: TestUser | null) => {
    const request = await playwright.request.newContext({
      baseURL: baseURL(),
    });
    const cookie = user && (await createSession(user.userId, baseURL()));
    const headers: Record<string, string> = cookie
      ? { cookie: `${cookie.name}=${cookie.value}` }
      : {};
    return { request, headers };
  };

  // A Manager, a deactivated person, nobody, and another workspace's Admin.
  for (const [user, screen] of [
    [manager, manager.membershipId],
    [manager, admin.membershipId],
    [gone, gone.membershipId],
    [null, admin.membershipId],
    [outsider, outsider.membershipId],
    [outsider, admin.membershipId],
  ] as const) {
    const { request, headers } = await as(user);
    for (const [call, args] of calls(screen)) {
      // Inviting as another workspace's Admin is legitimate, for their own.
      if (call === invite && user === outsider) continue;
      await call(request, [...args], headers);
    }
    await request.dispose();
  }
  expect(await state(admin.workspaceId)).toEqual(before);

  // The Admin's own session, with values the screen never offers.
  const { request, headers } = await as(admin);
  for (const role of [
    "ADMIN",
    "CLIENT",
    "OWNER",
    "toString",
    null,
    ["ADMIN"],
  ]) {
    await invite(request, [admin.membershipId, address(), role], headers);
  }
  for (const role of ["CLIENT", "OWNER", "__proto__", null, { set: "ADMIN" }]) {
    await setRole(
      request,
      [admin.membershipId, neha.membershipId, role],
      headers,
    );
  }
  for (const id of [outsider.membershipId, neha.userId, null, { not: "" }]) {
    await setRole(request, [admin.membershipId, id, "GUEST"], headers);
    await deactivate(request, [admin.membershipId, id], headers);
    await cancel(request, [admin.membershipId, id], headers);
    await resend(request, [admin.membershipId, id], headers);
  }
  // A valid change from another site is refused by the Origin check.
  await setRole(request, [admin.membershipId, neha.membershipId, "ADMIN"], {
    ...headers,
    origin: "https://evil.example",
  });
  expect(await state(admin.workspaceId)).toEqual(before);
  expect((await state(outsider.workspaceId)).members).toMatchObject([
    { role: "ADMIN", deactivated_at: null },
  ]);

  // The replay does work when it should, so the refusals above mean something.
  await setRole(
    request,
    [admin.membershipId, neha.membershipId, "GUEST"],
    headers,
  );
  expect(
    await query("SELECT role FROM memberships WHERE id = $1", [
      neha.membershipId,
    ]),
  ).toEqual([{ role: "GUEST" }]);
  await request.dispose();
});

test("reading a link uses nothing, and another user cannot take it", async ({
  page,
  browser,
}) => {
  const admin = await newAdmin();
  await openPeople(page, admin);
  const email = address();
  const link = await invitation(page, email);
  const before = await state(admin.workspaceId);
  const token = new URL(link).searchParams.get("token")!;

  const context = await browser.newContext({ baseURL: baseURL() });
  const visitor = await context.newPage();
  for (const headers of [
    {},
    { rsc: "1" },
    { rsc: "1", "next-router-prefetch": "1" },
  ] as Record<string, string>[]) {
    const response = await context.request.get(`${link}&name=Mallory`, {
      headers,
    });
    // A prefetch gets the static shell, which may be cached: it holds nothing.
    if ("next-router-prefetch" in headers) {
      const body = await response.text();
      for (const secret of [email, "Secret Studio"]) {
        expect(body).not.toContain(secret);
      }
    } else {
      expect(response.headers()["cache-control"]).toContain("no-store");
    }
  }
  await context.request.head(link);
  expect(await state(admin.workspaceId)).toEqual(before);

  // Neither of the other link pages takes it.
  await visitor.goto(`/sign-in/confirm?token=${token}`);
  await expect(visitor.getByRole("button", { name: "Sign in" })).toHaveCount(0);
  await visitor.goto(`/sign-up/confirm?token=${token}`);
  await expect(
    visitor.getByRole("button", { name: "Create workspace" }),
  ).toHaveCount(0);

  // The Join call itself, replayed with someone else's session.
  await visitor.goto(link);
  await visitor.waitForLoadState("networkidle");
  await visitor.getByLabel("Your name").fill("Rohan Das");
  const join = await captureCall(visitor, "Join workspace");
  const other = await createSession(admin.userId, baseURL());
  await join(context.request, [token, "Mallory"], {
    cookie: `${other.name}=${other.value}`,
  });
  expect(await state(admin.workspaceId)).toEqual(before);

  // Two tabs pressing Join: one account, one membership.
  const second = await context.newPage();
  for (const tab of [visitor, second]) {
    await tab.goto(link);
    await tab.waitForLoadState("networkidle");
    await tab.getByLabel("Your name").fill("Rohan Das");
  }
  await Promise.all(
    [visitor, second].map((tab) => button(tab, "Join workspace").click()),
  );
  for (const tab of [visitor, second]) {
    // The one who joined is first shown the privacy notice (E11 S92).
    await expect(
      heading(tab, "Before you start: our privacy notice").or(
        heading(tab, "This link was already used"),
      ),
    ).toBeVisible();
  }
  expect(
    await query(
      `SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE u.email = $1`,
      [email],
    ),
  ).toHaveLength(1);
  await context.close();
});

// The refusal arrives as the answer to an action rather than a navigation.
test("an action by a deactivated Admin leaves nothing for Back", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const admin = await newAdmin();
  await addMember(admin.workspaceId, "ADMIN", "Arjun Mehta");
  const neha = await addMember(admin.workspaceId, "MEMBER", "Neha Iyer");
  await signIn(page, admin);
  await page.goto("/home");
  await page.waitForLoadState("networkidle");
  await page.goto("/people");
  await page.waitForLoadState("networkidle");
  await button(page, "Deactivate: Neha Iyer").click();
  await query("UPDATE memberships SET deactivated_at = now() WHERE id = $1", [
    admin.membershipId,
  ]);

  await button(page, "Deactivate").click();

  await expect(page).toHaveURL("/sign-in?notice=required");
  await expect(heading(page, "Sign in")).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(
    await query("SELECT deactivated_at FROM memberships WHERE id = $1", [
      neha.membershipId,
    ]),
  ).toEqual([{ deactivated_at: null }]);
  for (let step = 0; step < 2; step++) {
    await page.goBack();
    await expect(heading(page, "Sign in")).toBeVisible();
    await expect(page.getByText(neha.email)).toHaveCount(0);
    await expect(page.getByText("Secret Studio")).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test("a screen left over from another account does nothing", async ({
  page,
}) => {
  const first = await newAdmin();
  const second = await newAdmin();
  await openPeople(page, first);
  const email = address();
  await button(page, "Invite someone").click();
  await page.getByLabel("Email address").fill(email);
  // As signing in as someone else in another tab would.
  await signIn(page, second);

  await button(page, "Send invitation").click();

  await expect(page.getByRole("banner")).toContainText(second.name);
  await expect(page.getByText(first.email)).toHaveCount(0);
  expect(
    await query("SELECT 1 FROM invitations WHERE email = $1", [email]),
  ).toEqual([]);
});

test("Back after stepping down shows no list of people", async ({ page }) => {
  const admin = await newAdmin();
  const other = await addMember(admin.workspaceId, "ADMIN", "Arjun Mehta");
  await signIn(page, admin);
  await page.goto("/home");
  await page.waitForLoadState("networkidle");
  await page.goto("/people");
  await page.waitForLoadState("networkidle");
  await button(page, "Change role: Priya Sharma").click();
  await page.getByRole("radio", { name: /^Member/ }).check();
  await button(page, "Save role").click();
  await expect(page).toHaveURL("/home");
  await page.waitForLoadState("networkidle");

  await page.goBack();

  await expect(page).toHaveURL("/people");
  await expect(
    heading(page, "You do not have access to this page"),
  ).toBeVisible();
  await expect(page.getByText(other.email)).toHaveCount(0);
});
