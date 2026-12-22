---
id: S129
epic: E00
title: Make the xlsx export timing and the UI-upload e2e tests stable under load
status: done
ui: false
size: S
depends_on: []
mockup: ""
---

## User story
As a developer, I want `npm run verify` to be green when nothing is wrong, so that a red run means something.

## Acceptance criteria
- **Given** the 5,000-task export timing test **When** run on this machine **Then** the xlsx export is under its bound in every run of 5, because the workbook build is faster, or a separate xlsx bound is recorded with the measured reason (the bound is never loosened silently).
- **Given** the UI-upload e2e tests in `e2e/deliverable.spec.ts` (new file or link becomes the next version; someone else adding a version first renumbers; a Guest owner adds a version and a failed upload can be tried again) **When** run with `--repeat-each=10` on both projects **Then** they pass, or the cause of the roughly 5 s stall of a 5 KB upload under many workers is found and fixed.
- **Given** a fix **When** made **Then** it removes the cause; it adds no retries and no longer timeouts to hide it.

## Notes
Seen in E10 (2026-12-21 to 23). Facts already known: the xlsx export takes the CSV time (about 270 ms of database and paging) plus about 250 ms inside `writeExcelFile(...).toBuffer()`; it measured 520 to 585 ms on a clean copy of an earlier commit too. The `write-excel-file` library has no compression setting. At 6 workers the UI-upload tests fail on a clean copy too: the XHR POST waited 5.4 to 5.7 s or never returned, and the server logged ECONNRESET while its handler was still reading the body; CPU was about 25 % and the disk was fast. The machine had about 3 GB free memory.

## Progress
2026-12-22

**xlsx (criterion 1): no code change; a separate xlsx bound is proposed, not applied.**
- Measured on a quiet machine (`VITEST_TIMING=1`, median of 5 calls per run): export csv 221 to 228 ms, xlsx 400 to 433 ms, so it passes the 500 ms bound when nothing else runs; the 520 to 585 ms seen earlier was under load.
- Where the xlsx time goes (5,000 x 12 cells): reading the pages from the database 215 ms (a page-only loop measured 214 ms; writing the CSV adds only about 6 ms); building the rows 6 ms; `write-excel-file` 185 to 210 ms of which the XML of the sheet is about 185 ms, the zip 16 ms, the shared strings and the rest small. The library builds every cell through `tag()` -> `getElementXml` (four built-in features run per element) -> `getAttributesString` -> `sanitizeAttributeName/Value` (two regex passes each). A CPU profile of the library alone shows `removeInvalidXmlCharacters` (about 32 ms a run), `escapeXmlSpecialCharacters` (about 24 ms) and the row/cell generators as the top self times. None of it is in our code, the library has no option to switch it off (no compression setting, no inline strings, the features cannot be removed), and shared strings are already used.
- Tried: plain strings instead of `{ type, value }` cells (212 ms to 202 ms, noise); Prisma `relationLoadStrategy: "join"` for the page query (needs `previewFeatures = ["relationJoins"]`; made paging slower, 214 ms to about 470 ms, reverted with the schema); leaving out the tags relation (about 30 ms, not worth a different read). Page size cannot grow (the data layer allows 1,000 at most). All reverted; nothing in `src/` changed for this part.
- Not done without a decision: writing the sheet XML ourselves, or through the library's `features` transform hooks, would roughly halve the library part but means owning part of the xlsx format.
- **Proposal (not applied):** a separate bound `exportXlsx: 800` ms in `SERVER_BUDGET_MS`, keeping `export: 500` for CSV. Reason: the workbook is the CSV read plus about 190 ms of library work that is in `node_modules`; the median under moderate load was 520 to 585 ms.

**UI upload (criteria 2 and 3): not a stall in the upload; the cause is the e2e run oversubscribing the single server. Fixed by capping the number of workers.**
- Reproduced: `e2e/deliverable.spec.ts`, the three UI-upload tests, `--repeat-each=10`, both projects, default workers (6 on 12 cores): 36 of 60 failed (every one that ran while 6 workers were active), `Version 1 added.` / `Version 3 added.` / the listed version not seen within 5 s. The same tests with 1 worker: 12 of 12 pass at 2.5 to 2.7 s each.
- Server side, with temporary timing in the route and in `uploadFile` (removed): when six uploads arrive together the handler's time from entry to answer was 2.7 to 5.4 s, of which the session lookup was 0.7 to 1.8 s, the reads in `refusal` 0.7 to 1.5 s, the file write 0.1 to 0.2 s and the transaction the rest. The same handler alone takes 0.1 s. Every handler finished with `ok`; no error and no reset was logged, and the event loop was busy (utilisation about 1.0; a 5 s CPU profile of the server showed about 75 % busy, spread over Prisma query building, rendering and fs, with no single hot spot). The "wait" of the POST in the Playwright trace (3.2 s) is that queueing. The body is read by the handler right away (`chunks()`), the response says `Keep-Alive: timeout=5` (Node default), and nothing refuses early on these paths, so a 100-continue, the body stream, the keep-alive or the request timeouts are not involved. The first burst on a cold server is the worst (cold module loading adds to it), later bursts of six take 0.8 to 1 s per upload.
- Not the connection pool: `max: 40` in `PrismaPg` gave the same failures (reverted).
- The failures are not specific to XHR: the second step of `someone else adding a version first renumbers` is a server action and failed the same way.
- Fix: `playwright.config.ts` caps the workers at 4 (`min(4, half the cores)`; the perf project keeps 1). Evidence: the same three tests x 10 x both projects with `--workers=3` 60 of 60 passed, `--workers=4` 60 of 60 passed.
- Not done: no retries, no longer timeouts, no change to the route (nothing in it was wrong).

**Applied by the lead (2026-12-23, recommended option under the standing delegation, not reviewed by the user):** `exportXlsx: 800` added to `SERVER_BUDGET_MS` in `src/lib/perf-budget.ts`; `dashboard-perf.test.ts` uses it for the xlsx check; CSV keeps 500.

**Final gate (2026-12-22, separate steps):** typecheck and lint exit 0; Vitest 3650/3650; `npm run test:perf` passed; the xlsx timing test passed 5 of 5 runs under the 800 ms bound. Full Playwright: 1741 passed, 4 skipped, 5 failed (all mobile) in a run during which the computer slept for about 11 hours; the 5 passed on their own. No single uninterrupted full Playwright run after the bound change. Open: the xlsx before/after timings were not measured as a clean 5-run table; `e2e/subtasks.spec.ts:357` (mobile focus assertion) failed once in an earlier run and passed 20 of 20 alone.

## Test plan
- `VITEST_TIMING=1 npx vitest run --project timing tests/integration/dashboard-perf.test.ts` five times.
- `E2E_PORT=3217 npx playwright test e2e/deliverable.spec.ts --repeat-each=10` on both projects, and at 6 workers.
