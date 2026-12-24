---
id: S147
epic: E09
title: A speed test for a PDF of 5,000 tasks, which must not hold up the server
status: done
ui: false
size: S
depends_on: [S79, S129]
mockup: ""
---

## User story
As a team that works while someone exports a large view, I want the app to keep answering, so that one PDF does not stop everybody else.

## Acceptance criteria
- **Given** a view of 5,000 tasks, the most an export holds **When** it is exported to PDF **Then** a test fails if it takes longer than its limit, and every task is in the file once.
- **Given** the same export **When** the PDF is being made **Then** a test fails if the server answers nobody for longer than its limit.

## Notes
- From the E09 retro, action 4. Chosen by delegation on 2026-12-24, because every other open story waits for an account or a lawyer.
- The limits are in `src/lib/perf-budget.ts`: 5 seconds in all, 250 ms for the longest wait.

## Test plan
- `VITEST_TIMING=1 npx vitest run --project timing tests/integration/dashboard-perf.test.ts`; part of `npm run verify`.

## Progress (2026-12-24)
| Median of 5 PDFs of 5,000 tasks, on this computer | Before | After |
|---|---|---|
| In all | 2.5 s | 2.1 to 2.2 s |
| Longest time the server answered nobody | 616 ms | 122 to 124 ms |

- Before, each 1,000 tasks were drawn without a break. `src/server/export/write-pdf.ts` now lets others have a turn after every 50 rows, after every 50 footers and before the file is closed. The file itself is unchanged.
- What is left is pdfkit closing all pages at once. It has no way to do that in parts.
- Not measured: a small server, which will be slower, and several large PDFs at the same time.

## Checks (2026-12-24)
- `npm run verify` exit 0 on the first run: 4,348 unit and integration tests, 1,976 e2e tests (4 skipped), the performance budget with this test in it.
