// Locators and ways to hold, break or replay what a page sends to the server.
import {
  expect,
  type APIRequestContext,
  type Locator,
  type Page,
  type Request,
  type Route,
} from "@playwright/test";

export const heading = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1, name });
export const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

/**
 * Accepts the privacy notice that someone who has just signed up or joined sees
 * before their first page (E11 S92). The page then goes on to where they were
 * headed, so the caller's next expectation is unchanged.
 */
export async function acceptPrivacyNotice(page: Page) {
  await expect(page).toHaveURL(/\/privacy\/accept/);
  await page.getByRole("checkbox", { name: /I have read the privacy notice/ }).check();
  await page.locator("main .pnfoot button.btn-primary").click();
}

export const menu = (page: Page) =>
  page.getByRole("dialog", { name: "Menu" });

// The breakpoint in globals.css.
export const isNarrow = (page: Page) => page.viewportSize()!.width <= 760;

/**
 * Where the shell shows who is signed in, with Sign out: the header, or on a
 * narrow screen the menu, which this opens.
 */
export async function openAccount(page: Page) {
  if (!isNarrow(page)) return page.getByRole("banner");
  if (!(await menu(page).isVisible())) await button(page, "Open menu").click();
  await expect(menu(page)).toBeVisible();
  return menu(page);
}

export const hasSessionCookie = async (page: Page) =>
  (await page.context().cookies()).some(
    (cookie) => cookie.name === "authjs.session-token",
  );

/** Holds the next server function call until `release` is called. */
export async function holdServerCalls(page: Page) {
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
export async function breakServerCalls(page: Page) {
  const handler = (route: Route) =>
    route.request().method() === "POST" ? route.abort() : route.continue();
  await page.route("**/*", handler);
  return () => page.unroute("**/*", handler);
}

/**
 * Presses a button and captures the server function call it makes, without
 * letting it through. The result sends that call again with other arguments.
 */
export async function captureCall(page: Page, press: string | Locator) {
  const isCall = (request: Request) =>
    request.method() === "POST" && "next-action" in request.headers();
  await page.route("**/*", (route) =>
    isCall(route.request()) ? route.abort() : route.continue(),
  );
  const captured = page.waitForRequest(isCall);
  await (typeof press === "string" ? button(page, press) : press).click();
  const call = await captured;
  const headers = await call.allHeaders();
  delete headers["content-length"];
  delete headers.cookie;
  await page.unrouteAll({ behavior: "ignoreErrors" });
  return (
    request: APIRequestContext,
    args: unknown[],
    override: Record<string, string> = {},
  ) =>
    request.post(call.url(), {
      headers: { ...headers, ...override },
      data: JSON.stringify(args),
    });
}

export async function expectNoSidewaysScroll(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
}
