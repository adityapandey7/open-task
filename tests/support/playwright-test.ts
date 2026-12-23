// What "@playwright/test" is inside e2e/ (see e2e/tsconfig.json): Playwright, with
// one difference. Opening or reloading a page also waits until React has put
// everything that was streamed in its place.
//
// React first collects what is streamed in <div hidden id="S:…"> and may move it up
// to 2.3 seconds after the page has loaded. For a moment the page can then hold the
// same text twice. Nobody sees the second copy, but a locator finds it and fails
// with "strict mode violation", now and then and in any test.
import { test as base, type Page } from "@playwright/test";

export * from "@playwright/test";

/** Longer than React waits. */
const LIMIT_MS = 4_000;

async function streamedInPlace(page: Page) {
  await page
    .waitForFunction(() => !document.querySelector('div[hidden][id^="S:"]'), undefined, {
      timeout: LIMIT_MS,
    })
    // Not this helper's to judge: a page that was closed, went on to another
    // address or never settles is for the test itself to report.
    .catch(() => {});
}

/** Whether the caller asked to go on before the page has loaded, to see it loading. */
const early = (options?: { waitUntil?: string }) =>
  options?.waitUntil === "commit" || options?.waitUntil === "domcontentloaded";

export const test = base.extend<object, { waitForStreamedPages: void }>({
  // On the class and not on the `page` fixture: many tests open more pages, in
  // contexts of their own.
  waitForStreamedPages: [
    async ({ browser }, use) => {
      const probe = await browser.newPage();
      const pages = Object.getPrototypeOf(probe) as Page;
      await probe.close();
      const { goto, reload } = pages;
      pages.goto = async function (this: Page, url, options) {
        const response = await goto.call(this, url, options);
        if (!early(options)) await streamedInPlace(this);
        return response;
      };
      pages.reload = async function (this: Page, options) {
        const response = await reload.call(this, options);
        if (!early(options)) await streamedInPlace(this);
        return response;
      };
      await use();
      Object.assign(pages, { goto, reload });
    },
    { scope: "worker", auto: true },
  ],
});
