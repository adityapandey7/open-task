// S10: attempts to get past the shell's server-side checks.
import { expect, test, type Page } from "@playwright/test";
import { createSession, createUser, query, type TestUser } from "./auth-db";
import { button, heading, isNarrow, menu, openAccount } from "./helpers";

const DENIED = "You do not have access to this page";
const PEOPLE_TEXT = "Your team and guests, and what each can do.";
const SETTINGS_TEXT = "Names, categories and order of task statuses.";

async function signInAs(page: Page, user: TestUser) {
  await page
    .context()
    .addCookies([
      await createSession(user.userId, test.info().project.use.baseURL!),
    ]);
}

async function enter(page: Page, role: string, workspaceName: string) {
  const user = await createUser({ role, workspaceName });
  await signInAs(page, user);
  return user;
}

/** Client-side navigation, as a user would do it. */
async function go(page: Page, name: string) {
  if (isNarrow(page)) await openAccount(page);
  await page
    .getByRole("navigation", { name: "Main", exact: true })
    .getByRole("link", { name })
    .click();
}

test("no request shape gets a forbidden page's content", async ({ page }) => {
  await enter(page, "GUEST", "Probe Co");
  const prefetch = { rsc: "1", "next-router-prefetch": "1" };
  const shapes: Record<string, string>[] = [
    {},
    { rsc: "1" },
    prefetch,
    { rsc: "1", "next-router-prefetch": "2" },
    ...["/_tree", "/_full", "/_head", "/_index"].map((segment) => ({
      ...prefetch,
      "next-router-segment-prefetch": segment,
    })),
    // A client claiming to hold everything above the page already.
    {
      rsc: "1",
      "next-router-state-tree": encodeURIComponent(
        JSON.stringify([
          "",
          {
            children: [
              "(app)",
              {
                children: [
                  "people",
                  { children: ["__PAGE__", {}, null, "refetch"] },
                ],
              },
            ],
          },
          null,
          null,
          4,
        ]),
      ),
    },
    { "next-resume": "1" },
    { "x-middleware-subrequest": "middleware:middleware:middleware" },
  ];
  const paths = [
    "/people",
    "/settings",
    "/people/",
    "/%70eople",
    "/People",
    "//people",
    "/people.rsc",
    "/people.segments/_full.segment.rsc",
    "/home/../people",
  ];
  const base = test.info().project.use.baseURL!;
  const leaks: string[] = [];
  for (const path of paths) {
    for (const headers of shapes) {
      for (const method of ["GET", "HEAD", "POST"]) {
        const response = await page.request.fetch(base + path, {
          method,
          headers,
        });
        const body = await response.text();
        if (body.includes(PEOPLE_TEXT) || body.includes(SETTINGS_TEXT)) {
          leaks.push(`${method} ${path} ${JSON.stringify(headers)}`);
        }
      }
    }
  }
  expect(leaks).toEqual([]);
});

test("signed-in pages are never cacheable by anyone else", async ({ page }) => {
  await enter(page, "ADMIN", "Probe Co");
  for (const path of ["/home", "/people", "/no/such/page"]) {
    for (const headers of [{}, { rsc: "1" }] as Record<string, string>[]) {
      const response = await page.request.get(path, { headers });
      expect(response.headers()["cache-control"], path).toContain("no-store");
    }
  }
});

for (const [label, sql] of [
  [
    "deactivated",
    "UPDATE memberships SET deactivated_at = now() WHERE user_id = $1",
  ],
  ["removed", "DELETE FROM memberships WHERE user_id = $1"],
  [
    "expired",
    "UPDATE sessions SET expires = now() - interval '1 minute' WHERE user_id = $1",
  ],
]) {
  test(`a ${label} user gets nothing more from the server`, async ({
    page,
  }) => {
    const user = await enter(page, "ADMIN", "Secret Workspace");
    await page.goto("/home");
    await go(page, "Tasks");
    await expect(
      page.getByText("Create the first task and give it an owner."),
    ).toBeVisible();
    await go(page, "My Work");
    await expect(
      page.getByText("Your tasks due today, overdue, and in the next 7 days."),
    ).toBeVisible();
    await page.waitForLoadState("networkidle");
    await query(sql, [user.userId]);

    for (const path of ["/home", "/people", "/no/such/page"]) {
      for (const headers of [
        {},
        { rsc: "1" },
        { rsc: "1", "next-router-prefetch": "1" },
      ] as Record<string, string>[]) {
        const body = await (await page.request.get(path, { headers })).text();
        for (const secret of ["Secret Workspace", user.email, PEOPLE_TEXT]) {
          expect(body.includes(secret), `${path} ${secret}`).toBe(false);
        }
      }
    }
    // A page already visited is asked for again.
    await go(page, "Tasks");
    await expect(page).toHaveURL("/sign-in?notice=required");
    await expect(heading(page, "Sign in")).toBeVisible();
  });
}

// The redirect there is client-side, which would keep the signed-in screens in
// the document for Back to restore: sign-in loads itself afresh.
for (const [label, sql] of [
  ["the session is deleted", "DELETE FROM sessions WHERE user_id = $1"],
  [
    "the session expires",
    "UPDATE sessions SET expires = now() - interval '1 minute' WHERE user_id = $1",
  ],
  [
    "the user is deactivated",
    "UPDATE memberships SET deactivated_at = now() WHERE user_id = $1",
  ],
]) {
  test(`Back does not restore the shell after ${label}`, async ({ page }) => {
    const user = await enter(page, "ADMIN", "Secret Workspace");
    await page.goto("/home");
    await go(page, "Projects");
    await expect(heading(page, "Projects")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await query(sql, [user.userId]);
    const reloaded = page.waitForEvent("load");
    await go(page, "Tasks");
    await reloaded;
    await expect(heading(page, "Sign in")).toBeVisible();

    for (let step = 0; step < 2; step++) {
      await page.goBack();

      await expect(page).toHaveURL("/sign-in?notice=required");
      await expect(heading(page, "Sign in")).toBeVisible();
      await expect(page.getByText("Secret Workspace")).toHaveCount(0);
      await expect(page.getByText(user.email)).toHaveCount(0);
    }
  });
}

test("a session that changes hands replaces the whole shell", async ({
  page,
}) => {
  const first = await enter(page, "ADMIN", "First Workspace");
  await page.goto("/home");
  await go(page, "Tasks");
  await expect(heading(page, "Tasks")).toBeVisible();
  await page.waitForLoadState("networkidle");
  // As signing in as someone else in another tab would.
  const second = await enter(page, "MEMBER", "Second Workspace");

  await go(page, "Projects");

  await expect(page.getByRole("banner")).toContainText("Second Workspace");
  await expect(heading(page, "Projects")).toBeVisible();
  await expect(page.getByText("First Workspace")).toHaveCount(0);
  const account = await openAccount(page);
  await expect(account.getByText(second.email)).toBeVisible();
  await expect(page.getByText(first.email)).toHaveCount(0);
});

test("a page already seen is refused after the role is reduced", async ({
  page,
}) => {
  const user = await enter(page, "ADMIN", "Probe Co");
  await page.goto("/home");
  await go(page, "People");
  await expect(page.getByText(PEOPLE_TEXT)).toBeVisible();
  await go(page, "My Work");
  await expect(
    page.getByText("Your tasks due today, overdue, and in the next 7 days."),
  ).toBeVisible();
  await page.waitForLoadState("networkidle");
  await query("UPDATE memberships SET role = 'GUEST' WHERE user_id = $1", [
    user.userId,
  ]);

  await go(page, "People");

  await expect(heading(page, DENIED)).toBeVisible();
  await expect(page.getByText(PEOPLE_TEXT)).toBeHidden();
});

test("after sign-out, Back and the next user see nothing of the last", async ({
  page,
}) => {
  const first = await enter(page, "ADMIN", "First Workspace");
  await page.goto("/home");
  await go(page, "People");
  await expect(page.getByText(PEOPLE_TEXT)).toBeVisible();
  await openAccount(page);
  await button(page, "Sign out").click();
  await expect(page).toHaveURL("/sign-in?notice=signed-out");

  await page.goBack();

  await expect(page).toHaveURL("/sign-in?notice=required");
  await expect(page.getByText(first.email)).toHaveCount(0);
  await expect(page.getByText("First Workspace")).toHaveCount(0);

  await enter(page, "GUEST", "Second Workspace");
  await page.goto("/home");
  await expect(page.getByRole("banner")).toContainText("Second Workspace");
  expect(await page.content()).not.toContain(first.email);
  expect(await page.content()).not.toContain("First Workspace");
});

test("the menu works by keyboard, with history and on a short screen", async ({
  page,
}) => {
  test.skip(test.info().project.name !== "mobile", "The menu is for 390px.");
  await enter(page, "ADMIN", "Probe Co");
  await page.goto("/home");
  const opener = button(page, "Open menu");
  await expect(opener).toBeEnabled();
  await opener.focus();
  await page.keyboard.press("Space");
  await expect(button(page, "Close menu")).toBeFocused();

  // Focus never reaches the page behind. (Body stands for the browser's own UI.)
  for (let step = 0; step < 18; step++) {
    await page.keyboard.press(step < 12 ? "Tab" : "Shift+Tab");
    expect(
      await page.evaluate(() => {
        const element = document.activeElement!;
        return element === document.body || !!element.closest("dialog");
      }),
    ).toBe(true);
  }

  // Choosing the page already shown still closes the menu.
  await menu(page).getByRole("link", { name: "My Work" }).focus();
  await page.keyboard.press("Enter");
  await expect(menu(page)).toHaveCount(0);
  await expect(opener).toBeFocused();

  await page.keyboard.press("Enter");
  await menu(page).getByRole("link", { name: "Tasks" }).focus();
  await page.keyboard.press("Enter");
  await expect(heading(page, "Tasks")).toBeVisible();
  await expect(menu(page)).toHaveCount(0);
  await expect(opener).toBeFocused();

  await opener.click();
  await page.goBack();
  await expect(heading(page, "My Work")).toBeVisible();
  // My Work now holds closed filter and group sheets (S52); none may be open.
  await expect(page.locator("dialog[open]")).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 320 });
  await opener.click();
  await button(page, "Sign out").scrollIntoViewIfNeeded();
  await expect(button(page, "Sign out")).toBeInViewport();
});
