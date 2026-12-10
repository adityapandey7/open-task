// What the screens show when the server cannot do what was asked.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import {
  createUser,
  query,
  readLink,
  sessionCount,
  type TestUser,
} from "./auth-db";
import { openAccount } from "./helpers";
import { saveScreenshot } from "./screenshot";

const heading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name });
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

async function openLink(page: Page, user: TestUser) {
  await page.goto("/sign-in");
  await page.getByLabel("Email address").fill(user.email);
  await button(page, "Email me a sign-in link").click();
  const link = await readLink(user.email);
  await page.goto(link);
  await expect(heading(page, "Finish signing in")).toBeVisible();
  return link;
}

/** Makes the database refuse to delete this user's sessions. */
async function refuseSessionDeletes(userId: string) {
  const name = `refuse_${randomUUID().replaceAll("-", "")}`;
  // Neither value can hold a quote: both are made here from UUIDs.
  await query(
    `CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql
     AS $$ BEGIN RAISE EXCEPTION 'refused for a test'; END $$`,
  );
  await query(
    `CREATE TRIGGER ${name} BEFORE DELETE ON sessions FOR EACH ROW
     WHEN (OLD.user_id = '${userId}') EXECUTE FUNCTION ${name}()`,
  );
  return () => query(`DROP FUNCTION ${name}() CASCADE`);
}

test("a failed sign-out says so, keeps the session and can be retried", async ({
  page,
}) => {
  const user = await createUser();
  await openLink(page, user);
  await button(page, "Sign in").click();
  await expect(heading(page, "My Work")).toBeVisible();
  await page.waitForLoadState("networkidle");
  const allow = await refuseSessionDeletes(user.userId);

  try {
    await openAccount(page);
    await button(page, "Sign out").click();

    await expect(page.locator("main").getByRole("alert")).toHaveText(
      "We could not sign you out. You are still signed in. Please try again.",
    );
    await expect(page.getByText("You have signed out.")).toHaveCount(0);
    await expect(page).toHaveURL("/home");
    expect(await sessionCount(user.userId)).toBe(1);
    await saveScreenshot(page, "S08", "sign-out-failed");
    await openAccount(page);
    await expect(button(page, "Sign out")).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
    // The cookie is kept too, so the user can try again.
    await page.reload();
    await expect(heading(page, "My Work")).toBeVisible();
    await page.waitForLoadState("networkidle");
  } finally {
    await allow();
  }

  await openAccount(page);
  await button(page, "Sign out").click();
  await expect(page.getByRole("status")).toHaveText("You have signed out.");
  expect(await sessionCount(user.userId)).toBe(0);
});

test("a link for a since-deactivated user is shown as expired", async ({
  page,
}) => {
  const user = await createUser();
  const link = await openLink(page, user);
  await query(
    "UPDATE memberships SET deactivated_at = now() WHERE user_id = $1",
    [user.userId],
  );

  // On the page that was already open...
  await button(page, "Sign in").click();
  await expect(heading(page, "This link has expired")).toBeVisible();
  // ...and on opening the link afresh.
  await page.goto(link);
  await expect(heading(page, "This link has expired")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Request a new link" }),
  ).toBeVisible();
  expect(await sessionCount(user.userId)).toBe(0);
  expect(
    (await page.context().cookies()).map((cookie) => cookie.name),
  ).not.toContain("authjs.session-token");
});
