# Retro — E09 Onboarding and data

Date: 2026-12-20

## What went well
- All ten stories (S70 to S79) reached `done`; the final `npm run verify` passed every step (typecheck, lint, Vitest, Playwright, performance budget, exit 0).
- Imports and exports share one design: one parse-and-keep path for upload and Google Sheets, one `/api/export` route for CSV, Excel and PDF. S79 needed one format entry, one menu item and one writer.
- Safety rules held across stories: formulas are written as text, rights are re-read inside every import chunk, files and sheet links are checked on the server as well as in the browser.
- Every story's build decisions and mockup deviations were written to `docs/DELEGATED-DECISIONS.md` as they were made.

## What didn't (friction, rework, failed loops, mockup revisions, flaky tests)
- Two test runs used the same database, port 3100 and `test-results` folder at the same time (the S79 session and its original). That gave 47, then 32, scattered e2e failures (EADDRINUSE on 5434, vanished trace files) and cost several 20-minute verify runs. This is the E08 #7 item (still open) happening again.
- Two E08 specs (calendar grid focus, recurring weekdays) assume what weekday today is. They failed on a Sunday and passed alone afterwards; the working tree already had a partial fix.
- S70 to S78 were never committed, so S79 could not be committed alone (its code builds on S78's untracked files); one commit holds nine stories.
- A PDF cannot be looked at here: no page-to-image tool is installed, so the S79 layout was checked by a unit test and never by eye against the mockup.
- No timing test covers a 5,000-row PDF; the export budget only measures CSV and Excel.
- Two sessions each wrote a "Progress" section into the S79 story; the second said "not done" after the first said done.
- Google Sheets fetching and the Geist font's character coverage are unverified against the real thing.

## Improvements
Each item is concrete and actionable. Target = where the change goes.

| # | Improvement | Target (CLAUDE.md / skill / agent / template / code / tests) | Status (open / adopted / dropped) |
|---|-------------|------|--------|
| 1 | Before any Playwright or `npm run verify` run, list node processes and port 3100/5434 users; if another runner is live, wait for it (or ask) instead of starting a second one. (Repeat of E08 #7.) | template (verify-checklist) | adopted |
| 2 | Make the date-dependent E08 specs (calendar grid focus, recurring weekdays) independent of the weekday of the real clock, or run them under the test clock. | tests (e2e/calendar.spec.ts, e2e/recurring-setup.spec.ts) (S149) | adopted |
| 3 | Commit each story as it is done (the workflow already says to offer a commit); do not let a whole epic pile up uncommitted. | skill (my-ship-epic) | adopted |
| 4 | Add a timing test for a 5,000-row PDF in `dashboard-perf.test.ts` and set `SERVER_BUDGET_MS.exportPdf` after measuring. | tests, code (src/lib/perf-budget.ts) (S147) | adopted |
| 5 | Give visual QA a way to render a PDF page (a dev dependency or a script) and compare it with the mockup, or record in the story that it could not be rendered. | agent (visual-qa), tests | open |
| 6 | Only one session writes a story's Progress section; a second session edits it instead of appending its own. | skill (my-ship) | adopted |
| 7 | Check the real Google Sheets export once by hand (a public sheet) and record the result; the real fetcher is only covered by a fake. | tests (S77 follow-up) | open |

## Metrics
- Stories: 10/10 done · Fix loops used: not counted per story (the notes record none stopped at the 3-loop limit) · Mockup revisions: not tracked (S79 mockup had six captures) · Deviations from plan: recorded per story in `docs/DELEGATED-DECISIONS.md` (no change to the plan's story list)
