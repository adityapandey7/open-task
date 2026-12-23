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
 * Opens `path` as it looks until the streamed part that has `markup` arrives, with
 * that part's placeholder still in place. The page is not alive: its scripts are
 * not loaded, as they would ask for the rest.
 */
export async function openBefore(page: Page, path: string, markup: string) {
  await page.route("**/_next/static/**/*.js", (route) => route.abort());
  await page.route(`**${path}`, async (route) => {
    const response = await route.fetch();
    const html = await response.text();
    const part = html.lastIndexOf('<div hidden id="S:', html.lastIndexOf(markup));
    const id = /id="S:([^"]+)"/.exec(html.slice(part))![1];
    const held = html.replace(`$RC("B:${id}","S:${id}")`, "");
    expect(held.length).toBeLessThan(html.length);
    await route.fulfill({ response, body: held });
  });
  await page.goto(path);
}

/**
 * Presses a button and captures the server function call it makes, without
 * letting it through. The result sends that call again with other arguments.
 * On a page that also reads from the server by itself, `carrying` says which call
 * is meant: one of its arguments, such as an id that no other call sends.
 */
export async function captureCall(page: Page, press: string | Locator, carrying = "") {
  const isCall = (request: Request) =>
    request.method() === "POST" &&
    "next-action" in request.headers() &&
    (request.postData() ?? "").includes(carrying);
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

/** The heights of the rows on screen, lowest first. */
export const heights = async (rows: Locator): Promise<number[]> =>
  (
    await rows.evaluateAll((all) =>
      all.map((row) => row.getBoundingClientRect().height),
    )
  ).sort((a, b) => a - b);

/** Skeleton rows are as high as real ones, which may wrap: no lower, no higher. */
export function expectRealHeights(skeleton: number[], real: number[]) {
  expect(skeleton.length).toBeGreaterThan(0);
  expect(skeleton[0]).toBeGreaterThanOrEqual(real[0] - 2);
  expect(skeleton.at(-1)!).toBeLessThanOrEqual(real.at(-1)! + 2);
}

/** An inline piece of text, such as a date in a sentence, is not split over lines. */
export async function expectOnOneLine(text: Locator) {
  await expect(text).toBeVisible();
  expect(await text.evaluate((element) => element.getClientRects().length)).toBe(1);
}

/** A file row (.xp-file): on a phone its size is on a line of its own under the name. */
export async function expectSizeLine(page: Page, file: Locator) {
  const [icon, name, size, button] = await Promise.all(
    [".xp-ic", ".xp-fn", ".xp-muted", ".btn"].map(
      async (part) => (await file.locator(part).boundingBox())!,
    ),
  );
  // The icon stays beside the name at every width.
  expect(name.x).toBeGreaterThanOrEqual(icon.x + icon.width);
  if (page.viewportSize()!.width > 640) {
    expect(size.x).toBeGreaterThanOrEqual(name.x + name.width);
    return;
  }
  expect(icon.y).toBeLessThan(name.y + name.height);
  expect(size.y).toBeGreaterThanOrEqual(name.y + name.height);
  expect(button.y).toBeGreaterThanOrEqual(size.y + size.height);
}

export async function expectNoSidewaysScroll(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0);
}
