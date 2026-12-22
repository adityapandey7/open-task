// S32: a client user's People page: colleagues by name, inviting colleagues into
// their own company, and resending or cancelling the invitations they sent.
// Mockup states are named in the comments; every check runs at both viewports.
import { createHash, randomUUID } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { createUser, emailCount, query, readLink } from "./auth-db";
import {
  addClientUser,
  addMember,
  addTasks,
  dialog,
  holdNavigation,
  openAs,
  prefetched,
  shot,
  signIn,
  status,
  studio,
  type Member,
} from "./client-work-db";
import {
  acceptPrivacyNotice,
  breakServerCalls,
  button,
  captureCall,
  expectRealHeights,
  heading,
  heights,
  holdServerCalls,
  isNarrow,
} from "./helpers";
import { localWeekdayDay } from "../src/lib/dates";

const DAY = 24 * 60 * 60 * 1000;
const baseURL = () => test.info().project.use.baseURL!;
const address = (name: string) =>
  `${name}-${randomUUID().slice(0, 12)}@acmeretail.example`;

const team = (page: Page) =>
  page.locator('main section[aria-labelledby="team-h"]');
const sent = (page: Page) =>
  page.locator('main section[aria-labelledby="invites-h"]');
const names = (page: Page) => team(page).locator(".ppname strong");
const rowOf = (page: Page, email: string) =>
  sent(page).locator("li").filter({ hasText: email });
const banner = (page: Page) => page.locator("main .alert.pbanner");
const emailField = (page: Page) => dialog(page).getByLabel("Email address");
const resend = (page: Page, email: string) =>
  page.getByRole("button", { name: `Resend invitation to ${email}`, exact: true });
const cancel = (page: Page, email: string) =>
  page.getByRole("button", { name: `Cancel invitation to ${email}`, exact: true });
const people = (page: Page) =>
  page.getByRole("heading", { level: 1, name: /^People at / });

/** A browser of its own, not signed in. */
async function visitor(browser: Browser) {
  const context = await browser.newContext({
    baseURL: baseURL(),
    viewport: test.info().project.use.viewport,
  });
  return context.newPage();
}

/** The workspace of the mockups: Acme's four people, and GreenLeaf's Gita. */
async function agency() {
  const all = await studio();
  const neha = await addMember(all.admin, "Neha Iyer", "MEMBER");
  const farah = await addMember(all.admin, "Farah Khan", "GUEST");
  const anita = await addClientUser(all.admin, "Anita Rao", all.acme);
  const karan = await addClientUser(all.admin, "Karan Malhotra", all.acme);
  const meera = await addClientUser(all.admin, "Meera Pillai", all.acme);
  const rohit = await addClientUser(all.admin, "Rohit Bansal", all.acme);
  const gita = await addClientUser(all.admin, "Gita Rao", all.greenleaf);
  const joined = [
    [anita, "2026-11-03"],
    [karan, "2026-11-18"],
    [meera, "2026-11-23"],
    [rohit, "2026-12-03"],
  ] as const;
  for (const [user, date] of joined) {
    await query("UPDATE memberships SET created_at = $2 WHERE user_id = $1", [
      user.userId,
      `${date}T09:00:00Z`,
    ]);
  }
  return { ...all, neha, farah, anita, karan, meera, rohit, gita };
}
type Agency = Awaited<ReturnType<typeof agency>>;

/** An invitation made directly, `ageDays` old; the link is never read. */
async function addInvitation(
  a: Agency,
  by: Member,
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
      by.membershipId,
      createHash("sha256").update(randomUUID()).digest("hex"),
      ageDays,
      emailFailed,
    ],
  );
}

const invitationsOf = (email: string) =>
  query<{ role: string; client_id: string | null; invited_by_id: string }>(
    "SELECT role, client_id, invited_by_id FROM invitations WHERE email = $1",
    [email],
  );
const membershipOf = (email: string) =>
  query<{ role: string; client_id: string | null }>(
    `SELECT m.role, m.client_id FROM memberships m
     JOIN users u ON u.id = m.user_id WHERE u.email = $1`,
    [email],
  );

/** Opens the page through the header link, or the menu on a narrow screen. */
async function goToTeam(page: Page) {
  if (isNarrow(page)) {
    const menu = page.getByRole("dialog", { name: "Portal menu" });
    if (!(await menu.isVisible())) await button(page, "Open menu").click();
    await menu.getByRole("link", { name: "Your team" }).click();
  } else {
    await page.getByRole("banner").getByRole("link", { name: "Your team" }).click();
  }
}

/** A viewer's page with the mockup's people: nisha and tarun are Anita's. */
async function standard(page: Page, a: Agency) {
  const nisha = address("nisha.v");
  const tarun = address("tarun.g");
  await addInvitation(a, a.anita, a.acme, nisha, { ageDays: 2 });
  await addInvitation(a, a.anita, a.acme, tarun, { ageDays: 9 });
  await openAs(page, a.anita, "/portal/people");
  await expect(people(page)).toHaveText("People at Acme Retail");
  return { nisha, tarun };
}

// States 1, 2 and 3: where the page lives. Acceptance: every client user has it,
// staff never do.
test("the header link opens the page; it is a link, not a fifth tab", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const a = await agency();
  await openAs(page, a.anita, "/portal");
  const nav = page.getByRole("navigation", { name: "Portal", exact: true });
  const tabs = isNarrow(page)
    ? page.getByRole("dialog", { name: "Portal menu" }).getByRole("navigation")
    : nav;
  if (isNarrow(page)) {
    // State 2: under the four items, above the company and Sign out.
    await button(page, "Open menu").click();
    const menu = page.getByRole("dialog", { name: "Portal menu" });
    await expect(tabs.getByRole("link")).toHaveText([
      "Home",
      "Projects",
      "Approvals",
      "Activity",
    ]);
    await expect(menu.getByRole("link", { name: "Your team" })).toBeVisible();
    await expect(menu.getByRole("link", { name: "Your team" })).not.toHaveAttribute(
      "aria-current",
      "page",
    );
    await shot(page, "S32", "menu");
  } else {
    await expect(nav.getByRole("link")).toHaveText([
      "Home",
      "Projects",
      "Approvals",
      "Activity",
    ]);
    const link = page.getByRole("banner").getByRole("link", { name: "Your team" });
    await expect(link).toHaveAttribute("href", "/portal/people");
    await expect(link).not.toHaveAttribute("aria-current", "page");
  }

  await goToTeam(page);
  await expect(people(page)).toHaveText("People at Acme Retail");
  await expect(page).toHaveURL(/\/portal\/people$/);
  await expect(page).toHaveTitle("Your team - Open Task");
  if (isNarrow(page)) {
    await button(page, "Open menu").click();
    await expect(
      page
        .getByRole("dialog", { name: "Portal menu" })
        .getByRole("link", { name: "Your team" }),
    ).toHaveAttribute("aria-current", "page");
    await page.keyboard.press("Escape");
  } else {
    const link = page.getByRole("banner").getByRole("link", { name: "Your team" });
    await expect(link).toHaveAttribute("aria-current", "page");
    // State 3: by keyboard it is the second stop, after "Skip to content", and
    // takes the shared ring.
    await page.reload();
    await expect(people(page)).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(link).toBeFocused();
    await shot(page, "S32", "link-focus");
  }
  // None of the four tabs is current here.
  await expect(nav.locator('[aria-current="page"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

// Acceptance: staff and Guests never see the link or the page.
test("staff of every role have no link and are sent to their own Home", async ({
  page,
}) => {
  const a = await agency();
  for (const user of [a.admin, a.arjun, a.neha, a.farah]) {
    await openAs(page, user, "/portal/people");
    await expect(page).toHaveURL(/\/home$/);
    expect(await page.content()).not.toContain("Your team");
    expect(await page.content()).not.toContain("People at");
  }
  // A signed-out visitor is asked to sign in.
  await page.context().clearCookies();
  await page.goto("/portal/people");
  await expect(page).toHaveURL(/\/sign-in/);
});

// States 4 and 25, and acceptance: names only, own invitations only.
test("the page lists colleagues by name and only the invitations the viewer sent", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const a = await agency();
  const { nisha, tarun } = await standard(page, a);
  const karansInvite = address("karan.sent");
  const staffInvite = address("staff.sent");
  const gitasInvite = address("gita.sent");
  await addInvitation(a, a.karan, a.acme, karansInvite);
  await addInvitation(a, a.admin, a.acme, staffInvite);
  await addInvitation(a, a.gita, a.greenleaf, gitasInvite);
  await page.reload();
  await expect(people(page)).toBeVisible();

  await expect(page.locator("main p.lead")).toHaveText(
    "Colleagues who can see the work Brightlane Studio shares with Acme Retail.",
  );
  await expect(team(page).getByRole("heading", { level: 2 })).toHaveText(
    "Your team 4",
  );
  await expect(team(page).locator(".hint")).toHaveText(
    "Names only. Email addresses are not shown.",
  );
  await expect(names(page)).toHaveText([
    "Anita Rao (you)",
    "Karan Malhotra",
    "Meera Pillai",
    "Rohit Bansal",
  ]);
  await expect(team(page).locator(".ppname span:not(.you)")).toHaveText([
    "Joined Tue 3 Nov",
    "Joined Wed 18 Nov",
    "Joined Mon 23 Nov",
    "Joined Thu 3 Dec",
  ]);
  // No address of anyone else, staff and the other company are not here.
  const text = await page.locator("main").innerText();
  const html = await page.content();
  for (const other of [a.karan, a.meera, a.rohit, a.gita, a.admin, a.arjun]) {
    expect(html).not.toContain(other.email);
  }
  expect(text).not.toMatch(/Gita|Priya|Arjun/);

  // Only the viewer's own invitations, newest first, expired ones too.
  await expect(sent(page).getByRole("heading", { level: 2 })).toHaveText(
    "Invitations you sent 2",
  );
  await expect(sent(page).locator(".hint")).toHaveText(
    "Only you can see these. A link works for 7 days.",
  );
  await expect(sent(page).locator("li .ppname strong")).toHaveText([
    nisha,
    tarun,
  ]);
  for (const hidden of [karansInvite, staffInvite, gitasInvite]) {
    expect(html).not.toContain(hidden);
  }
  const when = (ageDays: number, offset = 0) =>
    localWeekdayDay(new Date(Date.now() - ageDays * DAY + offset * DAY));
  await expect(rowOf(page, nisha)).toContainText(
    `Invited ${when(2)}. Expires ${when(2, 7)}.`,
  );
  await expect(rowOf(page, nisha).locator(".badge")).toHaveText("Invited");
  await expect(rowOf(page, tarun)).toContainText(
    `Invitation expired ${when(9, 7)}`,
  );
  await expect(rowOf(page, tarun)).toContainText(`Invited ${when(9)}.`);
  await expect(rowOf(page, tarun)).not.toContainText("Expires");
  await expect(rowOf(page, tarun).locator(".badge")).toHaveText("Invited");
  await expect(resend(page, tarun)).toBeVisible();
  await expect(cancel(page, tarun)).toBeVisible();
  await shot(page, "S32", "default");
  expect(errors).toEqual([]);

  // Karan sees his own one and none of Anita's.
  await openAs(page, a.karan, "/portal/people");
  await expect(sent(page).locator("li .ppname strong")).toHaveText([
    karansInvite,
  ]);
  expect(await page.content()).not.toContain(nisha);
  await expect(names(page)).toHaveText([
    "Karan Malhotra (you)",
    "Anita Rao",
    "Meera Pillai",
    "Rohit Bansal",
  ]);
});

// State 5.
test("with nobody else and nothing sent, the page says so and offers the invite", async ({
  page,
}) => {
  const a = await agency();
  const solo = await addClientUser(a.admin, "Sole Person", a.northstar);
  await openAs(page, solo, "/portal/people");
  await expect(people(page)).toHaveText("People at Northstar Clinics");
  await expect(names(page)).toHaveText(["Sole Person (you)"]);
  await expect(team(page).getByRole("heading", { level: 2 })).toHaveText(
    "Your team 1",
  );
  await expect(team(page)).toContainText(
    "You are the only person from Northstar Clinics here so far. Invite a colleague so they can review work with you.",
  );
  await expect(sent(page)).toHaveCount(0);
  await expect(button(page, "Invite a colleague")).toBeVisible();
  await shot(page, "S32", "empty");
});

// States 6 and 7.
test("the page shows loading, and says so when the list cannot load", async ({
  page,
}) => {
  const a = await agency();
  const ready = prefetched(page, "/portal/people");
  await openAs(page, a.anita, "/portal");
  const release = await holdNavigation(page, "/portal/people");
  if (isNarrow(page)) await button(page, "Open menu").click();
  await ready;
  await goToTeam(page);
  await expect(status(page)).toHaveText("Loading your team...");
  // S115: the heading and the lead text too, and rows as high as real ones. (The
  // page left behind stays in the document, hidden.)
  await expect(people(page)).toHaveText("People at Acme Retail");
  await expect(page.locator("main#content p.lead:visible")).toHaveText(
    "Colleagues who can see the work Brightlane Studio shares with Acme Retail.",
  );
  const skeleton = await heights(page.locator("main#content ul.pplist > li:visible"));
  await shot(page, "S32", "loading");
  release();
  await expect(names(page)).toHaveCount(4);
  await expect(people(page)).toHaveText("People at Acme Retail");
  expectRealHeights(skeleton, await heights(team(page).locator("ul.pplist > li")));
  await page.unrouteAll({ behavior: "wait" });

  // A date the app cannot read breaks only this list; the shell stays.
  await query("UPDATE memberships SET created_at = 'infinity' WHERE user_id = $1", [
    a.karan.userId,
  ]);
  await page.reload();
  await expect(page.locator("main").getByRole("alert")).toHaveText(
    "We could not load your team. Please try again.Try again",
  );
  await expect(people(page)).toBeVisible();
  await expect(page.getByRole("banner")).toContainText("Brightlane Studio");
  await expect(page.locator("main")).not.toContainText("Error:");
  await expect(names(page)).toHaveCount(0);
  await shot(page, "S32", "error");
  await query("UPDATE memberships SET created_at = now() WHERE user_id = $1", [
    a.karan.userId,
  ]);
  await button(page, "Try again").click();
  await expect(names(page)).toHaveCount(4);
  await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
});

// State 8.
test("long names and addresses wrap inside their rows", async ({ page }) => {
  const a = await agency();
  const longName = "Maximiliana-Alexandrina Wolfeschlegelsteinhausenbergerdorff";
  await addClientUser(a.admin, longName, a.acme);
  const long =
    "a-very-long-address.with-many-parts.for-the-reception-desk@acmeretail-regional-offices.example";
  await addInvitation(a, a.anita, a.acme, long);
  await openAs(page, a.anita, "/portal/people");
  await expect(names(page).filter({ hasText: longName })).toBeVisible();
  await expect(resend(page, long)).toBeVisible();
  for (const li of await page.locator("main ul.pplist > li").all()) {
    const box = (await li.boundingBox())!;
    for (const control of await li.getByRole("button").all()) {
      const inner = (await control.boundingBox())!;
      expect(inner.x + inner.width).toBeLessThanOrEqual(box.x + box.width + 1);
    }
  }
  await shot(page, "S32", "long");
});

// States 9, 10, 11, 12, 14, 17 and 26. Acceptance criterion 1.
test("a client user invites a colleague, who joins the same company", async ({
  page,
  browser,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const a = await agency();
  const { nisha, tarun } = await standard(page, a);

  // State 9: the email only; the company is stated, not chosen.
  await button(page, "Invite a colleague").click();
  await expect(dialog(page).getByRole("heading")).toHaveText("Invite a colleague");
  await expect(emailField(page)).toBeFocused();
  await expect(dialog(page)).toContainText(
    "We will email them a link to join. No password needed.",
  );
  await expect(dialog(page)).toContainText(
    "They will join Acme Retail as a client user and see the same shared work you do.",
  );
  await expect(dialog(page).getByRole("textbox")).toHaveCount(1);
  await expect(dialog(page).getByRole("combobox")).toHaveCount(0);
  await expect(dialog(page).getByRole("radio")).toHaveCount(0);
  await shot(page, "S32", "invite");

  // State 11: nothing is sent, and focus returns to the field.
  await button(page, "Send invitation").click();
  await expect(dialog(page).getByRole("alert")).toHaveText("Enter an email address.");
  await expect(emailField(page)).toBeFocused();
  await expect(emailField(page)).toHaveAttribute("aria-invalid", "true");
  await shot(page, "S32", "invite-empty");

  // State 12 (and 26 on a phone): the typed text stays.
  await emailField(page).fill("sana.k@acmeretail");
  await button(page, "Send invitation").click();
  await expect(dialog(page).getByRole("alert")).toHaveText(
    "Enter a full email address, like name@company.com.",
  );
  await expect(emailField(page)).toHaveValue("sana.k@acmeretail");
  await shot(page, "S32", "invite-invalid");
  expect(await invitationsOf("sana.k@acmeretail")).toEqual([]);

  // State 10, then 14: the fields are read-only and nothing is sent twice.
  const email = address("sana.k");
  await emailField(page).fill(` ${email.toUpperCase()} `);
  await shot(page, "S32", "invite-filled");
  const release = await holdServerCalls(page);
  await button(page, "Send invitation").click();
  await expect(button(page, "Sending...")).toBeDisabled();
  await expect(button(page, "Cancel")).toBeDisabled();
  await expect(emailField(page)).toHaveAttribute("readonly", "");
  await shot(page, "S32", "invite-sending");
  release();

  // State 17: the dialog closes, the banner has focus, the row is first.
  await expect(banner(page)).toHaveText(
    `Invitation sent to ${email}. The link works for 7 days.`,
  );
  await expect(banner(page)).toBeFocused();
  await expect(dialog(page)).toHaveCount(0);
  await expect(sent(page).getByRole("heading", { level: 2 })).toHaveText(
    "Invitations you sent 3",
  );
  await expect(sent(page).locator("li .ppname strong")).toHaveText([
    email,
    nisha,
    tarun,
  ]);
  await expect(rowOf(page, email)).toContainText(
    `Invited ${localWeekdayDay(new Date())}. Expires ${localWeekdayDay(new Date(Date.now() + 7 * DAY))}.`,
  );
  await expect(rowOf(page, email).locator(".badge")).toHaveText("Invited");
  await shot(page, "S32", "sent");
  const [row] = await invitationsOf(email);
  expect(row).toEqual({
    role: "CLIENT",
    client_id: a.acme,
    invited_by_id: a.anita.membershipId,
  });
  expect(await membershipOf(email)).toEqual([]);

  // Criterion 1: the colleague joins Anita's company, and sees only its work.
  const [shared] = await addTasks(a.admin, [
    {
      title: "Banner set",
      owner: a.neha,
      clientId: a.acme,
      visibility: "SHARED",
    },
  ]);
  await addTasks(a.admin, [
    {
      title: "GreenLeaf plan",
      owner: a.neha,
      clientId: a.greenleaf,
      visibility: "SHARED",
    },
  ]);
  const invitee = await visitor(browser);
  await invitee.goto(await readLink(email));
  await expect(heading(invitee, "Join Brightlane Studio")).toBeVisible();
  await invitee.getByLabel("Your name").fill("Sana Khan");
  await button(invitee, "Join").click();
  await acceptPrivacyNotice(invitee);
  await expect(invitee).toHaveURL("/portal?welcome=1");
  expect(await membershipOf(email)).toEqual([
    { role: "CLIENT", client_id: a.acme },
  ]);
  await invitee.goto("/portal/projects");
  await expect(invitee.getByRole("link", { name: "Banner set" })).toBeVisible();
  await expect(invitee.locator("main")).not.toContainText("GreenLeaf plan");
  await invitee.goto(`/portal/tasks/${shared}`);
  await expect(heading(invitee, "Banner set")).toBeVisible();
  await invitee.goto("/portal/people");
  await expect(invitee.locator("main ul.pplist").first().locator(".ppname strong")).toHaveText([
    "Sana Khan (you)",
    "Anita Rao",
    "Karan Malhotra",
    "Meera Pillai",
    "Rohit Bansal",
  ]);
  // The accepted invitation leaves Anita's list, and the colleague joins hers.
  await page.reload();
  await expect(people(page)).toBeVisible();
  await expect(names(page)).toHaveText([
    "Anita Rao (you)",
    "Karan Malhotra",
    "Meera Pillai",
    "Rohit Bansal",
    "Sana Khan",
  ]);
  await expect(rowOf(page, email)).toHaveCount(0);
  expect(errors).toEqual([]);
});

// State 13, and acceptance criterion 2 for what the form can say.
test("an address already used looks like a real invitation, and nothing is created", async ({
  page,
}) => {
  const a = await agency();
  const { nisha } = await standard(page, a);
  const karansInvite = address("karan.sent");
  await addInvitation(a, a.karan, a.acme, karansInvite);
  const used = [a.karan, a.neha, a.gita];
  const rows = 2;
  for (const who of [...used.map((u) => u.email), karansInvite]) {
    await button(page, "Invite a colleague").click();
    await emailField(page).fill(who);
    await button(page, "Send invitation").click();
    await expect(banner(page)).toHaveText(
      `Invitation sent to ${who}. The link works for 7 days.`,
    );
    await expect(dialog(page)).toHaveCount(0);
    // No new row, and nothing in the database for them.
    await expect(sent(page).locator("li")).toHaveCount(rows);
    expect(await invitationsOf(who)).toHaveLength(who === karansInvite ? 1 : 0);
    await shot(page, "S32", "invite-neutral");
  }
  // Only a mailbox with an account is told; a colleague's own address is not.
  expect(await emailCount(a.karan.email)).toBe(0);
  await expect.poll(() => emailCount(a.neha.email)).toBeGreaterThanOrEqual(1);
  const [mail] = await query<{ subject: string; body: string }>(
    `SELECT subject, body FROM outbound_emails WHERE "to" = $1`,
    [a.neha.email],
  );
  expect(mail.subject).toBe("You could not be added to another Open Task workspace");
  expect(mail.body).not.toContain("token=");
  // Nothing changed for any of them.
  expect((await membershipOf(a.neha.email))[0].role).toBe("MEMBER");
  expect((await membershipOf(a.gita.email))[0].client_id).toBe(a.greenleaf);
  expect((await membershipOf(a.karan.email))[0].client_id).toBe(a.acme);
  expect(
    (await invitationsOf(karansInvite))[0].invited_by_id,
  ).toBe(a.karan.membershipId);

  // An account in another workspace gets a real invitation, as in S30: the
  // row is the same, and only its owner is emailed that it cannot be used.
  const stranger = await createUser({ role: "MEMBER", name: "Stranger" });
  await button(page, "Invite a colleague").click();
  await emailField(page).fill(stranger.email);
  await button(page, "Send invitation").click();
  await expect(banner(page)).toHaveText(
    `Invitation sent to ${stranger.email}. The link works for 7 days.`,
  );
  await expect(sent(page).locator("li")).toHaveCount(rows + 1);
  await expect.poll(() => emailCount(stranger.email)).toBeGreaterThanOrEqual(1);
  expect((await membershipOf(stranger.email))[0].role).toBe("MEMBER");

  // Their own pending invitation is named, as it is in their list.
  await button(page, "Invite a colleague").click();
  await emailField(page).fill(nisha.toUpperCase());
  await button(page, "Send invitation").click();
  await expect(dialog(page).getByRole("alert")).toHaveText(
    "You already invited this address. Use Resend in Invitations you sent.",
  );
  expect(await invitationsOf(nisha)).toHaveLength(1);
});

// State 15, and a request that tries to name a company or a role (criterion 2).
test("a failed send says nothing was saved; a request naming a company or role is refused", async ({
  page,
}) => {
  const a = await agency();
  await standard(page, a);
  const email = address("fail");
  await button(page, "Invite a colleague").click();
  await emailField(page).fill(email);
  const restore = await breakServerCalls(page);
  await button(page, "Send invitation").click();
  await expect(dialog(page).getByRole("alert")).toHaveText(
    "We could not send the invitation. Nothing was saved. Please try again.",
  );
  await expect(emailField(page)).toHaveValue(email);
  await shot(page, "S32", "invite-failed");
  await restore();
  expect(await invitationsOf(email)).toEqual([]);
  await button(page, "Cancel").click();
  await expect(dialog(page)).toHaveCount(0);

  // Replay the real call with a company and a role put in the address's place:
  // the server takes an address alone, and refuses the rest.
  await button(page, "Invite a colleague").click();
  await emailField(page).fill(address("replay"));
  const replay = await captureCall(page, "Send invitation");
  const forged = address("forged");
  const count = () =>
    query("SELECT 1 FROM invitations WHERE workspace_id = $1", [
      a.admin.workspaceId,
    ]);
  const before = await count();
  for (const input of [
    { email: forged, clientId: a.greenleaf },
    { email: forged, role: "ADMIN" },
    { email: forged, clientId: a.acme, role: "MANAGER" },
  ]) {
    const reply = await replay(page.request, [a.anita.membershipId, input]);
    expect(await reply.text()).not.toContain('"status":"sent"');
  }
  expect(await count()).toHaveLength(before.length);
  expect(await invitationsOf(forged)).toEqual([]);
  expect(await emailCount(forged)).toBe(0);

  // A company and a role added beside the address are never read: the
  // colleague is invited into the viewer's own company, as a client user.
  const beside = address("beside");
  const reply = await replay(page.request, [
    a.anita.membershipId,
    beside,
    a.greenleaf,
    "ADMIN",
  ]);
  expect(await reply.text()).toContain('"status":"sent"');
  expect(await invitationsOf(beside)).toEqual([
    { role: "CLIENT", client_id: a.acme, invited_by_id: a.anita.membershipId },
  ]);
});

// State 16.
test("if the viewer may no longer invite, the dialog says so and sends nothing", async ({
  page,
}) => {
  const a = await agency();
  await standard(page, a);
  await button(page, "Invite a colleague").click();
  const email = address("late");
  await emailField(page).fill(email);
  // The rules changed while the dialog was open: no longer a client user.
  await query(
    "UPDATE memberships SET role = 'MEMBER', client_id = NULL WHERE user_id = $1",
    [a.anita.userId],
  );
  await button(page, "Send invitation").click();
  await expect(dialog(page).getByRole("alert")).toHaveText(
    "You cannot invite people right now. Please contact Brightlane Studio.",
  );
  await expect(emailField(page)).toHaveAttribute("readonly", "");
  await expect(emailField(page)).toHaveValue(email);
  await expect(dialog(page).getByRole("button")).toHaveText(["Close"]);
  await shot(page, "S32", "invite-refused");
  expect(await invitationsOf(email)).toEqual([]);
  await Promise.all([page.waitForEvent("load"), button(page, "Close").click()]);
  await expect(page).toHaveURL(/\/home$/);
});

// State 18.
test("an invitation saved but not emailed is said, and Resend fixes it", async ({
  page,
}) => {
  const a = await agency();
  await standard(page, a);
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
    await button(page, "Invite a colleague").click();
    await emailField(page).fill(email);
    await button(page, "Send invitation").click();
    await expect(banner(page)).toHaveText(
      `The invitation was saved, but the email did not go out. Use Resend on ${email} to try again.`,
    );
    await expect(banner(page)).toHaveAttribute("role", "alert");
    await expect(rowOf(page, email)).toContainText("Email not sent");
    await shot(page, "S32", "mailfail");
  } finally {
    await query(`DROP FUNCTION ${name}() CASCADE`);
  }
  await resend(page, email).click();
  await expect(banner(page)).toHaveText(
    `Invitation sent again to ${email}. The earlier link no longer works.`,
  );
  await expect(rowOf(page, email)).not.toContainText("Email not sent");
});

// States 19, 20, 21.
test("Resend issues a new link and the old one stops working", async ({
  page,
  browser,
}) => {
  const a = await agency();
  const { nisha, tarun } = await standard(page, a);
  const first = address("first");
  await button(page, "Invite a colleague").click();
  await emailField(page).fill(first);
  await button(page, "Send invitation").click();
  await expect(banner(page)).toContainText(`Invitation sent to ${first}.`);
  const oldLink = await readLink(first);

  // State 21: nothing changes when it cannot be saved; the message is on the row.
  const restore = await breakServerCalls(page);
  await resend(page, nisha).click();
  await expect(rowOf(page, nisha).getByRole("alert")).toHaveText(
    "We could not resend this invitation. Nothing changed. Please try again.",
  );
  await expect(rowOf(page, tarun).getByRole("alert")).toHaveCount(0);
  await shot(page, "S32", "resend-failed");
  await restore();
  expect(await emailCount(nisha)).toBe(0);

  // State 19: only that row is busy.
  const release = await holdServerCalls(page);
  await resend(page, tarun).click();
  await expect(
    page.getByRole("button", { name: `Resending invitation to ${tarun}` }),
  ).toBeDisabled();
  await expect(cancel(page, tarun)).toBeDisabled();
  await expect(resend(page, nisha)).toBeEnabled();
  await shot(page, "S32", "resend-working");
  release();

  // State 20: an expired invitation comes back to normal.
  await expect(banner(page)).toHaveText(
    `Invitation sent again to ${tarun}. The earlier link no longer works.`,
  );
  await expect(banner(page)).toBeFocused();
  await expect(rowOf(page, tarun)).not.toContainText("Invitation expired");
  await expect(rowOf(page, tarun)).toContainText(
    `Expires ${localWeekdayDay(new Date(Date.now() + 7 * DAY))}.`,
  );
  await expect(rowOf(page, nisha).getByRole("alert")).toHaveCount(0);
  await shot(page, "S32", "resent");
  expect(await readLink(tarun)).toContain("/invite?token=");

  // The link in the earlier email no longer works; the new one does.
  await resend(page, first).click();
  await expect(banner(page)).toHaveText(
    `Invitation sent again to ${first}. The earlier link no longer works.`,
  );
  const newLink = await readLink(first, 2);
  expect(newLink).not.toBe(oldLink);
  const stranger = await visitor(browser);
  await stranger.goto(oldLink);
  await expect(
    heading(stranger, "This invitation is no longer valid"),
  ).toBeVisible();
  await stranger.goto(newLink);
  await expect(heading(stranger, "Join Brightlane Studio")).toBeVisible();
});

// States 22, 23, 24.
test("Cancel invite removes the row at once, with no question, and the link stops working", async ({
  page,
  browser,
}) => {
  const a = await agency();
  const { nisha, tarun } = await standard(page, a);
  const withLink = address("withlink");
  await button(page, "Invite a colleague").click();
  await emailField(page).fill(withLink);
  await button(page, "Send invitation").click();
  await expect(banner(page)).toContainText(`Invitation sent to ${withLink}.`);
  const link = await readLink(withLink);

  // State 23: the row stays, nothing changed.
  const restore = await breakServerCalls(page);
  await cancel(page, tarun).click();
  await expect(rowOf(page, tarun).getByRole("alert")).toHaveText(
    "We could not cancel this invitation. Nothing changed. Please try again.",
  );
  await expect(rowOf(page, tarun)).toBeVisible();
  await shot(page, "S32", "cancel-failed");
  await restore();
  expect(await invitationsOf(tarun)).toHaveLength(1);

  // State 22: gone at once.
  await cancel(page, tarun).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(banner(page)).toHaveText(`Invitation to ${tarun} cancelled.`);
  await expect(rowOf(page, tarun)).toHaveCount(0);
  await expect(sent(page).getByRole("heading", { level: 2 })).toHaveText(
    "Invitations you sent 2",
  );
  await shot(page, "S32", "cancelled");
  expect(await invitationsOf(tarun)).toEqual([]);
  await cancel(page, withLink).click();
  await expect(banner(page)).toHaveText(`Invitation to ${withLink} cancelled.`);
  const stranger = await visitor(browser);
  await stranger.goto(link);
  await expect(
    heading(stranger, "This invitation is no longer valid"),
  ).toBeVisible();

  // State 24: with the last one gone, the section goes.
  await cancel(page, nisha).click();
  await expect(banner(page)).toHaveText(`Invitation to ${nisha} cancelled.`);
  await expect(sent(page)).toHaveCount(0);
  await expect(page.getByText("Invitations you sent")).toHaveCount(0);
  await shot(page, "S32", "last-gone");
  await expect(button(page, "Invite a colleague")).toBeVisible();
});

// Not in the mockup: the invitation went (or was used) in another tab.
test("an invitation that is gone meanwhile is said, and the list catches up", async ({
  page,
}) => {
  const a = await agency();
  const { nisha, tarun } = await standard(page, a);
  await query("DELETE FROM invitations WHERE email = $1", [nisha]);
  await resend(page, nisha).click();
  await expect(banner(page)).toHaveText("That invitation is no longer waiting.");
  await expect(rowOf(page, nisha)).toHaveCount(0);
  await query("DELETE FROM invitations WHERE email = $1", [tarun]);
  await cancel(page, tarun).click();
  await expect(banner(page)).toHaveText("That invitation is no longer waiting.");
  await expect(sent(page)).toHaveCount(0);
});

// Acceptance criterion 2 on the server: someone else's invitation and company.
test("a client user cannot resend or cancel an invitation they did not send", async ({
  page,
}) => {
  const a = await agency();
  const { nisha } = await standard(page, a);
  const karans = address("karan.sent");
  const gitas = address("gita.sent");
  const staffs = address("staff.sent");
  await addInvitation(a, a.karan, a.acme, karans);
  await addInvitation(a, a.gita, a.greenleaf, gitas);
  await addInvitation(a, a.admin, a.acme, staffs);
  const hashes = () =>
    query<{ email: string; token_hash: string }>(
      "SELECT email, token_hash FROM invitations WHERE workspace_id = $1 ORDER BY email",
      [a.admin.workspaceId],
    );
  const before = await hashes();
  const replayResend = await captureCall(page, resend(page, nisha));
  const ids = await query<{ id: string }>(
    "SELECT id FROM invitations WHERE email = ANY($1)",
    [[karans, gitas, staffs]],
  );
  expect(ids).toHaveLength(3);
  for (const { id } of ids) {
    const reply = await replayResend(page.request, [a.anita.membershipId, id]);
    expect(await reply.text()).toContain('"status":"gone"');
  }
  // Another company's, a colleague's and staff's are all "gone" to the viewer.
  await page.reload();
  await expect(people(page)).toBeVisible();
  const replayCancel = await captureCall(page, cancel(page, nisha));
  for (const { id } of ids) {
    const reply = await replayCancel(page.request, [a.anita.membershipId, id]);
    expect(await reply.text()).toContain('"status":"gone"');
  }
  // Nothing of anyone else's was renewed or removed, and nobody was emailed.
  const after = await hashes();
  expect(after.filter((r) => r.email !== nisha)).toEqual(
    before.filter((r) => r.email !== nisha),
  );
  expect(after.map((r) => r.email)).toEqual(before.map((r) => r.email));
  for (const email of [karans, gitas, staffs]) {
    expect(await emailCount(email)).toBe(0);
  }
});

// A deactivated viewer cannot reach the page, even with a session in hand.
test("a deactivated client user cannot reach the page or invite", async ({
  page,
}) => {
  const a = await agency();
  await signIn(page, a.anita);
  await page.goto("/portal/people");
  await expect(people(page)).toBeVisible();
  await query(
    "UPDATE memberships SET deactivated_at = now() WHERE user_id = $1",
    [a.anita.userId],
  );
  await page.goto("/portal/people");
  await expect(page).toHaveURL(/\/sign-in/);
  expect(await page.content()).not.toContain("People at");
});
