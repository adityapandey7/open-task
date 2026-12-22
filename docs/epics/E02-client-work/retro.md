# Retro — E02 Client work

Date: 2026-12-09

Evidence is limited to the final session (S23, S24), the story files and the backlog. Earlier stories (S12-S22) were built in sessions I have no record of; nothing is claimed about them. Mockup revisions were not recorded anywhere.

## What went well
- All 13 E02 stories (S12-S24) are done; the full `npm run verify` passes (323 e2e, 476 unit, 300 integration).
- Business rules sit in framework-free server modules with unit and integration tests, so S23 and S24 server logic was sound; only the screen and e2e were missing.
- Each acceptance criterion has its own e2e test, and screenshots were reviewed against the mockups at desktop and mobile widths.

## What didn't (friction, rework, failed loops, mockup revisions, flaky tests)
- S23 and S24 were left `in-progress` with the server code built but the S23 screen and both e2e specs missing; nothing in the story files said so.
- Three type errors (`check.value` vs `check.name`) had been left in the tree.
- S24 added an option to the Client dropdown and broke three existing `tasks.spec.ts` tests. Nobody searched the older specs for what the change touched.
- I marked S23 and S24 `done` after reading the exit code of `verify | tail`, which was 0 although verify had failed. Reverted at once; no harm, but the rule was bypassed for a few minutes.
- Four new e2e tests were flaky, all the same kind: they read the page right after a success notice, before the refreshed list arrived, or asserted a URL the page removes on purpose. Verify took 3 runs (the fix-loop limit is 3).
- `src/app/globals.css` has duplicated rule blocks from earlier stories (about 3,100 lines).

## Improvements
Each item is concrete and actionable. Target = where the change goes.

| # | Improvement | Target (CLAUDE.md / skill / agent / template / code / tests) | Status (open / adopted / dropped) |
|---|-------------|------|--------|
| 1 | Judge `npm run verify` by its own exit code and its last line ("all steps passed"); never through a pipe such as `\| tail`. Do not set a story `done` before that. | skill (my-ship), template (verify-checklist) | adopted |
| 2 | Tell the tester that e2e tests wait for the refreshed element (not just the notice) before reading lists, and never assert a URL the page rewrites. | agent (tester) | adopted |
| 3 | When a story changes a shared screen or control, search existing specs for expectations on it and update them in the same story. | agent (implementer) | adopted |
| 4 | Keep a "Progress" note in the story file while it is in-progress (built, missing) so a new session can resume without rediscovery. | skill (my-ship-epic) | adopted |
| 5 | Remove the duplicated blocks in `globals.css`; add a lint or test that flags a repeated top-level selector. | code | adopted |

## Metrics
- Stories: 13/13 done · Fix loops used: 3 verify runs on S23/S24 (earlier stories unknown) · Mockup revisions: not recorded · Deviations from plan: no plan.md exists for E02
