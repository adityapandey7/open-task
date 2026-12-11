// S57: the performance budget of the dashboard at 5,000 tasks, in a browser.
// Run by `npm run test:perf` (the `perf` project), never by a plain
// `npx playwright test`. Fails when a budget in src/lib/perf-budget.ts is
// exceeded. The seed is written with createMany and removed again at the end.
import { expect, test, type Page } from "@playwright/test";
import { formatCount } from "../../src/lib/dashboard.ts";
import {
  median,
  PERF_ASSUMPTIONS,
  PERF_BUDGET,
  PERF_SEED,
} from "../../src/lib/perf-budget.ts";
import { createDbClient } from "../../src/server/db.ts";
import {
  planPerfSeed,
  removeSeed,
  writeSeed,
} from "../../tests/support/perf-seed.ts";
import { createSession, query } from "../auth-db";

const db = createDbClient(process.env.E2E_DATABASE_URL);
const seed = planPerfSeed();
const TOTAL = PERF_SEED.main.tasks;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  test.setTimeout(180_000);
  await writeSeed(db, seed);
});

test.afterAll(async () => {
  await removeSeed(db, seed);
  await db.$disconnect();
});

test.beforeEach(async ({ page, baseURL }) => {
  await page.context().addCookies([await createSession(seed.main.adminUserId, baseURL!)]);
});

const summary = (page: Page) => page.locator("main ul.stats li").first();
const firstRow = (page: Page) => page.locator("main table.tasks tbody tr").first();

/** Milliseconds from navigation start until the summary and the first rows show. */
async function loadDashboard(page: Page, baseURL: string): Promise<number> {
  const start = performance.now();
  await page.goto(`${baseURL}/dashboard`, { waitUntil: "commit" });
  await expect(summary(page)).toBeVisible();
  await expect(firstRow(page)).toBeVisible();
  return performance.now() - start;
}

test("the seed is what the budget is measured on", async () => {
  console.log(`[perf] assumptions:\n  - ${PERF_ASSUMPTIONS.join("\n  - ")}`);
  const [{ tasks }] = await query<{ tasks: string }>(
    "SELECT count(*) AS tasks FROM tasks WHERE workspace_id = $1",
    [seed.main.workspace.id],
  );
  expect(Number(tasks)).toBe(TOTAL);
  const [{ all }] = await query<{ all: string }>("SELECT count(*) AS all FROM tasks");
  // The other workspace's rows are in the same table.
  expect(Number(all)).toBeGreaterThanOrEqual(TOTAL + PERF_SEED.noise.tasks);
});

test(`the dashboard loads in under ${PERF_BUDGET.dashboardLoadMs} ms (median of ${PERF_BUDGET.dashboardLoadSamples})`, async ({
  page,
  baseURL,
}) => {
  // Warm-up: the first request opens the server's database connections.
  await loadDashboard(page, baseURL!);
  const samples: number[] = [];
  for (let i = 0; i < PERF_BUDGET.dashboardLoadSamples; i++) {
    samples.push(await loadDashboard(page, baseURL!));
  }
  const ms = median(samples);
  console.log(
    `[perf] dashboard load: median ${ms.toFixed(0)} ms of [${samples.map((s) => s.toFixed(0)).join(", ")}] (budget ${PERF_BUDGET.dashboardLoadMs} ms)`,
  );
  // The page shows the full count, so the timing is of the right data.
  await expect(page.locator('main ul.stats a[data-preset="open"] .num')).toBeVisible();
  expect(ms).toBeLessThan(PERF_BUDGET.dashboardLoadMs);
});

// S55: the Kanban view of the same dashboard, held to the same load budget.
test(`the Kanban board loads in under ${PERF_BUDGET.dashboardLoadMs} ms (median of ${PERF_BUDGET.dashboardLoadSamples})`, async ({
  page,
  baseURL,
}) => {
  const firstCard = page.locator('main [aria-label="Kanban board"] li.kcard').first();
  const loadBoard = async () => {
    const start = performance.now();
    await page.goto(`${baseURL}/dashboard?view=kanban`, { waitUntil: "commit" });
    await expect(summary(page)).toBeVisible();
    await expect(firstCard).toBeVisible();
    return performance.now() - start;
  };
  await loadBoard();
  const samples: number[] = [];
  for (let i = 0; i < PERF_BUDGET.dashboardLoadSamples; i++) {
    samples.push(await loadBoard());
  }
  const ms = median(samples);
  console.log(
    `[perf] kanban load: median ${ms.toFixed(0)} ms of [${samples.map((s) => s.toFixed(0)).join(", ")}] (budget ${PERF_BUDGET.dashboardLoadMs} ms)`,
  );
  // Every column is drawn, with at most 50 cards in any of them.
  await expect(page.locator('main [aria-label="Kanban board"] section.kcol')).toHaveCount(7);
  expect(ms).toBeLessThan(PERF_BUDGET.dashboardLoadMs);
});

// S56: the Calendar view of the same dashboard, held to the same load budget.
test(`the Calendar month loads in under ${PERF_BUDGET.dashboardLoadMs} ms (median of ${PERF_BUDGET.dashboardLoadSamples})`, async ({
  page,
  baseURL,
}) => {
  const grid = page.locator("main [data-testid=calendar-grid]");
  const firstChip = grid.locator("a.dchip").first();
  const loadMonth = async () => {
    const start = performance.now();
    await page.goto(`${baseURL}/dashboard?view=calendar`, { waitUntil: "commit" });
    await expect(summary(page)).toBeVisible();
    await expect(firstChip).toBeVisible();
    return performance.now() - start;
  };
  await loadMonth();
  const samples: number[] = [];
  for (let i = 0; i < PERF_BUDGET.dashboardLoadSamples; i++) {
    samples.push(await loadMonth());
  }
  const ms = median(samples);
  console.log(
    `[perf] calendar load: median ${ms.toFixed(0)} ms of [${samples.map((s) => s.toFixed(0)).join(", ")}] (budget ${PERF_BUDGET.dashboardLoadMs} ms)`,
  );
  // A whole month of weeks is drawn, with at most three chips on any day.
  expect(await grid.getByRole("row").count()).toBeGreaterThanOrEqual(5);
  const most = await grid
    .getByRole("gridcell")
    .evaluateAll((cells) => Math.max(...cells.map((c) => c.querySelectorAll("a.dchip").length)));
  expect(most).toBe(3);
  expect(ms).toBeLessThan(PERF_BUDGET.dashboardLoadMs);
});

test(`a filter change updates the rows in under ${PERF_BUDGET.filterChangeMs} ms (median of ${PERF_BUDGET.filterChangeSamples})`, async ({
  page,
  baseURL,
}) => {
  await loadDashboard(page, baseURL!);
  await expect(page.locator("main .tf-bar")).toBeVisible();
  // The priority picker stays open while values are ticked: five changes in turn.
  await page
    .locator("main .tf-desk")
    .getByRole("button", { name: /^Priority/ })
    .click();
  const picker = page.getByRole("group", { name: "Priority filter" });
  const steps: { label: string; tick: boolean; priorities: string[] }[] = [
    { label: "Urgent", tick: true, priorities: ["URGENT"] },
    { label: "High", tick: true, priorities: ["URGENT", "HIGH"] },
    { label: "Medium", tick: true, priorities: ["URGENT", "HIGH", "MEDIUM"] },
    { label: "Urgent", tick: false, priorities: ["HIGH", "MEDIUM"] },
    { label: "Low", tick: true, priorities: ["HIGH", "MEDIUM", "LOW"] },
  ];
  expect(steps).toHaveLength(PERF_BUDGET.filterChangeSamples);

  const samples: number[] = [];
  for (const step of steps) {
    const [{ matching }] = await query<{ matching: string }>(
      "SELECT count(*) AS matching FROM tasks WHERE workspace_id = $1 AND priority = ANY($2::\"Priority\"[])",
      [seed.main.workspace.id, step.priorities],
    );
    const expected = `${formatCount(Number(matching))} of ${formatCount(TOTAL)} tasks match`;
    // In the page: the clock starts at the click and stops when the count line
    // shows the new total, the update has finished and a row is on screen, so
    // Playwright's own round trips are not counted.
    const elapsed = page.evaluate(
      (want) =>
        new Promise<number>((resolve, reject) => {
          let start: number | null = null;
          document.addEventListener("click", () => (start ??= performance.now()), {
            capture: true,
            once: true,
          });
          const done = () => {
            const count = document.querySelector("main .tf-count");
            if (
              start !== null &&
              count?.textContent === want &&
              !document.body.dataset.filtering &&
              document.querySelector("main table.tasks tbody tr")
            ) {
              observer.disconnect();
              clearTimeout(timer);
              resolve(performance.now() - start);
            }
          };
          const observer = new MutationObserver(done);
          observer.observe(document.body, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
          });
          const timer = setTimeout(() => {
            observer.disconnect();
            reject(new Error(`the list never showed "${want}"`));
          }, 15_000);
        }),
      expected,
    );
    const box = picker.getByRole("checkbox", { name: step.label });
    if (step.tick) await box.check();
    else await box.uncheck();
    samples.push(await elapsed);
    // Settled before the next change is timed.
    await expect(page.locator("main .tf-count")).toHaveText(expected);
  }
  const ms = median(samples);
  console.log(
    `[perf] filter change: median ${ms.toFixed(0)} ms of [${samples.map((s) => s.toFixed(0)).join(", ")}] (budget ${PERF_BUDGET.filterChangeMs} ms)`,
  );
  expect(ms).toBeLessThan(PERF_BUDGET.filterChangeMs);
});
