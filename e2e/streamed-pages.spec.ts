// The wait that every e2e test gets when it opens a page (tests/support/playwright-test.ts).
import { expect, test } from "@playwright/test";

// A page as React leaves it just after loading: what was streamed waits, hidden,
// and takes its place a moment later.
const PAGE = `<!doctype html><title>Streamed</title>
<main><p>Hello</p></main><div hidden id="S:1"><p>Hello</p></div>
<script>addEventListener("load", () => setTimeout(() => document.getElementById("S:1").remove(), 700))</script>`;

test("opening and reloading a page waits until its streamed copy is gone", async ({ page, browser }) => {
  // Also in a context that the test opened itself.
  const other = await (await browser.newContext()).newPage();
  for (const tab of [page, other]) {
    await tab.route("**/streamed", (route) =>
      route.fulfill({ contentType: "text/html", body: PAGE }),
    );
    await tab.goto("http://127.0.0.1/streamed");
    expect(await tab.getByText("Hello").count()).toBe(1);
    await tab.reload();
    expect(await tab.getByText("Hello").count()).toBe(1);
  }
  await other.context().close();
});
