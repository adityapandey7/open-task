---
id: S57
epic: E06
title: Performance budget at 5,000 tasks
status: done
ui: false
size: M
depends_on: [S48, S50]
mockup: ""
---

## User story
As a user of a busy workspace, I want a fast dashboard, so that it stays usable as work grows.

## Acceptance criteria
- **Given** a seed of 5,000 tasks **When** the dashboard loads in the test environment **Then** it takes under 2s.
- **Given** the same data **When** filters change **Then** results appear in under 500ms.
- **Given** a budget is exceeded **When** the performance test runs **Then** it fails.

## Notes
Whether the budget is per workspace, and on what network and device, was an open question. Resolved by default (E06 plan, open question 1; not confirmed by the user): per workspace; production build on the local port (3100 or the next free one) against Docker Postgres; desktop Chromium 1280x800, no network or CPU throttling; another workspace's rows in the same database; one warm-up request before measuring. Dashboard load: median of 3, navigation start until the summary and the first rows are visible, under 2s. Filter change: median of 5, input (click) until the count line shows the new total and the first rows are on screen, under 500ms. Real network and device numbers wait for deployment (S94).

## Test plan
- Unit: seed script check.
- E2E (Playwright): timed dashboard load and filter tests.

## Progress
- Built: `src/lib/perf-budget.ts` (budgets, seed sizes, assumptions, `median`); `tests/support/perf-seed.ts` (`planWorkspace` pure and deterministic, `writeSeed` with `createMany` in chunks of 1,000, `removeSeed`): main workspace 5,000 tasks, 50 clients, 150 projects, 20 people (1 Admin, 3 Managers), 12 tags, 200 approvals (with deliverables), mixed statuses, priorities and due dates, overdue, in review over 72 h and not updated for 7 days; plus a noise workspace of 1,000 tasks. Playwright `perf` project (`playwright.config.ts`, only defined when `E2E_PERF` is set, so a plain `npx playwright test` never runs it; `desktop` and `mobile` ignore `e2e/perf/`), spec `e2e/perf/dashboard-perf.spec.ts`, started by `npm run test:perf` (`scripts/perf.mjs`), one worker. Integration timing test `tests/integration/dashboard-perf.test.ts` (summary, attention, four filtered lists; median of 5 after a warm-up; bound 100 ms each, set from the measurements below and not raised). `npm run verify` has the new step "performance budget" after e2e (`scripts/verify.mjs`, `tests/unit/verify.test.ts` updated).
- Measured (production build, local Postgres, desktop Chromium): dashboard load median 413-415 ms (budget 2,000); filter change median 75-84 ms (budget 500); server side at 5,000 tasks: summary about 7 ms, attention about 13 ms, filtered lists 18-22 ms. No budget was exceeded, so no query, index or migration change was needed.
- Tests: `tests/unit/perf-seed.test.ts` (counts, references, spread, determinism, `median`); integration and e2e above. Seed data is removed in `afterAll`; the e2e and integration databases are throwaway as well.
- Deviations: a warm-up request or call precedes the measured ones (stated in the assumptions); the filter timer runs in the page from the click until the count line shows the expected total with no update pending, not through Playwright round trips; the server bounds (100 ms) were chosen after measuring. Not covered: a test that deliberately exceeds a budget (the check is a plain `expect(median).toBeLessThan(budget)`).
