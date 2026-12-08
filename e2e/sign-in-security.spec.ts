// Attacks on sign-in that go past what the screens show.
import { randomUUID } from "node:crypto";
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
  type Request,
} from "@playwright/test";
import {
  createUser,
  emailCount,
  newAddress,
  query,
  readLink,
  sessionCount,
  type TestUser,
} from "./auth-db";

/**
 * Presses a button and captures the server function call it makes, without
 * letting it through. The result sends that call again with other arguments.
 */
async function captureCall(page: Page, press: string) {
  const isCall = (request: Request) =>
    request.method() === "POST" && "next-action" in request.headers();
  await page.route("**/*", (route) =>
    isCall(route.request()) ? route.abort() : route.continue(),
  );
  const captured = page.waitForRequest(isCall);
  await page.getByRole("button", { name: press, exact: true }).click();
  const call = await captured;
  const headers = await call.allHeaders();
  delete headers["content-length"];
  delete headers.cookie;
  await page.unrouteAll({ behavior: "ignoreErrors" });
  return (request: APIRequestContext, args: unknown[]) =>
    request.post(call.url(), { headers, data: JSON.stringify(args) });
}

async function captureRequestLink(page: Page) {
  await page.goto("/sign-in");
  await page.getByLabel("Email address").fill(newAddress());
  return captureCall(page, "Email me a sign-in link");
}

async function signIn(page: Page, user: TestUser) {
  await page.goto("/sign-in");
  await page.getByLabel("Email address").fill(user.email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await page.goto(await readLink(user.email));
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "You are signed in" }),
  ).toBeVisible();
}

const userCount = async (email: string) =>
  (await query("SELECT 1 FROM users WHERE email = $1", [email])).length;

test("the response is identical for any kind of address", async ({
  page,
  request,
}) => {
  const deactivated = await createUser();
  await query(
    "UPDATE memberships SET deactivated_at = now() WHERE user_id = $1",
    [deactivated.userId],
  );
  const orphan = await createUser();
  await query("DELETE FROM memberships WHERE user_id = $1", [orphan.userId]);
  const unknown = newAddress();
  const known = await createUser();
  const send = await captureRequestLink(page);

  const answer = async (email: string) => {
    const response = await send(request, [email]);
    const headers = response.headers();
    delete headers.date;
    return {
      status: response.status(),
      headers,
      body: (await response.text()).replaceAll(email, "EMAIL"),
    };
  };

  // The known user goes last: once their email is there, any other would be.
  const refused = [];
  for (const email of [unknown, deactivated.email, orphan.email]) {
    refused.push(await answer(email));
  }
  const accepted = await answer(known.email);
  expect(accepted.status).toBe(200);
  expect(accepted.body).toContain('"status":"sent"');
  for (const other of refused) expect(other).toEqual(accepted);

  await readLink(known.email);
  for (const email of [unknown, deactivated.email, orphan.email]) {
    expect(await emailCount(email)).toBe(0);
    expect(
      await query("SELECT 1 FROM verification_tokens WHERE identifier = $1", [
        email,
      ]),
    ).toEqual([]);
  }
  expect(await userCount(unknown)).toBe(0);
});

test("a crafted address cannot add a recipient", async ({ page, request }) => {
  const victim = await createUser();
  const attacker = `attacker-${randomUUID().slice(0, 8)}@evil.example`;
  const send = await captureRequestLink(page);

  for (const address of [
    `${victim.email},${attacker}`,
    `${attacker},${victim.email}`,
    `${victim.email};${attacker}`,
    `${victim.email}\r\nBcc: ${attacker}`,
    `${victim.email}，${attacker}`,
    `Priya <${attacker}>`,
  ]) {
    const response = await send(request, [address]);
    expect(await response.text()).toContain('"status":"invalid"');
  }
  await send(request, [[victim.email, attacker]]);

  // A second argument is ignored, and a differently spelled address still goes
  // only to the stored one.
  await send(request, [`  ${victim.email.toUpperCase()}\n`, attacker]);

  await readLink(victim.email);
  expect(await emailCount(victim.email)).toBe(1);
  expect(
    await query(`SELECT 1 FROM outbound_emails WHERE "to" LIKE $1`, [
      `%${attacker}%`,
    ]),
  ).toEqual([]);
  expect(await userCount(attacker)).toBe(0);
});

test("simultaneous confirmations create one session", async ({
  page,
  playwright,
  baseURL,
}) => {
  const user = await createUser();
  await page.goto("/sign-in");
  await page.getByLabel("Email address").fill(user.email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  const link = await readLink(user.email);
  const token = new URL(link).searchParams.get("token")!;
  await page.goto(link);
  const confirm = await captureCall(page, "Sign in");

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
  expect(await sessionCount(user.userId)).toBe(1);
  await Promise.all(clients.map((client) => client.dispose()));
});

test("an expired session no longer opens protected pages", async ({
  page,
}) => {
  const user = await createUser();
  await signIn(page, user);

  await query(
    "UPDATE sessions SET expires = now() - interval '1 second' WHERE user_id = $1",
    [user.userId],
  );
  await page.goto("/home");

  await expect(page).toHaveURL("/sign-in?notice=required");
  await expect(page.getByText(user.email)).toHaveCount(0);
});

test("one user is never served another's page", async ({
  page,
  browser,
  baseURL,
}) => {
  const first = await createUser();
  const second = await createUser();
  const other = await browser.newContext({ baseURL });
  const otherPage = await other.newPage();
  await signIn(page, first);
  await signIn(otherPage, second);
  const anonymous = await browser.newContext({ baseURL });

  const visitors = [
    { context: page.context(), own: first },
    { context: other, own: second },
    { context: anonymous, own: null },
  ];
  // The document, then the payload that client-side navigation fetches.
  for (const headers of [{}, { rsc: "1" }] as Record<string, string>[]) {
    for (let round = 0; round < 3; round += 1) {
      await Promise.all(
        visitors.map(async ({ context, own }) => {
          const response = await context.request.get("/home", { headers });
          const body = await response.text();
          expect(response.headers()["cache-control"]).toContain("no-store");
          if (own) expect(body).toContain(own.email);
          for (const user of [first, second]) {
            if (user !== own) expect(body).not.toContain(user.email);
          }
        }),
      );
    }
  }
  await other.close();
  await anonymous.close();
});
