// S30: inviting client users, their sign-in and portal landing, and deactivating
// and reactivating them. Mockup states are named in the test titles.
import { createHash, randomUUID } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  createUser,
  emailCount,
  query,
  readLink,
  sessionCount,
  type TestUser,
} from "./auth-db";
import {
  addClientUser,
  addMember,
  addTasks,
  alert,
  dialog,
  openAs,
  shot,
  signIn,
  status,
  studio,
} from "./client-work-db";
import {
  acceptPrivacyNotice,
  breakServerCalls,
  button,
  captureCall,
  hasSessionCookie,
  heading,
  holdServerCalls,
  isNarrow,
} from "./helpers";

const baseURL = () => test.info().project.use.baseURL!;

const section = (page: Page) => page.locator("main section.clist");
const notice = (page: Page) => section(page).locator(".alert");
const person = (page: Page, text: string) =>
  section(page).locator("li.person").filter({ hasText: text });
const act = (page: Page, action: string, who: string) =>
  button(page, `${action}: ${who}`);
const emailField = (page: Page) => dialog(page).getByLabel("Email address");
const address = (name: string) =>
  `${name}-${randomUUID().slice(0, 12)}@acmeretail.example`;

/** A browser of its own, not signed in. */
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

/** The workspace of the mockups, with Acme's Manager, Member and Guest. */
async function agency() {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  const farah = await addMember(all.admin, "Farah Khan", "GUEST");
  return { ...all, neha, farah };
}
type Agency = Awaited<ReturnType<typeof agency>>;

/** An invitation made directly, `ageDays` old; the link is never read. */
async function addInvitation(
  a: Agency,
  clientId: string,
  email: string,
  { ageDays = 0, emailFailed = false } = {},
) {
  await query(
    `INSERT INTO invitations (id, workspace_id, email, role, client_id,
       invited_by_id, token_hash, created_at, expires, email_failed)
     VALUES ($1, $2, $3, 'CLIENT', $4, $5, $6,
       now() - make_interval(days => $7),
       now() - make_interval(days => $7) + interval '7 days', $8)`,
    [
      randomUUID(),
      a.admin.workspaceId,
      email,
      clientId,
      a.admin.membershipId,
      createHash("sha256").update(randomUUID()).digest("hex"),
      ageDays,
      emailFailed,
    ],
  );
}

const membershipOf = (email: string) =>
  query<{ role: string; client_id: string | null; deactivated_at: Date | null }>(
    `SELECT m.role, m.client_id, m.deactivated_at FROM memberships m
     JOIN users u ON u.id = m.user_id WHERE u.email = $1`,
    [email],
  );
const invitationsOf = (email: string) =>
  query<{ role: string; client_id: string | null }>(
    "SELECT role, client_id FROM invitations WHERE email = $1",
    [email],
  );

async function deactivateInDb(user: TestUser, daysAgo = 0) {
  await query(
    `UPDATE memberships SET deactivated_at = now() - make_interval(days => $2)
     WHERE user_id = $1`,
    [user.userId, daysAgo],
  );
}

const openClient = (page: Page, user: TestUser, clientId: string) =>
  openAs(page, user, `/clients/${clientId}`);

/** The mockups' people at Acme Retail: two active, two invited, one deactivated. */
async function acmePeople(a: Agency) {
  const anita = await addClientUser(a.admin, "Anita Rao", a.acme);
  const karan = await addClientUser(a.admin, "Karan Malhotra", a.acme);
  const dev = await addClientUser(a.admin, "Dev Shah", a.acme);
  await deactivateInDb(dev, 7);
  const sana = address("sana");
  const mohit = address("mohit");
  await addInvitation(a, a.acme, sana, { ageDays: 0 });
  await addInvitation(a, a.acme, mohit, { ageDays: 8 });
  return { anita, karan, dev, sana, mohit };
}

// Acceptance criterion 1.
test("an Admin invites a client user, who joins that company and lands in the portal", async ({
  page,
  browser,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const a = await agency();
  await openClient(page, a.admin, a.acme);

  // States 3 and 8 to 11: empty, the dialog, and mistakes in the address.
  await expect(section(page).getByRole("heading", { level: 2 })).toHaveText(
    "Client users 0",
  );
  await expect(
    section(page).getByText(
      "People at Acme Retail who sign in to see the work you share with them.",
    ),
  ).toBeVisible();
  await expect(page.getByText("No client users yet")).toBeVisible();
  await shot(page, "S30", "empty");

  await button(page, "Invite client user").click();
  await expect(dialog(page).getByRole("heading")).toHaveText(
    "Invite client user",
  );
  await expect(emailField(page)).toBeFocused();
  await expect(
    dialog(page).getByText("They will see only Acme Retail's shared work."),
  ).toBeVisible();
  // The company is fixed, and there is no role to choose.
  await expect(dialog(page).getByRole("radio")).toHaveCount(0);
  await expect(dialog(page).getByRole("combobox")).toHaveCount(0);
  await shot(page, "S30", "invite");

  await button(page, "Send invitation").click();
  await expect(alert(page)).toHaveText("Enter an email address.");
  await shot(page, "S30", "invite-empty");
  await emailField(page).fill("priya.n@acmeretail");
  await button(page, "Send invitation").click();
  await expect(alert(page)).toHaveText(
    "Enter a full email address, like name@company.com.",
  );
  await shot(page, "S30", "invite-invalid");

  const email = address("priya.n");
  await emailField(page).fill(` ${email.toUpperCase()} `);
  await shot(page, "S30", "invite-filled");
  await button(page, "Send invitation").click();

  // State 18.
  await expect(notice(page)).toHaveText(
    `Invitation sent to ${email}. The link expires in 7 days.`,
  );
  await expect(dialog(page)).toHaveCount(0);
  await expect(person(page, email)).toContainText("Invited today. Expires");
  await expect(person(page, email).locator(".badge")).toHaveText("Invited");
  await expect(
    act(page, "Resend", email).and(act(page, "Resend", email)),
  ).toBeVisible();
  await expect(act(page, "Cancel invite", email)).toBeVisible();
  await shot(page, "S30", "sent");
  expect(await invitationsOf(email)).toEqual([
    { role: "CLIENT", client_id: a.acme },
  ]);
  // Nothing exists for them until they join.
  expect(await membershipOf(email)).toEqual([]);

  // States 34 and 43: the invitation, in their own browser.
  const invitee = await visitor(browser);
  const link = await readLink(email);
  await openInvite(invitee, link);
  await openInvite(invitee, link);
  await expect(heading(invitee, "Join Brightlane Studio")).toBeVisible();
  await expect(invitee.locator(".card p")).toHaveText([
    `Priya Sharma invited ${email} to join as a client of Acme Retail.`,
    "You will see only the work Brightlane Studio shares with you.",
    "Not expecting this? Close this page and nothing will happen.",
  ]);
  expect(await membershipOf(email)).toEqual([]);
  await shot(invitee, "S30", "accept");

  // State 35.
  await button(invitee, "Join").click();
  await expect(alert(invitee)).toHaveText("Enter your name.");
  await shot(invitee, "S30", "accept-error");
  await invitee.getByLabel("Your name").fill("Priya Nair");
  await button(invitee, "Join").click();

  await acceptPrivacyNotice(invitee);
  await expect(invitee).toHaveURL("/portal?welcome=1");
  await expect(
    status(invitee).filter({ hasText: "Welcome to" }),
  ).toHaveText("Welcome to Brightlane Studio. You joined as a client of Acme Retail.");
  await expect(heading(invitee, "Home")).toBeVisible();
  await expect(
    invitee.getByText("Where your work with Brightlane Studio stands."),
  ).toBeVisible();
  await expect(invitee.getByText("Nothing shared yet")).toBeVisible();
  expect(await membershipOf(email)).toEqual([
    { role: "CLIENT", client_id: a.acme, deactivated_at: null },
  ]);
  await shot(invitee, "S30", "portal");
  expect(errors).toEqual([]);

  // The invitation is used up, and the list now shows a person.
  await page.reload();
  await expect(person(page, "Priya Nair")).toContainText("Joined today");
  await expect(person(page, "Priya Nair").locator(".badge")).toHaveText(
    "Active",
  );
  await expect(person(page, email)).toContainText("Priya Nair");
  await expect(section(page).getByRole("heading", { level: 2 })).toHaveText(
    "Client users 1",
  );
});

// Acceptance criterion 2.
test("two users of one company each sign in and see the same company, and nobody else's", async ({
  page,
}) => {
  const a = await agency();
  const anita = await addClientUser(a.admin, "Anita Rao", a.acme);
  const karan = await addClientUser(a.admin, "Karan Malhotra", a.acme);
  const gita = await addClientUser(a.admin, "Gita Rao", a.greenleaf);
  expect(
    (await membershipOf(anita.email))[0].client_id ===
      (await membershipOf(karan.email))[0].client_id,
  ).toBe(true);

  const banner = page.getByRole("banner");
  // State 46: a later visit has no welcome banner.
  await openAs(page, anita, "/portal");
  await expect(heading(page, "Home")).toBeVisible();
  await expect(banner).toContainText("Brightlane Studio");
  await expect(banner).toContainText("Client portal");
  await expect(status(page)).toHaveCount(0);
  await expect(page.getByText("Nothing shared yet")).toBeVisible();
  if (!isNarrow(page)) {
    await expect(banner.locator(".who strong")).toHaveText("Acme Retail");
    await expect(banner.locator(".who span")).toHaveText("Anita Rao");
  }
  await shot(page, "S30", "portal-return");

  await openAs(page, karan, "/portal");
  await expect(heading(page, "Home")).toBeVisible();
  await expect(page.getByText("Nothing shared yet")).toBeVisible();
  if (!isNarrow(page)) {
    await expect(banner.locator(".who strong")).toHaveText("Acme Retail");
  }

  await openAs(page, gita, "/portal");
  await expect(heading(page, "Home")).toBeVisible();
  if (!isNarrow(page)) {
    await expect(banner.locator(".who strong")).toHaveText("GreenLeaf Foods");
  }
  await expect(page.getByText("Acme Retail")).toHaveCount(0);
});

// Acceptance criterion 3.
test("a Member, Guest or unassigned Manager cannot invite", async ({ page }) => {
  const a = await agency();
  const anita = await addClientUser(a.admin, "Anita Rao", a.acme);

  // State 30: a Member who works for the client sees it, and no section.
  await addTasks(a.admin, [
    { title: "Banner set", owner: a.neha, clientId: a.acme },
  ]);
  await openClient(page, a.neha, a.acme);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Acme Retail",
  );
  await expect(section(page)).toHaveCount(0);
  await expect(button(page, "Invite client user")).toHaveCount(0);
  expect(await page.content()).not.toContain(anita.email);
  await shot(page, "S30", "member");

  // State 31: a Manager of another client gets the page of an unknown id.
  await signIn(page, a.rahul);
  await page.goto(`/clients/${a.acme}`);
  await expect(heading(page, "Page not found")).toBeVisible();
  await expect(section(page)).toHaveCount(0);
  await shot(page, "S30", "unassigned");

  // State 32: a Guest has no Clients page.
  await signIn(page, a.farah);
  await page.goto("/clients");
  await expect(
    heading(page, "You do not have access to this page"),
  ).toBeVisible();
  await shot(page, "S30", "guest");

  // A forged request in their name is refused all the same.
  await openClient(page, a.admin, a.acme);
  await button(page, "Invite client user").click();
  const email = address("forged");
  await emailField(page).fill(email);
  const invite = await captureCall(page, "Send invitation");
  await openClient(page, anita, a.acme).catch(() => {});
  for (const user of [a.neha, a.rahul, a.farah]) {
    await signIn(page, user);
    const reply = await invite(page.request, [
      user.membershipId,
      a.acme,
      email,
    ]);
    expect(await reply.text()).toContain('"status":"denied"');
  }
  expect(await invitationsOf(email)).toEqual([]);
  expect(await emailCount(email)).toBe(0);
});

// Acceptance criterion 4.
test("a signed-in client who opens a workspace URL goes to the portal", async ({
  page,
}) => {
  const a = await agency();
  const anita = await addClientUser(a.admin, "Anita Rao", a.acme);
  await openAs(page, anita, "/portal");

  for (const path of [
    "/home",
    "/dashboard",
    "/dashboard?open=1",
    "/tasks",
    "/tasks/new",
    "/projects",
    "/clients",
    `/clients/${a.acme}`,
    `/clients/${a.greenleaf}`,
    "/people",
    "/settings",
    "/settings/statuses",
    "/nowhere/at/all",
  ]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/portal$/);
    await expect(heading(page, "Home")).toBeVisible();
    await expect(page.getByText("Brightlane Studio team")).toHaveCount(0);
  }
  expect(await page.content()).not.toContain("Greenleaf");

  // The other way round: the portal is not for the team.
  await openAs(page, a.admin, "/home");
  await page.goto("/portal");
  await expect(page).toHaveURL(/\/home$/);
  await expect(heading(page, "My Work")).toBeVisible();
  await page.goto("/portal/projects");
  await expect(page).toHaveURL(/\/home$/);

  // And nobody signed out gets either.
  await page.context().clearCookies();
  await page.goto("/portal");
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(page.getByText("Sign in to continue.")).toBeVisible();
});

test("the portal's other pages, an unknown one, and signing out", async ({
  page,
}) => {
  const a = await agency();
  const anita = await addClientUser(a.admin, "Anita Rao", a.acme);
  await openAs(page, anita, "/portal");

  const nav = async () => {
    if (isNarrow(page)) {
      await button(page, "Open menu").click();
      return page.getByRole("dialog", { name: "Portal menu" });
    }
    return page.getByRole("banner").locator("xpath=..");
  };
  // States 44 and 45: the same shell on a phone, with a menu.
  if (isNarrow(page)) {
    await expect(button(page, "Open menu")).toBeVisible();
    await shot(page, "S30", "portal-menu-closed");
    const menu = await nav();
    // The four tabs, then "Your team" (S32) under them, outside the navigation.
    await expect(menu.getByRole("navigation").getByRole("link")).toHaveText([
      "Home",
      "Projects",
      "Approvals",
      "Activity",
    ]);
    await expect(menu.getByRole("link")).toHaveText([
      "Home",
      "Projects",
      "Approvals",
      "Activity",
      "Your team",
      "My profile",
    ]);
    await expect(menu).toContainText("Acme Retail");
    await expect(menu).toContainText("Anita Rao");
    await expect(menu.getByText("Tasks")).toHaveCount(0);
    await shot(page, "S30", "portal-menu");
    await button(page, "Close menu").click();
  } else {
    await expect(
      page
        .getByRole("navigation", { name: "Portal", exact: true })
        .getByRole("link"),
    ).toHaveText(["Home", "Projects", "Approvals", "Activity"]);
    await expect(
      page.getByRole("navigation", { name: "Portal" }).getByRole("link", {
        name: "Home",
      }),
    ).toHaveAttribute("aria-current", "page");
  }

  for (const [name, path] of [
    ["Projects", "/portal/projects"],
    ["Approvals", "/portal/approvals"],
    ["Activity", "/portal/activity"],
  ]) {
    if (isNarrow(page)) {
      await nav();
      await page
        .getByRole("dialog", { name: "Portal menu" })
        .getByRole("link", { name })
        .click();
    } else {
      await page
        .getByRole("navigation", { name: "Portal", exact: true })
        .getByRole("link", { name })
        .click();
    }
    await expect(page).toHaveURL(path);
    await expect(heading(page, name)).toBeVisible();
    // Projects (S33), Approvals (S36) and Activity (S39) are all built.
    await expect(
      page.getByRole("heading", { name: "Coming soon" }),
    ).toHaveCount(0);
    if (name === "Activity") {
      await expect(
        page.getByRole("heading", {
          name: "Nothing has happened on your shared work yet",
        }),
      ).toBeVisible();
    }
    if (name === "Projects") {
      await expect(
        page.getByRole("heading", {
          name: "Nothing has been shared with you yet",
        }),
      ).toBeVisible();
    }
    if (name === "Approvals") {
      await expect(
        page.getByRole("heading", {
          name: "Nothing is waiting for your approval",
        }),
      ).toBeVisible();
    }
    await expect(page).toHaveTitle(`${name} - Open Task`);
  }

  await page.goto("/portal/nowhere");
  await expect(heading(page, "Page not found")).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to Home" })).toBeVisible();
  await expect(page.getByRole("banner")).toContainText("Brightlane Studio");

  if (isNarrow(page)) {
    await nav();
    await page
      .getByRole("dialog", { name: "Portal menu" })
      .getByRole("button", { name: "Sign out" })
      .click();
  } else {
    await button(page, "Sign out").click();
  }
  await expect(heading(page, "Sign in")).toBeVisible();
  await expect(page.getByText("You have signed out.")).toBeVisible();
  expect(await hasSessionCookie(page)).toBe(false);
});

// Acceptance criterion 5, and states 1, 2, 21 to 29.
test("an Admin deactivates and reactivates a client user; access stops and returns at once", async ({
  page,
  browser,
}) => {
  const a = await agency();
  const { anita, karan, dev, sana, mohit } = await acmePeople(a);

  // The people's own browsers.
  const anitaPage = await visitor(browser);
  await signIn(anitaPage, anita);
  await anitaPage.goto("/portal");
  await expect(heading(anitaPage, "Home")).toBeVisible();
  expect(await sessionCount(anita.userId)).toBe(1);

  await openClient(page, a.admin, a.acme);
  // State 1.
  await expect(section(page).getByRole("heading", { level: 2 })).toHaveText(
    "Client users 5",
  );
  await expect(section(page).locator("li.person")).toHaveCount(5);
  await expect(person(page, "Anita Rao")).toContainText("Joined");
  await expect(person(page, "Anita Rao").locator(".badge")).toHaveText("Active");
  await expect(person(page, sana)).toContainText("Invited today. Expires");
  await expect(person(page, mohit)).toContainText("Invitation expired");
  await expect(person(page, mohit).locator(".badge")).toHaveText("Invited");
  await expect(person(page, "Dev Shah")).toContainText("Deactivated");
  await expect(person(page, "Dev Shah").locator(".badge")).toHaveText(
    "Deactivated",
  );
  // Each person's actions, by name.
  await expect(act(page, "Deactivate", "Anita Rao")).toBeVisible();
  await expect(act(page, "Resend", sana)).toBeVisible();
  await expect(act(page, "Cancel invite", mohit)).toBeVisible();
  await expect(act(page, "Reactivate", "Dev Shah")).toBeVisible();
  await expect(act(page, "Deactivate", "Dev Shah")).toHaveCount(0);
  await shot(page, "S30", "default");

  // State 21.
  await act(page, "Deactivate", "Anita Rao").click();
  await expect(dialog(page).getByRole("heading")).toHaveText(
    "Deactivate Anita Rao?",
  );
  await expect(button(page, "Cancel")).toBeFocused();
  await expect(dialog(page)).toContainText(
    `Anita Rao (${anita.email}) loses access at once.`,
  );
  await expect(dialog(page).getByRole("listitem")).toHaveText([
    "They are signed out everywhere and cannot sign in.",
    "Everything they did stays on record.",
    "Other Acme Retail users are not affected.",
    "You can reactivate them later.",
  ]);
  await shot(page, "S30", "deactivate");
  // Cancel changes nothing.
  await button(page, "Cancel").click();
  await expect(dialog(page)).toHaveCount(0);
  expect((await membershipOf(anita.email))[0].deactivated_at).toBeNull();

  // States 22 and 23: working, and failing.
  await act(page, "Deactivate", "Anita Rao").click();
  const restore = await breakServerCalls(page);
  await button(page, "Deactivate").click();
  await expect(alert(page)).toHaveText(
    "We could not deactivate Anita Rao. Nothing changed. Please try again.",
  );
  await shot(page, "S30", "deactivate-error");
  expect((await membershipOf(anita.email))[0].deactivated_at).toBeNull();
  await restore();
  const release = await holdServerCalls(page);
  await button(page, "Try again").click();
  await expect(button(page, "Deactivating...")).toBeDisabled();
  await shot(page, "S30", "deactivate-busy");
  expect((await membershipOf(anita.email))[0].deactivated_at).toBeNull();
  release();

  // State 24: access has already stopped.
  await expect(notice(page)).toHaveText(
    "Anita Rao is deactivated. They no longer have access to Acme Retail's shared work.",
  );
  await expect(person(page, "Anita Rao")).toContainText("Deactivated today");
  await expect(person(page, "Anita Rao").locator(".badge")).toHaveText(
    "Deactivated",
  );
  await expect(act(page, "Reactivate", "Anita Rao")).toBeVisible();
  await expect(act(page, "Deactivate", "Anita Rao")).toHaveCount(0);
  await shot(page, "S30", "deactivate-ok");
  expect((await membershipOf(anita.email))[0].deactivated_at).not.toBeNull();
  expect(await sessionCount(anita.userId)).toBe(0);

  // State 51: her next click ends her session, with the usual notice.
  await anitaPage.goto("/portal/projects");
  await expect(heading(anitaPage, "Sign in")).toBeVisible();
  await expect(anitaPage.getByText("Sign in to continue.")).toBeVisible();
  await expect(anitaPage.getByText(/deactivated/i)).toHaveCount(0);
  await shot(anitaPage, "S30", "signin-midsession");

  // Her colleague is untouched.
  const karanPage = await visitor(browser);
  await openAs(karanPage, karan, "/portal");
  await expect(heading(karanPage, "Home")).toBeVisible();

  // States 48 and 49: asking to sign in gets the usual answer, and no email.
  const before = await emailCount(anita.email);
  await anitaPage.goto("/sign-in");
  await anitaPage.getByLabel("Email address").fill(anita.email);
  await shot(anitaPage, "S30", "signin");
  await button(anitaPage, "Email me a sign-in link").click();
  await expect(heading(anitaPage, "Check your email")).toBeVisible();
  await expect(anitaPage.locator(".card")).toContainText(
    `If ${anita.email} can sign in to Open Task, a sign-in link is on its way.`,
  );
  await shot(anitaPage, "S30", "signin-neutral");
  expect(await emailCount(anita.email)).toBe(before);

  // States 25 and 26: reactivate Dev Shah.
  const devBefore = await emailCount(dev.email);
  await act(page, "Reactivate", "Dev Shah").click();
  await expect(dialog(page).getByRole("heading")).toHaveText(
    "Reactivate Dev Shah?",
  );
  await expect(dialog(page)).toContainText(
    `Dev Shah (${dev.email}) gets access back at once.`,
  );
  await expect(dialog(page)).toContainText(
    "They can sign in again with the usual sign-in link and see Acme Retail's shared work.",
  );
  await expect(dialog(page)).toContainText(
    "No email is sent. Tell them they can sign in.",
  );
  await shot(page, "S30", "reactivate");
  const restoreReactivate = await breakServerCalls(page);
  await button(page, "Reactivate").click();
  // State 27.
  await expect(alert(page)).toHaveText(
    "We could not reactivate Dev Shah. Nothing changed. Please try again.",
  );
  await shot(page, "S30", "reactivate-error");
  expect((await membershipOf(dev.email))[0].deactivated_at).not.toBeNull();
  await restoreReactivate();
  const releaseReactivate = await holdServerCalls(page);
  await button(page, "Try again").click();
  await expect(button(page, "Reactivating...")).toBeDisabled();
  await shot(page, "S30", "reactivate-busy");
  releaseReactivate();

  // State 28: back at once, with no email.
  await expect(notice(page)).toHaveText(
    "Dev Shah is active again. They can sign in now.",
  );
  await expect(person(page, "Dev Shah").locator(".badge")).toHaveText("Active");
  await expect(act(page, "Deactivate", "Dev Shah")).toBeVisible();
  await shot(page, "S30", "reactivate-ok");
  expect((await membershipOf(dev.email))[0].deactivated_at).toBeNull();
  expect(await emailCount(dev.email)).toBe(devBefore);

  // They sign in with the usual link and land in the portal, not My Work.
  const devPage = await visitor(browser);
  await devPage.goto("/sign-in");
  await devPage.getByLabel("Email address").fill(dev.email);
  await button(devPage, "Email me a sign-in link").click();
  await expect(heading(devPage, "Check your email")).toBeVisible();
  await devPage.goto(await readLink(dev.email));
  await button(devPage, "Sign in").click();
  await expect(devPage).toHaveURL(/\/portal$/);
  await expect(heading(devPage, "Home")).toBeVisible();
  expect(await emailCount(dev.email)).toBe(devBefore + 1);
});

test("a link issued before deactivation is refused afterwards", async ({
  page,
  browser,
}) => {
  const a = await agency();
  const anita = await addClientUser(a.admin, "Anita Rao", a.acme);
  const anitaPage = await visitor(browser);
  await anitaPage.goto("/sign-in");
  await anitaPage.getByLabel("Email address").fill(anita.email);
  await button(anitaPage, "Email me a sign-in link").click();
  await expect(heading(anitaPage, "Check your email")).toBeVisible();
  const link = await readLink(anita.email);

  await openClient(page, a.admin, a.acme);
  await act(page, "Deactivate", "Anita Rao").click();
  await button(page, "Deactivate").click();
  await expect(notice(page)).toContainText("Anita Rao is deactivated.");

  // State 50.
  await anitaPage.goto(link);
  await expect(heading(anitaPage, "This link has expired")).toBeVisible();
  await expect(
    anitaPage.getByText(
      "Sign-in links work for 15 minutes. Request a new one to continue.",
    ),
  ).toBeVisible();
  await shot(anitaPage, "S30", "signin-old");
  expect(await sessionCount(anita.userId)).toBe(0);
  expect(await hasSessionCookie(anitaPage)).toBe(false);
});

test("an assigned Manager manages client users, and nobody else may", async ({
  page,
}) => {
  const a = await agency();
  const { anita, karan, dev, sana } = await acmePeople(a);

  // State 2: the same section, the same actions, no Edit client.
  await openClient(page, a.arjun, a.acme);
  await expect(section(page).getByRole("heading", { level: 2 })).toHaveText(
    "Client users 5",
  );
  await expect(button(page, "Edit client")).toHaveCount(0);
  await expect(button(page, "Invite client user")).toBeVisible();
  await shot(page, "S30", "manager");

  await act(page, "Deactivate", "Karan Malhotra").click();
  await button(page, "Deactivate").click();
  await expect(notice(page)).toContainText("Karan Malhotra is deactivated.");
  expect((await membershipOf(karan.email))[0].deactivated_at).not.toBeNull();
  await act(page, "Reactivate", "Karan Malhotra").click();
  await button(page, "Reactivate").click();
  await expect(notice(page)).toContainText("Karan Malhotra is active again.");
  expect((await membershipOf(karan.email))[0].deactivated_at).toBeNull();

  // Replays in the name of anyone who is not the Admin or this Manager.
  await act(page, "Deactivate", "Anita Rao").click();
  const deactivate = await captureCall(page, button(page, "Deactivate"));
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.reload();
  await act(page, "Reactivate", "Dev Shah").click();
  const reactivate = await captureCall(page, button(page, "Reactivate"));
  const [{ id: sanaInvitation }] = await query<{ id: string }>(
    "SELECT id FROM invitations WHERE email = $1",
    [sana],
  );
  for (const user of [a.neha, a.rahul, a.farah, anita]) {
    await signIn(page, user);
    const asUser = (args: unknown[]) => [user.membershipId, ...args];
    for (const reply of [
      await deactivate(page.request, asUser([a.acme, anita.membershipId])),
      await reactivate(page.request, asUser([a.acme, dev.membershipId])),
    ]) {
      expect(await reply.text()).toContain('"status":"denied"');
    }
    void sanaInvitation;
  }
  expect((await membershipOf(anita.email))[0].deactivated_at).toBeNull();
  expect((await membershipOf(dev.email))[0].deactivated_at).not.toBeNull();
  expect(await invitationsOf(sana)).toHaveLength(1);
});

test("a refusal while a dialog is open is said, and nothing changes", async ({
  page,
}) => {
  const a = await agency();
  const { anita } = await acmePeople(a);
  await openClient(page, a.arjun, a.acme);

  // State 17: the assignment goes while the invite dialog is open.
  await button(page, "Invite client user").click();
  const email = address("late");
  await emailField(page).fill(email);
  await query("DELETE FROM client_managers WHERE membership_id = $1", [
    a.arjun.membershipId,
  ]);
  await button(page, "Send invitation").click();
  await expect(alert(page)).toHaveText(
    "You do not have permission to invite client users for Acme Retail. Ask your workspace Admin.",
  );
  await expect(emailField(page)).toHaveValue(email);
  await shot(page, "S30", "invite-denied");
  expect(await invitationsOf(email)).toEqual([]);
  // Closing a refusal loads the page afresh; let that finish before navigating.
  await Promise.all([
    page.waitForEvent("load"),
    button(page, "Close").click(),
  ]);

  // State 29: and the same for deactivating, on a page loaded again.
  await page.waitForLoadState("networkidle");
  await page.goto(`/clients/${a.acme}`);
  await expect(heading(page, "Page not found")).toBeVisible();
  await query(
    `INSERT INTO client_managers (id, workspace_id, client_id, membership_id)
     VALUES ($1, $2, $3, $4)`,
    [randomUUID(), a.admin.workspaceId, a.acme, a.arjun.membershipId],
  );
  await page.goto(`/clients/${a.acme}`);
  await page.waitForLoadState("networkidle");
  await act(page, "Deactivate", "Anita Rao").click();
  await query("DELETE FROM client_managers WHERE membership_id = $1", [
    a.arjun.membershipId,
  ]);
  await button(page, "Deactivate").click();
  await expect(alert(page)).toHaveText(
    "You do not have permission to change client users for Acme Retail. Ask your workspace Admin.",
  );
  await shot(page, "S30", "deactivate-denied");
  expect((await membershipOf(anita.email))[0].deactivated_at).toBeNull();
});

test("resending and cancelling an invitation", async ({ page, browser }) => {
  const a = await agency();
  await addClientUser(a.admin, "Anita Rao", a.acme);
  const first = address("first");
  const second = address("second");
  await openClient(page, a.admin, a.acme);
  for (const email of [first, second]) {
    await button(page, "Invite client user").click();
    await emailField(page).fill(email);
    await button(page, "Send invitation").click();
    await expect(notice(page)).toContainText(`Invitation sent to ${email}.`);
  }
  const oldLink = await readLink(first);

  // State 20, resend: a new link, and the old one stops working.
  await act(page, "Resend", first).click();
  await expect(notice(page)).toContainText(
    `Invitation resent to ${first}. The new link expires on `,
  );
  await expect(person(page, first)).toContainText("Invited today. Expires");
  const newLink = await readLink(first, 2);
  expect(newLink).not.toBe(oldLink);
  const stranger = await visitor(browser);
  await stranger.goto(oldLink);
  await expect(
    heading(stranger, "This invitation is no longer valid"),
  ).toBeVisible();
  await shot(stranger, "S30", "accept-expired");
  await stranger.goto(newLink);
  await expect(heading(stranger, "Join Brightlane Studio")).toBeVisible();

  // Cancel at once, with no question; their link no longer works.
  const secondLink = await readLink(second);
  await act(page, "Cancel invite", second).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(notice(page)).toHaveText(
    `Invitation to ${second} cancelled. The link no longer works.`,
  );
  await expect(person(page, second)).toHaveCount(0);
  await shot(page, "S30", "resend-ok");
  expect(await invitationsOf(second)).toEqual([]);
  await stranger.goto(secondLink);
  await expect(
    heading(stranger, "This invitation is no longer valid"),
  ).toBeVisible();
});

test("the invite dialog: people already here, addresses used elsewhere, and failures", async ({
  page,
}) => {
  const a = await agency();
  const { karan, sana } = await acmePeople(a);
  const elsewhere = await createUser({ role: "MEMBER", name: "Stranger" });
  await openClient(page, a.arjun, a.acme);

  const tryAddress = async (typed: string) => {
    await button(page, "Invite client user").click();
    await emailField(page).fill(typed);
    await button(page, "Send invitation").click();
  };

  // State 12.
  await tryAddress(karan.email);
  await expect(alert(page)).toHaveText(
    "Karan Malhotra is already a client user of Acme Retail.",
  );
  await expect(emailField(page)).toBeFocused();
  await shot(page, "S30", "invite-member");
  await button(page, "Cancel").click();

  // State 13.
  await tryAddress(sana);
  await expect(alert(page)).toHaveText(
    "This address already has an invitation. Use Resend in the Client users list.",
  );
  await shot(page, "S30", "invite-pending");
  await button(page, "Cancel").click();

  // State 14: staff, another client and an account elsewhere look like success.
  const gita = await addClientUser(a.admin, "Gita Rao", a.greenleaf);
  for (const used of [a.neha, gita, elsewhere]) {
    await tryAddress(used.email);
    await expect(notice(page)).toHaveText(
      `Invitation sent to ${used.email}. The link expires in 7 days.`,
    );
    await expect
      .poll(() => emailCount(used.email), { timeout: 10_000 })
      .toBeGreaterThanOrEqual(1);
    if (used === elsewhere) await shot(page, "S30", "invite-elsewhere");
  }
  const [mail] = await query<{ subject: string; body: string }>(
    `SELECT subject, body FROM outbound_emails WHERE "to" = $1`,
    [a.neha.email],
  );
  expect(mail.subject).toBe(
    "You could not be added to another Open Task workspace",
  );
  expect(mail.body).not.toContain("token=");
  // Nothing changes for them.
  expect((await membershipOf(a.neha.email))[0].role).toBe("MEMBER");
  expect((await membershipOf(gita.email))[0].client_id).toBe(a.greenleaf);

  // State 16: nothing saved.
  const failing = address("fail");
  await button(page, "Invite client user").click();
  await emailField(page).fill(failing);
  const restore = await breakServerCalls(page);
  await button(page, "Send invitation").click();
  await expect(alert(page)).toHaveText(
    "We could not send the invitation. Nothing was saved. Please try again.",
  );
  await expect(emailField(page)).toHaveValue(failing);
  await shot(page, "S30", "invite-failed");
  await restore();
  expect(await invitationsOf(failing)).toEqual([]);

  // State 15: working, with the fields read-only.
  const release = await holdServerCalls(page);
  await button(page, "Try again").click();
  await expect(button(page, "Sending...")).toBeDisabled();
  await expect(emailField(page)).toHaveAttribute("readonly", "");
  await shot(page, "S30", "invite-busy");
  release();
  await expect(notice(page)).toContainText(`Invitation sent to ${failing}.`);
});

test("an invitation saved but not emailed is said, and kept on the row", async ({
  page,
}) => {
  const a = await agency();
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
    await openClient(page, a.admin, a.acme);
    await button(page, "Invite client user").click();
    await emailField(page).fill(email);
    await button(page, "Send invitation").click();
    // State 19.
    await expect(notice(page)).toHaveText(
      "The invitation was saved but the email was not sent. Use Resend to try again.",
    );
    await expect(person(page, email)).toContainText("Email not sent");
    await shot(page, "S30", "invite-mailfail");
  } finally {
    await query(`DROP FUNCTION ${name}() CASCADE`);
  }
  await act(page, "Resend", email).click();
  await expect(notice(page)).toContainText(`Invitation resent to ${email}.`);
  await expect(person(page, email)).not.toContainText("Email not sent");
});

test("long names and addresses wrap inside the rows (state 6)", async ({
  page,
}) => {
  const a = await agency();
  const longName =
    "Bartholomew-Christopherson-Wellington-Featherstonehaugh-Ravichandran";
  const user = await addClientUser(a.admin, longName, a.acme);
  const long =
    "a.very.long.address.without.any.break.points.at.all.for.testing.wrapping@subdomain.acme-retail-group-international.example";
  await addInvitation(a, a.acme, long);
  await openClient(page, a.admin, a.acme);
  await expect(person(page, longName)).toContainText(user.email);
  await expect(act(page, "Cancel invite", long)).toBeVisible();
  // Every action stays inside its row.
  for (const li of await section(page).locator("li.person").all()) {
    const box = (await li.boundingBox())!;
    for (const control of await li.getByRole("button").all()) {
      const inner = (await control.boundingBox())!;
      expect(inner.x + inner.width).toBeLessThanOrEqual(box.x + box.width + 1);
    }
  }
  await shot(page, "S30", "long");
});

test("the list says when it cannot load, and the rest of the page stays", async ({
  page,
}) => {
  const a = await agency();
  const anita = await addClientUser(a.admin, "Anita Rao", a.acme);
  // A date the app cannot read breaks only the list of client users.
  await query(
    "UPDATE memberships SET created_at = 'infinity' WHERE user_id = $1",
    [anita.userId],
  );
  await signIn(page, a.admin);
  await page.goto(`/clients/${a.acme}`);
  // State 5.
  await expect(alert(page)).toHaveText(
    "We could not load the client users. Please try again.",
  );
  await expect(button(page, "Try again")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Acme Retail",
  );
  await expect(button(page, "Edit client")).toBeVisible();
  await shot(page, "S30", "load-error");
  await query(
    "UPDATE memberships SET created_at = now() WHERE user_id = $1",
    [anita.userId],
  );
  await button(page, "Try again").click();
  await expect(person(page, "Anita Rao")).toBeVisible();
});

test("joining: failure, progress, a used link, an account made meanwhile, someone else signed in", async ({
  page,
  browser,
}) => {
  const a = await agency();
  const email = address("priya.n");
  await addInvitation(a, a.acme, email);
  await openClient(page, a.admin, a.acme);
  // The link of the invitation made above was never read: send a real one.
  await act(page, "Resend", email).click();
  await expect(notice(page)).toContainText(`Invitation resent to ${email}.`);
  const link = await readLink(email);

  const invitee = await visitor(browser);
  await openInvite(invitee, link);
  await invitee.getByLabel("Your name").fill("Priya Nair");
  // State 37.
  const restore = await breakServerCalls(invitee);
  await button(invitee, "Join").click();
  await expect(alert(invitee)).toHaveText(
    "We could not add you. Please try again.",
  );
  await expect(invitee.getByLabel("Your name")).toHaveValue("Priya Nair");
  await shot(invitee, "S30", "accept-failed");
  expect(await membershipOf(email)).toEqual([]);
  await restore();
  // State 36.
  const release = await holdServerCalls(invitee);
  await button(invitee, "Try again").click();
  await expect(button(invitee, "Joining...")).toBeDisabled();
  await shot(invitee, "S30", "accept-busy");
  expect(await membershipOf(email)).toEqual([]);
  release();
  await acceptPrivacyNotice(invitee);
  await expect(invitee).toHaveURL("/portal?welcome=1");

  // State 39: opening the used link again.
  await invitee.context().clearCookies();
  await invitee.goto(link);
  await expect(heading(invitee, "This link was already used")).toBeVisible();
  await expect(
    invitee.getByText("If you have joined, sign in to open your portal."),
  ).toBeVisible();
  await shot(invitee, "S30", "accept-used");

  // State 40: the address has made its own account since.
  const later = address("later");
  await addInvitation(a, a.acme, later);
  await page.reload();
  await act(page, "Resend", later).click();
  await expect(notice(page)).toContainText(`Invitation resent to ${later}.`);
  const laterLink = await readLink(later);
  await createUser({ email: later, role: "ADMIN" });
  await invitee.goto(laterLink);
  await expect(heading(invitee, "You already have an account")).toBeVisible();
  await expect(invitee.locator(".card p")).toHaveText(
    `${later} is already in use. Ask to be invited with a different email address.`,
  );
  await shot(invitee, "S30", "accept-account");

  // State 41: signed in as someone else.
  const third = address("third");
  await addInvitation(a, a.acme, third);
  await page.reload();
  await act(page, "Resend", third).click();
  await expect(notice(page)).toContainText(`Invitation resent to ${third}.`);
  const thirdLink = await readLink(third);
  const other = await visitor(browser);
  await signIn(other, a.admin);
  await openInvite(other, thirdLink);
  await expect(
    heading(other, "You are signed in as someone else"),
  ).toBeVisible();
  await expect(other.locator(".card p")).toHaveText(
    `This invitation is for ${third}. You are signed in as ${a.admin.email}.`,
  );
  await shot(other, "S30", "accept-signedin");
  expect(await membershipOf(third)).toEqual([]);
});

test("a client user is kept off the People page", async ({ page }) => {
  const a = await agency();
  const anita = await addClientUser(a.admin, "Anita Rao", a.acme);
  const email = address("pending");
  await addInvitation(a, a.acme, email);
  await openAs(page, a.admin, "/people");
  const content = await page.content();
  expect(content).not.toContain(anita.email);
  expect(content).not.toContain(email);
  await expect(page.locator("li.person").filter({ hasText: "Anita" })).toHaveCount(
    0,
  );
});
