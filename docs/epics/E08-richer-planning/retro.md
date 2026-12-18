# Retro — E08 Richer planning

Date: 2026-12-18

## What went well
- All seven stories (S63 to S69) plus pre-work S123 and S126 are done. The final `npm run verify` exited 0 (Vitest 2620, Playwright 1284 passed and 4 skipped, performance budget passed).
- The E07 improvements worked: briefs listed every mockup element, implementers ended with a built / not built table, and visual QA reported compared / not compared. The S61-style silent omissions did not repeat.
- The native-rows plan (subtasks as tasks, typed value columns) held across all stories; no replan was needed.
- Each story's Progress note let a stopped build (rate limit, laptop restart, Docker failure) resume without rediscovery.

## What didn't (friction, rework, failed loops, mockup revisions, flaky tests)
- Fix loops: S64 used 1 of 3 (toast contrast, squeezed bulk-table title, missing captures); S68 and S66 needed small late fixes. No story hit the limit. Mockup revisions: none (approved by delegation).
- Visual QA passes often opened only a fraction of captures (S66 about a third, S68 about half, S69 first pass 5 states). Two stories needed a second pass or left gaps in draft S127.
- A mockup state the builder declared "not built" (S69 s21 archived-view notice) came back as a visual QA blocker; nothing in the brief said up front which states may be deferred.
- Two implementers piped `npm run test:perf` through `tail`, hiding its exit code (S67; S68 fixed it only after my brief said so).
- Docker Desktop failed to start during S69; the builder used a temporary native Postgres on port 5434. Final verify had to wait for the real Docker database.
- Dialog captures taken full-page look wrong (scrim stops at viewport height), which cost QA time on S67 and S68.
- Error alerts repeatedly shipped without the warning icon or red text (S66, S67, S69).
- S125/S127 style polish collects slowly: about 60 small differences now sit in draft S127.
- The closing verify needed three runs: the first had 16 failures while another process (not started by this session) ran Playwright on port 3101 against the same database and `test-results`; the second failed once on `subtasks.spec.ts:357` (mobile focus after a dialog closes; passes alone 5 of 5, same pattern as the S58 bell-focus flake); the third exited 0.

## Improvements
Each item is concrete and actionable. Target = where the change goes.

| # | Improvement | Target (CLAUDE.md / skill / agent / template / code / tests) | Status (open / adopted / dropped) |
|---|-------------|------|--------|
| 1 | Visual QA must open every capture and its mockup PNG at both widths; for more than about 30 captures it works in two passes. It never says "matches" for a state it did not open. | agent (visual-qa) | adopted |
| 2 | `npm run test:perf` is run like verify: output to a file, exit code read, never through a pipe. | template (verify-checklist) | adopted |
| 3 | The implementer brief names any mockup state deliberately deferred to a later story; any other state not built is a blocker for the builder, not a note. | skill (my-ship-epic), agent (implementer) | adopted |
| 4 | If Docker will not start, a temporary native Postgres may be used for development only; the final `npm run verify` before an epic is marked done runs on the Docker database. | template (verify-checklist) | adopted |
| 5 | Dialog and overlay screenshots are taken at viewport size, not full page. | agent (implementer) | adopted |
| 6 | Error alerts use the shared pattern: warning icon, red text, message under the field replacing the hint. | agent (implementer) | adopted |
| 7 | Before an epic-closing verify, check no other Playwright or Next process is running (one runner shares the database and `test-results`); and find the cause of the two focus-return flakes (S58 bell, S64 complete dialog, in S125/S127) instead of re-running. | template (verify-checklist), tests | open |

## Metrics
- Stories: 7/7 done (S63 to S69) plus S123 and S126 · Fix loops used: 1 (S64) plus small late fixes · Mockup revisions: 0 · Deviations from plan: none to the approach; story-level deviations listed in S127 and `docs/DELEGATED-DECISIONS.md`
