import { expect, test, type Page, type Route } from "@playwright/test";
import {
  createUser,
  emailCount,
  newAddress,
  query,
  readLink,
  sessionCount,
  type TestUser,
} from "./auth-db";
import { saveScreenshot } from "./screenshot";

const heading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name });
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const emailField = (page: Page) => page.getByLabel("Email address");

const hasSessionCookie = async (page: Page) =>
  (await page.context().cookies()).some(
    (cookie) => cookie.name === "authjs.session-token",
  );

async function requestLink(page: Page, email: string) {
  await page.goto("/sign-in");
  await emailField(page).fill(email);
  await button(page, "Email me a sign-in link").click();
  await expect(heading(page, "Check your email")).toBeVisible();
}

async function signIn(page: Page, user: TestUser) {
  await requestLink(page, user.email);
  await page.goto(await readLink(user.email));
  await button(page, "Sign in").click();
  await expect(heading(page, "You are signed in")).toBeVisible();
}

/** Holds the next server function call until `release` is called. */
async function holdServerCalls(page: Page) {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  const handler = async (route: Route) => {
    if (route.request().method() === "POST") await released;
    await route.continue();
  };
  await page.route("**/*", handler);
  return release;
}

/** Makes server function calls fail, as a broken connection would. */
async function breakServerCalls(page: Page) {
  const handler = (route: Route) =>
    route.request().method() === "POST" ? route.abort() : route.continue();
  await page.route("**/*", handler);
  return () => page.unroute("**/*", handler);
}

async function expectNoSidewaysScroll(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
}

test("a registered user gets a session from a valid link", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  const user = await createUser();

  await page.goto("/sign-in");
  await expect(heading(page, "Sign in")).toBeVisible();
  await expect(
    page.getByText("We will email you a link to sign in. No password needed."),
  ).toBeVisible();
  await expect(emailField(page)).toHaveAttribute(
    "placeholder",
    "you@company.com",
  );
  await expectNoSidewaysScroll(page);
  await saveScreenshot(page, "S08");

  await emailField(page).fill(user.email);
  await button(page, "Email me a sign-in link").click();
  await expect(heading(page, "Check your email")).toBeVisible();
  await expect(
    page.getByText(
      `If ${user.email} can sign in to Open Task, a sign-in link is on its way.`,
    ),
  ).toBeVisible();
  await saveScreenshot(page, "S08", "check-email");

  const link = await readLink(user.email);
  // Opening the link, even repeatedly, must not use it.
  await page.request.get(link);
  await page.goto(link);
  await page.reload();
  await expect(heading(page, "Finish signing in")).toBeVisible();
  await expect(
    page.getByText(`You are signing in as ${user.email}.`),
  ).toBeVisible();
  expect(await hasSessionCookie(page)).toBe(false);
  expect(await sessionCount(user.userId)).toBe(0);
  await saveScreenshot(page, "S08", "confirm");

  // Note any heading that appears on the way, however briefly.
  await page.evaluate(() => {
    new MutationObserver(() => {
      const title = document.body.innerText;
      if (title.includes("already used")) sessionStorage.setItem("flash", "1");
    }).observe(document.body, { subtree: true, childList: true });
  });
  await button(page, "Sign in").click();

  await expect(page).toHaveURL("/home");
  await expect(heading(page, "You are signed in")).toBeVisible();
  await expect(page.getByText("Your work will appear here.")).toBeVisible();
  await expect(page.getByText("Priya Sharma")).toBeVisible();
  await expect(page.getByRole("banner").getByText(user.email)).toBeVisible();
  await expect(button(page, "Sign out")).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("flash"))).toBeNull();
  expect(await sessionCount(user.userId)).toBe(1);
  const cookie = (await page.context().cookies()).find(
    (c) => c.name === "authjs.session-token",
  );
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax" });
  await expectNoSidewaysScroll(page);
  await saveScreenshot(page, "S08", "signed-in");
  expect(errors).toEqual([]);
});

test("an expired link is refused and a new one can be requested", async ({
  page,
}) => {
  const user = await createUser();
  await requestLink(page, user.email);
  const link = await readLink(user.email);
  await query(
    `UPDATE verification_tokens SET expires = now() - interval '1 second'
     WHERE identifier = $1`,
    [user.email],
  );

  await page.goto(link);

  await expect(heading(page, "This link has expired")).toBeVisible();
  await expect(
    page.getByText(
      "Sign-in links work for 15 minutes. Request a new one to continue.",
    ),
  ).toBeVisible();
  await expect(button(page, "Sign in")).toHaveCount(0);
  expect(await sessionCount(user.userId)).toBe(0);
  await saveScreenshot(page, "S08", "expired");

  await page.getByRole("link", { name: "Request a new link" }).click();
  await expect(page).toHaveURL("/sign-in");
  await expect(emailField(page)).toBeVisible();
});

test("a used link is refused and a new one can be requested", async ({
  page,
  browser,
}) => {
  const user = await createUser();
  await requestLink(page, user.email);
  const link = await readLink(user.email);

  // A second browser opens the link before it is used.
  const other = await browser.newContext({
    viewport: page.viewportSize(),
    baseURL: test.info().project.use.baseURL,
  });
  const late = await other.newPage();
  await late.goto(link);
  await expect(heading(late, "Finish signing in")).toBeVisible();

  await page.goto(link);
  await button(page, "Sign in").click();
  await expect(heading(page, "You are signed in")).toBeVisible();

  // Pressing its button now is refused...
  await button(late, "Sign in").click();
  await expect(heading(late, "This link was already used")).toBeVisible();
  // ...and so is opening the link again.
  await late.goto(link);
  await expect(heading(late, "This link was already used")).toBeVisible();
  await expect(
    late.getByText(
      "Each sign-in link works only once. Request a new one to continue.",
    ),
  ).toBeVisible();
  expect(await hasSessionCookie(late)).toBe(false);
  expect(await sessionCount(user.userId)).toBe(1);
  await saveScreenshot(late, "S08", "used");

  await late.getByRole("link", { name: "Request a new link" }).click();
  await expect(emailField(late)).toBeVisible();
  await other.close();
});

test("after signing out, protected pages require sign-in", async ({ page }) => {
  const user = await createUser();
  await signIn(page, user);
  const stolen = await page.context().cookies();

  // Interactive first, so the click is not a plain form post.
  await page.waitForLoadState("networkidle");
  const release = await holdServerCalls(page);
  await button(page, "Sign out").click();
  const leaving = button(page, "Signing out...");
  await expect(leaving).toHaveAttribute("aria-disabled", "true");
  await saveScreenshot(page, "S08", "signing-out");
  release();

  await expect(page.getByRole("status")).toHaveText("You have signed out.");
  await expect(heading(page, "Sign in")).toBeVisible();
  expect(await hasSessionCookie(page)).toBe(false);
  expect(await sessionCount(user.userId)).toBe(0);
  await saveScreenshot(page, "S08", "signed-out");
  await page.unrouteAll();

  await page.goBack();
  // Wait for the redirect, or the next navigation can be interrupted by it.
  await expect(page).toHaveURL("/sign-in?notice=required");
  await expect(page.getByText(user.email)).toHaveCount(0);

  await page.goto("/home");
  await expect(page).toHaveURL("/sign-in?notice=required");

  // The old cookie is worth nothing: the session is gone on the server.
  await page.context().addCookies(stolen);
  await page.goto("/home");
  await expect(page).toHaveURL("/sign-in?notice=required");
});

test("a protected page sends a signed-out visitor to sign in", async ({
  page,
}) => {
  const response = await page.request.get("/home");
  expect(await response.text()).not.toContain("Your work will appear here.");

  await page.goto("/home");

  await expect(page).toHaveURL("/sign-in?notice=required");
  await expect(page.getByRole("status")).toHaveText(
    "Sign in to continue. You need to be signed in to see that page.",
  );
  await saveScreenshot(page, "S08", "protected");
});

test("a deactivated user is refused despite a live session", async ({
  page,
}) => {
  const user = await createUser();
  await signIn(page, user);

  await query(
    "UPDATE memberships SET deactivated_at = now() WHERE user_id = $1",
    [user.userId],
  );
  await page.goto("/home");

  await expect(page).toHaveURL("/sign-in?notice=required");
  await expect(page.getByText("Priya Sharma")).toHaveCount(0);
});

test("an unknown address sees the same screen and gets nothing", async ({
  page,
}) => {
  const known = await createUser();
  const unknown = newAddress();
  const screen = async (email: string) => {
    await requestLink(page, email);
    return (await page.locator("main").innerText()).replaceAll(email, "EMAIL");
  };

  const unknownScreen = await screen(unknown);
  const knownScreen = await screen(known.email);

  expect(unknownScreen).toBe(knownScreen);
  // The known user's email has arrived, so the unknown one would have too.
  await readLink(known.email);
  expect(await emailCount(unknown)).toBe(0);
  expect(
    await query("SELECT 1 FROM users WHERE email = $1", [unknown]),
  ).toEqual([]);
});

test("Auth.js's own endpoints are not exposed", async ({ request }) => {
  const email = newAddress();
  for (const path of ["csrf", "providers", "session", "signin", "signout"]) {
    expect((await request.get(`/api/auth/${path}`)).status()).toBe(404);
  }
  expect(
    (await request.get("/api/auth/callback/email?token=x&email=y")).status(),
  ).toBe(404);
  for (const path of ["signin/email", "callback/email", "signout"]) {
    const response = await request.post(`/api/auth/${path}`, {
      form: { email },
    });
    expect(response.status()).toBe(404);
  }
  expect(await emailCount(email)).toBe(0);
});

test("signing in ignores any requested destination", async ({ page }) => {
  const user = await createUser();
  await page.goto("/sign-in?callbackUrl=https://evil.example/");
  await emailField(page).fill(user.email);
  await button(page, "Email me a sign-in link").click();
  const link = await readLink(user.email);
  expect(link).not.toContain("evil.example");

  await page.goto(`${link}&callbackUrl=https://evil.example/`);
  await button(page, "Sign in").click();

  await expect(heading(page, "You are signed in")).toBeVisible();
  await expect(page).toHaveURL("/home");
});

test("a cross-site request cannot sign a user out", async ({
  page,
  baseURL,
}) => {
  const user = await createUser();
  await signIn(page, user);
  const signOut = (headers: Record<string, string>) =>
    page.request.post("/sign-out", { headers, maxRedirects: 0 });

  // page.request sends the session cookie, as a forged form post would try to.
  const forged: Record<string, string>[] = [
    { origin: "https://evil.example" },
    { origin: "null" },
    {},
  ];
  for (const headers of forged) {
    expect((await signOut(headers)).status()).toBe(403);
  }
  expect((await page.request.get("/sign-out")).status()).toBe(405);
  expect(await sessionCount(user.userId)).toBe(1);

  expect((await signOut({ origin: baseURL! })).status()).toBe(303);
  expect(await sessionCount(user.userId)).toBe(0);
});

test("another site cannot request or use a link through the app", async ({
  page,
  baseURL,
}) => {
  const user = await createUser();
  await page.goto("/sign-in");
  await emailField(page).fill(user.email);
  // Capture the real server function call without letting it through.
  const captured = page.waitForRequest((r) => r.method() === "POST");
  await breakServerCalls(page);
  await button(page, "Email me a sign-in link").click();
  const call = await captured;
  const headers = await call.allHeaders();
  delete headers["content-length"];
  const replay = (origin: string) =>
    page.request.post(call.url(), {
      headers: { ...headers, origin },
      data: call.postDataBuffer()!,
    });

  expect((await replay("https://evil.example")).ok()).toBe(false);
  expect(await emailCount(user.email)).toBe(0);

  // The same call from the app's own origin does work.
  expect((await replay(baseURL!)).ok()).toBe(true);
  await readLink(user.email);
});

test("the form explains a missing or incomplete address", async ({ page }) => {
  await page.goto("/sign-in");
  await expect(emailField(page)).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.keyboard.press("Tab");
  await expect(emailField(page)).toBeFocused();
  await expect(emailField(page)).toHaveCSS("outline-width", "3px");
  await saveScreenshot(page, "S08", "focus");

  await button(page, "Email me a sign-in link").click();
  // Next adds its own empty alert region, so look inside the page content.
  const alert = page.locator("main").getByRole("alert");
  await expect(alert).toHaveText("Enter your email address.");
  await expect(emailField(page)).toBeFocused();
  await expect(emailField(page)).toHaveAttribute("aria-invalid", "true");
  await saveScreenshot(page, "S08", "missing");

  await emailField(page).fill("priya@brightlane");
  await button(page, "Email me a sign-in link").click();
  await expect(alert).toHaveText(
    "Enter a full email address, like you@company.com.",
  );
  await expect(emailField(page)).toHaveValue("priya@brightlane");
  await expect(emailField(page)).toBeFocused();
  await saveScreenshot(page, "S08", "invalid");
});

test("sending shows progress, and a failure keeps the address", async ({
  page,
}) => {
  // An unregistered address: the failure wording must not depend on that.
  const email = newAddress();
  await page.goto("/sign-in");
  await emailField(page).fill(email);

  const release = await holdServerCalls(page);
  await button(page, "Email me a sign-in link").click();
  await expect(button(page, "Sending link...")).toBeDisabled();
  await expect(emailField(page)).toHaveAttribute("readonly", "");
  await saveScreenshot(page, "S08", "sending");
  release();
  await expect(heading(page, "Check your email")).toBeVisible();
  await page.unrouteAll();

  await page.getByRole("link", { name: "Use a different email" }).click();
  await expect(emailField(page)).toHaveValue("");

  await breakServerCalls(page);
  await emailField(page).fill(email);
  await button(page, "Email me a sign-in link").click();
  await expect(page.locator("main").getByRole("alert")).toHaveText(
    "We could not send the link. Something went wrong on our side. Please try again in a minute.",
  );
  await expect(emailField(page)).toHaveValue(email);
  await saveScreenshot(page, "S08", "send-failed");
});

test("the link can be sent again", async ({ page }) => {
  const user = await createUser();
  await requestLink(page, user.email);
  await readLink(user.email);

  await button(page, "Send the link again").click();

  await readLink(user.email, 2);
  await expect(heading(page, "Check your email")).toBeVisible();
});

test("a failed sign-in can be tried again with the same link", async ({
  page,
}) => {
  const user = await createUser();
  await requestLink(page, user.email);
  await page.goto(await readLink(user.email));

  const restore = await breakServerCalls(page);
  await button(page, "Sign in").click();
  await expect(page.locator("main").getByRole("alert")).toHaveText(
    "We could not sign you in. Please try again.",
  );
  await expect(
    page.getByRole("link", { name: "Request a new link" }),
  ).toBeVisible();
  await saveScreenshot(page, "S08", "confirm-failed");
  await restore();

  const release = await holdServerCalls(page);
  await button(page, "Try again").click();
  await expect(button(page, "Signing in...")).toBeDisabled();
  await saveScreenshot(page, "S08", "confirming");
  release();

  await expect(heading(page, "You are signed in")).toBeVisible();
});
