import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { TERMS_CHANGED, TERMS_MISSING, TERMS_VERSION } from "../src/lib/terms";
import { createUser, emailCount, newAddress, query, readLink } from "./auth-db";
import {
  acceptPrivacyNotice,
  breakServerCalls,
  button,
  captureCall,
  expectNoSidewaysScroll,
  hasSessionCookie,
  heading,
  holdServerCalls,
  openAccount,
} from "./helpers";
import { saveScreenshot } from "./screenshot";

const SUBMIT = "Email me a confirmation link";

const businessField = (page: Page) => page.getByLabel("Business name");
const nameField = (page: Page) => page.getByLabel("Your name");
const emailField = (page: Page) => page.getByLabel("Work email");
// Next adds its own empty alert region, so look inside the page content.
const alerts = (page: Page) => page.locator("main").getByRole("alert");

// Tests share the database, so each has its own address and business name.
const newDetails = () => ({
  businessName: `Brightlane Studio ${randomUUID().slice(0, 8)}`,
  name: "Priya Sharma",
  email: newAddress(),
});
type Details = ReturnType<typeof newDetails>;

const termsBox = (page: Page) =>
  page.getByRole("checkbox", { name: /^I agree to the Terms of use/ });
/** What the form sends for a ticked box (S102). */
const agreed = (details: Details) => ({ ...details, terms: String(TERMS_VERSION) });

async function fillText(page: Page, details: Details) {
  await businessField(page).fill(details.businessName);
  await nameField(page).fill(details.name);
  await emailField(page).fill(details.email);
}

async function fill(page: Page, details: Details) {
  await fillText(page, details);
  await termsBox(page).check();
}

async function requestSignUp(page: Page, details: Details) {
  await page.goto("/sign-up");
  await fill(page, details);
  await button(page, SUBMIT).click();
  await expect(heading(page, "Check your email")).toBeVisible();
}

/** Requests a sign-up and opens the emailed link. */
async function openLink(page: Page, details: Details) {
  await requestSignUp(page, details);
  const link = await readLink(details.email);
  await page.goto(link);
  await expect(heading(page, "Confirm your new workspace")).toBeVisible();
  return link;
}

/** What exists for this sign-up. */
async function stored({ email, businessName }: Details) {
  const count = async (sql: string, value: string) =>
    (await query(sql, [value])).length;
  return {
    users: await count("SELECT 1 FROM users WHERE email = $1", email),
    workspaces: await count(
      "SELECT 1 FROM workspaces WHERE name = $1",
      businessName,
    ),
    sessions: await count(
      `SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE u.email = $1`,
      email,
    ),
  };
}
const NOTHING = { users: 0, workspaces: 0, sessions: 0 };

const pending = async (email: string) =>
  (await query("SELECT 1 FROM sign_up_requests WHERE email = $1", [email]))
    .length;

const roles = (email: string) =>
  query(
    `SELECT m.role, w.name AS workspace FROM memberships m
     JOIN users u ON u.id = m.user_id
     JOIN workspaces w ON w.id = m.workspace_id
     WHERE u.email = $1`,
    [email],
  );

// Acceptance criterion 1.
test("a new person creates a workspace and is its Admin", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  const details = newDetails();

  await page.goto("/sign-in");
  await expect(page.getByText("New to Open Task?")).toBeVisible();
  await saveScreenshot(page, "S09", "sign-in-link");
  await page.getByRole("link", { name: "Create a workspace" }).click();

  await expect(page).toHaveURL("/sign-up");
  await expect(heading(page, "Create your workspace")).toBeVisible();
  await expect(
    page.getByText(
      "For your business and team. You will be its Admin. We will email you a link to confirm your address.",
    ),
  ).toBeVisible();
  await expect(emailField(page)).toHaveAttribute(
    "placeholder",
    "you@company.com",
  );
  await expect(page.getByText("Already have an account?")).toBeVisible();
  await expectNoSidewaysScroll(page);
  await saveScreenshot(page, "S09");

  await fill(page, details);
  await button(page, SUBMIT).click();

  await expect(heading(page, "Check your email")).toBeVisible();
  await expect(
    page.getByText(
      `We are sending an email to ${details.email}. Follow the steps in it to continue.`,
    ),
  ).toBeVisible();
  await expect(
    page.getByText("Confirmation links work once and expire in 15 minutes."),
  ).toBeVisible();
  await saveScreenshot(page, "S09", "check-email");

  const link = await readLink(details.email);
  expect(new URL(link).pathname).toBe("/sign-up/confirm");
  // Opening the link, even repeatedly, creates nothing.
  await page.request.get(link);
  await page.goto(link);
  await page.reload();
  await expect(heading(page, "Confirm your new workspace")).toBeVisible();
  await expect(page.locator("dl")).toHaveText(
    `Business name${details.businessName}Your name${details.name}Work email${details.email}`,
  );
  await expect(
    page.getByText(
      "Details wrong? Start again. Did not ask for this? Close this page and nothing will be created.",
    ),
  ).toBeVisible();
  expect(await stored(details)).toEqual(NOTHING);
  expect(await hasSessionCookie(page)).toBe(false);
  await expectNoSidewaysScroll(page);
  await saveScreenshot(page, "S09", "confirm");

  await button(page, "Create workspace").click();

  // The privacy notice comes first (E11 S92), then setup step 2, the template
  // picker (E09 S71), where a new Admin lands.
  await expect(heading(page, "Before you start: our privacy notice")).toBeVisible();
  await acceptPrivacyNotice(page);
  await expect(page).toHaveURL("/settings/templates?setup=1");
  await expect(heading(page, "Start from a template")).toBeVisible();
  const account = await openAccount(page);
  await expect(account.getByText(details.name)).toBeVisible();
  await expect(account.getByText(details.email)).toBeVisible();
  expect(await stored(details)).toEqual({
    users: 1,
    workspaces: 1,
    sessions: 1,
  });
  expect(await roles(details.email)).toEqual([
    { role: "ADMIN", workspace: details.businessName },
  ]);
  const cookie = (await page.context().cookies()).find(
    (c) => c.name === "authjs.session-token",
  );
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax" });
  await saveScreenshot(page, "S09", "success");
  expect(errors).toEqual([]);
});

// Acceptance criterion 2.
test("missing fields show errors and create nothing", async ({ page }) => {
  const email = newAddress();
  await page.goto("/sign-up");
  await page.waitForLoadState("networkidle");

  await button(page, SUBMIT).click();

  await expect(alerts(page)).toHaveText([
    "Enter your business name.",
    "Enter your name.",
    "Enter your email address.",
    TERMS_MISSING,
  ]);
  await expect(businessField(page)).toBeFocused();
  for (const field of [businessField, nameField, emailField]) {
    await expect(field(page)).toHaveAttribute("aria-invalid", "true");
  }
  await saveScreenshot(page, "S09", "missing");

  // With only the address filled in, focus goes to the first field still wrong.
  await emailField(page).fill(email);
  await businessField(page).fill("Brightlane Studio");
  await button(page, SUBMIT).click();
  await expect(alerts(page)).toHaveText(["Enter your name.", TERMS_MISSING]);
  await expect(nameField(page)).toBeFocused();
  await expect(emailField(page)).toHaveValue(email);

  expect(await pending(email)).toBe(0);
  expect(await emailCount(email)).toBe(0);
  expect(await query("SELECT 1 FROM users WHERE email = $1", [email])).toEqual(
    [],
  );
});

test("invalid values are explained and kept", async ({ page }) => {
  const long =
    "Brightlane Studio and Creative Services Private Limited, Brand, Web, Social and Performance Marketing Division";
  await page.goto("/sign-up");
  await page.waitForLoadState("networkidle");
  await businessField(page).fill(long);
  await nameField(page).fill("   ");
  await emailField(page).fill("priya@brightlane");

  await button(page, SUBMIT).click();

  await expect(alerts(page)).toHaveText([
    "Use 100 characters or fewer.",
    "Enter your name.",
    "Enter a full email address, like you@company.com.",
    TERMS_MISSING,
  ]);
  await expect(businessField(page)).toHaveValue(long);
  await expect(nameField(page)).toHaveValue("   ");
  await expect(emailField(page)).toHaveValue("priya@brightlane");
  await expectNoSidewaysScroll(page);
  await saveScreenshot(page, "S09", "invalid");
});

// S102 criterion 1.
test("the Terms box starts unticked, and its links open without signing in", async ({ page }) => {
  await page.goto("/sign-up");
  await page.waitForLoadState("networkidle");
  await expect(termsBox(page)).not.toBeChecked();
  await expectNoSidewaysScroll(page);
  await saveScreenshot(page, "S102");

  for (const [name, path, title] of [
    ["Terms of use", "/terms", "Terms of use"],
    ["Privacy notice", "/privacy", "Privacy notice"],
  ]) {
    const opened = page.waitForEvent("popup");
    await page.locator("main").getByRole("link", { name }).click();
    const tab = await opened;
    await expect(tab).toHaveURL(path);
    await expect(heading(tab, title)).toBeVisible();
    if (path === "/terms") {
      await expect(tab.locator("main")).toContainText(`Version ${TERMS_VERSION}`);
      await expectNoSidewaysScroll(tab);
      await saveScreenshot(tab, "S102", "terms");
    }
    await tab.close();
  }
  // Reading is not agreeing: the link is inside the box's label.
  await expect(termsBox(page)).not.toBeChecked();
});

// S102 criterion 2.
test("without agreeing to the Terms in force nothing is sent", async ({ page }) => {
  const details = newDetails();
  await page.goto("/sign-up");
  await page.waitForLoadState("networkidle");
  await fillText(page, details);
  await button(page, SUBMIT).click();
  await expect(alerts(page)).toHaveText([TERMS_MISSING]);
  await expect(termsBox(page)).toBeFocused();
  await expect(termsBox(page)).toHaveAttribute("aria-invalid", "true");
  await expect(termsBox(page)).toHaveAccessibleDescription(TERMS_MISSING);
  await saveScreenshot(page, "S102", "unticked");

  // The Terms change while the page is open. The versions swap places on the
  // way: the page's own is no longer in force on the server, the next one is.
  const [shown, next] = [TERMS_VERSION, TERMS_VERSION + 1].map(String);
  await page.route("**/sign-up", async (route) => {
    const body = route.request().method() === "POST" && route.request().postData();
    if (!body) return route.continue();
    const [input] = JSON.parse(body);
    const terms = input.terms === shown ? next : shown;
    const response = await route.fetch({ postData: JSON.stringify([{ ...input, terms }]) });
    const text = (await response.text()).replace(`"termsVersion":${shown}`, `"termsVersion":${next}`);
    await route.fulfill({ response, body: text });
  });
  await page.keyboard.press("Space");
  await expect(termsBox(page)).toBeChecked();
  await button(page, SUBMIT).click();
  await expect(alerts(page)).toHaveText([TERMS_CHANGED]);
  await expect(termsBox(page)).not.toBeChecked();
  await expect(termsBox(page)).toBeFocused();
  await expect(emailField(page)).toHaveValue(details.email);
  await saveScreenshot(page, "S102", "changed");
  expect(await pending(details.email)).toBe(0);
  expect(await emailCount(details.email)).toBe(0);

  await termsBox(page).check();
  await button(page, SUBMIT).click();
  await expect(heading(page, "Check your email")).toBeVisible();
});

// S102 criterion 3.
test("the new Admin's agreement is on record, from when the form was sent", async ({ page }) => {
  const details = newDetails();
  await openLink(page, details);
  const [request] = await query<{ created_at: Date }>(
    "SELECT created_at FROM sign_up_requests WHERE email = $1",
    [details.email],
  );
  const records = () =>
    query<{ version: number; action: string; recorded_at: Date }>(
      `SELECT c.version, c.action, c.recorded_at FROM consent_records c
       JOIN users u ON u.id = c.user_id WHERE u.email = $1 AND c.kind = 'TERMS'`,
      [details.email],
    );
  expect(await records()).toEqual([]);
  await button(page, "Create workspace").click();
  await expect(heading(page, "Before you start: our privacy notice")).toBeVisible();
  expect(await records()).toEqual([
    { version: TERMS_VERSION, action: "ACCEPTED", recorded_at: request.created_at },
  ]);
});

test("the server validates for itself", async ({ page, request, baseURL }) => {
  const details = agreed(newDetails());
  await page.goto("/sign-up");
  await fill(page, details);
  const send = await captureCall(page, SUBMIT);
  const answer = async (input: unknown) =>
    (await send(request, [input])).text();

  expect(await answer({ ...details, businessName: " ", name: "" })).toContain(
    '"businessName":"Enter your business name.","name":"Enter your name."',
  );
  expect(await answer({ ...details, name: "a".repeat(101) })).toContain(
    '"name":"Use 100 characters or fewer."',
  );
  // The box too: left out, made up, or ticked for other Terms (S102).
  for (const terms of [undefined, "", true, "yes"]) {
    expect(await answer({ ...details, terms })).toContain(TERMS_MISSING);
  }
  expect(await answer({ ...details, terms: String(TERMS_VERSION + 1) })).toContain(
    TERMS_CHANGED,
  );
  for (const input of [
    { ...details, businessName: "Bright\0lane" },
    { ...details, name: ["Priya"] },
    { ...details, email: { not: "" } },
    { name: details.name },
    null,
    "text",
  ]) {
    expect(await answer(input)).toContain('"status":"failed"');
  }
  // Another site cannot make the call at all.
  const forged = await send(request, [details], {
    origin: "https://evil.example",
  });
  expect(forged.ok()).toBe(false);
  expect(await pending(details.email)).toBe(0);
  expect(await emailCount(details.email)).toBe(0);

  // The same call, valid and from the app's own origin, does work.
  const accepted = await send(request, [details], { origin: baseURL! });
  expect(await accepted.text()).toContain('"status":"sent"');
  await readLink(details.email);
});

test("every kind of address gets the same answer, and its own email", async ({
  page,
  request,
}) => {
  const active = await createUser();
  const deactivated = await createUser();
  await query(
    "UPDATE memberships SET deactivated_at = now() WHERE user_id = $1",
    [deactivated.userId],
  );
  const orphan = await createUser();
  await query("DELETE FROM memberships WHERE user_id = $1", [orphan.userId]);
  const unknown = newAddress();
  const details = agreed(newDetails());
  await page.goto("/sign-up");
  await fill(page, details);
  const send = await captureCall(page, SUBMIT);

  const addresses = [unknown, orphan.email, active.email, deactivated.email];
  const answers = [];
  for (const email of addresses) {
    const response = await send(request, [{ ...details, email }]);
    const headers = response.headers();
    delete headers.date;
    answers.push({
      status: response.status(),
      headers,
      body: (await response.text()).replaceAll(email, "EMAIL"),
    });
  }
  expect(answers[0].status).toBe(200);
  expect(answers[0].body).toContain('"status":"sent"');
  for (const other of answers) expect(other).toEqual(answers[0]);

  const mail = async (email: string) => {
    await expect.poll(() => emailCount(email)).toBe(1);
    const [row] = await query<{ subject: string; body: string }>(
      `SELECT subject, body FROM outbound_emails WHERE "to" = $1`,
      [email],
    );
    // No email repeats what was typed into the form.
    expect(row.body).not.toContain(details.businessName);
    expect(row.body).not.toContain(details.name);
    return row;
  };
  for (const email of [unknown, orphan.email]) {
    expect((await mail(email)).subject).toBe(
      "Confirm your Open Task workspace",
    );
    expect(await pending(email)).toBe(1);
  }
  expect((await mail(active.email)).subject).toBe(
    "You already have an Open Task account",
  );
  expect((await mail(deactivated.email)).subject).toBe(
    "Your Open Task account is not active",
  );
  for (const email of [active.email, deactivated.email]) {
    expect((await mail(email)).body).not.toContain("token=");
    expect(await pending(email)).toBe(0);
  }
  expect((await stored({ ...details, email: unknown })).users).toBe(0);
});

test("submitting shows progress, and a failure keeps the values", async ({
  page,
}) => {
  const details = newDetails();
  await page.goto("/sign-up");
  await page.waitForLoadState("networkidle");
  await page.keyboard.press("Tab");
  await expect(businessField(page)).toBeFocused();
  await businessField(page).fill(details.businessName);
  await page.keyboard.press("Tab");
  await expect(nameField(page)).toBeFocused();
  await expect(nameField(page)).toHaveCSS("outline-width", "3px");
  await saveScreenshot(page, "S09", "focus");
  await fill(page, details);

  const release = await holdServerCalls(page);
  await button(page, SUBMIT).click();
  await expect(button(page, "Sending link...")).toBeDisabled();
  for (const field of [businessField, nameField, emailField]) {
    await expect(field(page)).toHaveAttribute("readonly", "");
  }
  await saveScreenshot(page, "S09", "submitting");
  release();
  await expect(heading(page, "Check your email")).toBeVisible();
  await page.unrouteAll();

  await page.getByRole("link", { name: "Change your details" }).click();
  for (const field of [businessField, nameField, emailField]) {
    await expect(field(page)).toHaveValue("");
  }

  await breakServerCalls(page);
  await fill(page, details);
  await button(page, SUBMIT).click();
  await expect(alerts(page)).toHaveText(
    "We could not send the link. Something went wrong on our side. Please try again in a minute.",
  );
  await expect(businessField(page)).toHaveValue(details.businessName);
  await expect(nameField(page)).toHaveValue(details.name);
  await expect(emailField(page)).toHaveValue(details.email);
  await saveScreenshot(page, "S09", "submit-failed");
});

test("the email can be sent again, and a failure returns the form", async ({
  page,
}) => {
  const details = newDetails();
  await requestSignUp(page, details);
  await readLink(details.email);

  const release = await holdServerCalls(page);
  await button(page, "Send the email again").click();
  await expect(button(page, "Sending...")).toBeDisabled();
  await saveScreenshot(page, "S09", "resending");
  release();

  await readLink(details.email, 2);
  await expect(button(page, "Send the email again")).toBeEnabled();
  await page.unrouteAll();

  await breakServerCalls(page);
  await button(page, "Send the email again").click();
  await expect(alerts(page)).toContainText("We could not send the link.");
  await expect(businessField(page)).toHaveValue(details.businessName);
  await expect(emailField(page)).toHaveValue(details.email);
});

test("a failed creation leaves nothing and can be retried", async ({
  page,
}) => {
  const details = newDetails();
  await openLink(page, details);

  // Fails the last step of creation, for this person only.
  const refuse = `refuse_${randomUUID().replaceAll("-", "")}`;
  await query(
    `CREATE FUNCTION ${refuse}() RETURNS trigger LANGUAGE plpgsql AS $$
     BEGIN
       IF EXISTS (SELECT 1 FROM users WHERE id = NEW.user_id
                  AND email = '${details.email}') THEN
         RAISE EXCEPTION 'refused for a test';
       END IF;
       RETURN NEW;
     END $$`,
  );
  await query(
    `CREATE TRIGGER ${refuse} BEFORE INSERT ON sessions
     FOR EACH ROW EXECUTE FUNCTION ${refuse}()`,
  );
  try {
    await button(page, "Create workspace").click();
    await expect(alerts(page)).toHaveText(
      "We could not create your workspace. Nothing was created. Please try again.",
    );
    await expect(page.getByRole("link", { name: "Start again" })).toBeVisible();
    expect(await stored(details)).toEqual(NOTHING);
    expect(await hasSessionCookie(page)).toBe(false);
    await saveScreenshot(page, "S09", "create-failed");
  } finally {
    await query(`DROP FUNCTION ${refuse}() CASCADE`);
  }

  const release = await holdServerCalls(page);
  await button(page, "Try again").click();
  await expect(button(page, "Creating workspace...")).toBeDisabled();
  await expect(page.getByRole("link", { name: "Start again" })).toHaveCount(0);
  await saveScreenshot(page, "S09", "creating");
  release();

  await acceptPrivacyNotice(page);
  await expect(heading(page, "Start from a template")).toBeVisible();
  expect(await roles(details.email)).toHaveLength(1);
});

test("an expired or unknown link is refused", async ({ page }) => {
  const details = newDetails();
  const link = await openLink(page, details);
  await query(
    `UPDATE sign_up_requests SET expires = now() - interval '1 second'
     WHERE email = $1`,
    [details.email],
  );

  // On the page that was already open...
  await button(page, "Create workspace").click();
  await expect(heading(page, "This link has expired")).toBeVisible();
  // ...for a link that matches nothing, and on opening this one afresh.
  await page.goto("/sign-up/confirm?token=nonsense");
  await expect(heading(page, "This link has expired")).toBeVisible();
  await page.goto(link);
  await expect(heading(page, "This link has expired")).toBeVisible();
  await expect(
    page.getByText(
      "Confirmation links work for 15 minutes. Start again to get a new one.",
    ),
  ).toBeVisible();
  await saveScreenshot(page, "S09", "expired");
  expect(await stored(details)).toEqual(NOTHING);

  await page.getByRole("link", { name: "Start again" }).click();
  await expect(page).toHaveURL("/sign-up");
  await expect(businessField(page)).toBeVisible();
});

test("a used link is refused and signs nobody in", async ({
  page,
  browser,
  baseURL,
}) => {
  const details = newDetails();
  const link = await openLink(page, details);
  const other = await browser.newContext({
    viewport: page.viewportSize(),
    baseURL,
  });
  const late = await other.newPage();
  await late.goto(link);
  await expect(heading(late, "Confirm your new workspace")).toBeVisible();

  await button(page, "Create workspace").click();
  await acceptPrivacyNotice(page);
  await expect(heading(page, "Start from a template")).toBeVisible();

  await button(late, "Create workspace").click();
  await expect(heading(late, "This link was already used")).toBeVisible();
  await late.goto(link);
  await expect(
    late.getByText(
      "Each confirmation link works only once. If your workspace was created, sign in to open it.",
    ),
  ).toBeVisible();
  await expect(late.getByRole("link", { name: "Start again" })).toBeVisible();
  expect(await hasSessionCookie(late)).toBe(false);
  expect(await stored(details)).toEqual({
    users: 1,
    workspaces: 1,
    sessions: 1,
  });
  await saveScreenshot(late, "S09", "used");

  await late.getByRole("link", { name: "Go to sign in" }).click();
  await expect(late.getByLabel("Email address")).toBeVisible();
  await other.close();
});

test("a second link cannot create a second workspace", async ({ page }) => {
  const details = newDetails();
  await requestSignUp(page, details);
  const first = await readLink(details.email);
  await button(page, "Send the email again").click();
  const second = await readLink(details.email, 2);
  expect(second).not.toBe(first);

  await page.goto(first);
  await button(page, "Create workspace").click();
  await acceptPrivacyNotice(page);
  await expect(heading(page, "Start from a template")).toBeVisible();
  await page.context().clearCookies();
  await page.goto(second);

  await expect(heading(page, "You already have an account")).toBeVisible();
  await expect(
    page.getByText(
      `${details.email} already belongs to a workspace, so no new one was created.`,
    ),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to sign in" })).toBeVisible();
  await expect(button(page, "Create workspace")).toHaveCount(0);
  expect(await roles(details.email)).toHaveLength(1);
  expect(await hasSessionCookie(page)).toBe(false);
  await saveScreenshot(page, "S09", "already-account");
});

test("simultaneous confirmations create one workspace", async ({
  page,
  playwright,
  baseURL,
}) => {
  const details = newDetails();
  const link = await openLink(page, details);
  const token = new URL(link).searchParams.get("token")!;
  const confirm = await captureCall(page, "Create workspace");

  // One context each, so that no attempt carries another's cookie.
  const clients = await Promise.all(
    Array.from({ length: 6 }, () => playwright.request.newContext({ baseURL })),
  );
  const responses = await Promise.all(
    clients.map((client) => confirm(client, [token])),
  );

  const signedIn = responses.filter((response) =>
    response.headers()["set-cookie"]?.includes("authjs.session-token="),
  );
  expect(signedIn).toHaveLength(1);
  for (const response of responses) {
    if (!signedIn.includes(response)) {
      expect(await response.text()).toContain('"used"');
    }
  }
  expect(await stored(details)).toEqual({
    users: 1,
    workspaces: 1,
    sessions: 1,
  });
  await Promise.all(clients.map((client) => client.dispose()));
});

test("someone signed in is offered their workspace, not the form", async ({
  page,
}) => {
  const details = newDetails();
  await openLink(page, details);
  await button(page, "Create workspace").click();
  await acceptPrivacyNotice(page);
  await expect(heading(page, "Start from a template")).toBeVisible();

  await page.goto("/sign-up");

  await expect(heading(page, "You already have a workspace")).toBeVisible();
  await expect(
    page.getByText(
      `You are signed in as ${details.email}. Each account belongs to one workspace.`,
    ),
  ).toBeVisible();
  await expect(
    page.getByText(
      "To create another workspace, sign out and use a different email address.",
    ),
  ).toBeVisible();
  await expect(businessField(page)).toHaveCount(0);
  await saveScreenshot(page, "S09", "signed-in-visitor");

  await page.getByRole("link", { name: "Go to your workspace" }).click();
  await expect(page).toHaveURL("/home");

  await page.goto("/sign-up");
  await page.waitForLoadState("networkidle");
  await button(page, "Sign out").click();
  await expect(page.getByRole("status")).toHaveText("You have signed out.");
  expect((await stored(details)).sessions).toBe(0);

  // The new Admin can come back by the ordinary sign-in.
  await page.getByLabel("Email address").fill(details.email);
  await button(page, "Email me a sign-in link").click();
  await page.goto(await readLink(details.email, 2));
  await button(page, "Sign in").click();
  await expect(heading(page, "My Work")).toBeVisible();
});

test("the new link on sign-in takes keyboard focus", async ({ page }) => {
  await page.goto("/sign-in?notice=signed-out");
  const link = page.getByRole("link", { name: "Create a workspace" });
  await expect(link).toBeVisible();
  await page.waitForLoadState("networkidle");

  for (let i = 0; i < 3; i += 1) await page.keyboard.press("Tab");

  await expect(link).toBeFocused();
  await expect(link).toHaveCSS("outline-width", "3px");
  await saveScreenshot(page, "S09", "sign-in-link-focus");
});

test("opening or calling from elsewhere cannot use a link", async ({
  page,
  request,
  baseURL,
}) => {
  const details = newDetails();
  const link = await openLink(page, details);
  const token = new URL(link).searchParams.get("token")!;
  const confirm = await captureCall(page, "Create workspace");

  for (const method of ["GET", "HEAD", "POST"]) {
    await request.fetch(link, { method });
  }
  // "null" is what a sandboxed frame or an opaque redirect sends.
  for (const origin of ["https://evil.example", "null"]) {
    const response = await confirm(request, [token], { origin });
    expect(response.ok()).toBe(false);
    expect(response.headers()["set-cookie"]).toBeUndefined();
  }
  expect(await stored(details)).toEqual(NOTHING);

  // The link is still good from the app's own origin.
  const accepted = await confirm(request, [token], { origin: baseURL! });
  expect(accepted.headers()["set-cookie"]).toContain("authjs.session-token=");
});
