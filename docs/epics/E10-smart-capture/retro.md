# Retro — E10 Smart capture

Date: 2026-12-23

Items were adopted by choosing the recommended option under the user's standing delegation ("everything is approved"); the user did not review them one by one.

## What went well
- All 10 stories are done (S80 to S89): forwarding addresses, the inbound email pipeline, the reply parser, task from email, matching, reply-by-email, confirm reported completion, WhatsApp reminders, replies and photos. The closing run after S89 was green in one pass: typecheck, lint, Vitest 3430/3430, full Playwright 1746 passed (4 skipped), `npm run test:perf` passed.
- The plan's safety rules held through the build and were tested at each step: email and WhatsApp can never close, delete or reassign; unknown senders get no reply; a reporter cannot confirm their own "Done"; clients see none of it.
- The pure-function split in the plan (`extractTaskRef`, `parseReply`, `resolveMatch`) made S83 and S85 small and easy to test through `ingest()`.
- Visual QA opened every capture each time and no story had a blocker; the gaps became named draft stories (S128, S130 to S133) instead of being lost.
- Real bugs found by tests while building: a double-bracketed Message-ID that broke thread matching (S85), "See History" not switching tabs (S85).

## What didn't (friction, rework, failed loops, mockup revisions, flaky tests)
- Nothing in S82 to S89 is committed (S80, S81 and S84 were). The user has not asked for a commit.
- No mockup revisions: every mockup was approved by delegation, none reviewed by the user. Decisions are in `docs/DELEGATED-DECISIONS.md`.
- Implementers missed existing tests that list a data-layer method or a returned shape three times: `activity.latestOf` (S85, `tasks.test.ts`), the new `confirm` count in `emailCounts` (S86, S82's tests), and job-handler lists in `portal-scope.test.ts` (S87/S88). Two more tests asserted copy that changed on purpose (WhatsApp consent list, History source label, S87/S88).
- Plain `npm run verify` was unreliable on this machine (about 3 GB free memory with Docker and other apps running): Vitest failed on 60 s and transaction timeouts that differed each run and passed alone (S83 twice, S85 twice). Running the same steps separately with `--maxWorkers=3` passed. Until S86 no single `npm run verify` run ended green; S82, S83 closed with only the xlsx export timing failing.
- The xlsx export timing (520 to 585 ms against a 500 ms bound) also fails on a clean copy of the last commit (S129 open). The 26 MB upload test in `deliverable.spec.ts` was too heavy for its timeout under load (fixed by building the file in the page); 16 other UI-upload tests still fail under 6 concurrent workers with an unexplained 5 s stall.
- Agents left trace-extraction folders in `test-results/` that `tsc` picked up and failed the typecheck (S82). Agents (and the lead once) ran `python -` with a heredoc that hung waiting on stdin (S82, S85-era, S89).
- Mockup icons (circles on History entries, alert icons, "Internal" chips, badges) were left out in almost every UI story and came back as visual QA nits each time (S128, S130 to S133).
- Mockups were approved with most captures unopened by anyone (the full-sheet part files in particular).

## Improvements
Each item is concrete and actionable. Target = where the change goes.

| # | Improvement | Target (CLAUDE.md / skill / agent / template / code / tests) | Status (open / adopted / dropped) |
|---|-------------|------|--------|
| 1 | When a story adds a data-layer method, job handler or a field to a returned object, search `tests/` for lists and exact-shape assertions of them (`tasks.test.ts` activity list, `emailCounts`, `portal-scope`, `tenant-guard`, `isolation`) and update them in the same story; run the full Vitest suite before reporting. | agent (implementer) | adopted |
| 2 | On a memory-tight machine, when plain `npm run verify` fails in Vitest with timeouts that differ each run and pass alone, run the same steps separately (tsc, lint, `npx vitest run --maxWorkers=3`, `npx playwright test`, `npm run test:perf`), each output to a file with its exit code read, and record that the single command was not used. Check free memory first. | template (verify-checklist) | adopted |
| 3 | Never run `python -`, `node -` or another interpreter that reads a heredoc from stdin; it hangs. Stop any such process you started by its id. | agent (implementer) | adopted |
| 4 | Unpack Playwright traces outside the project folder (the scratchpad), never under `test-results/`: `tsc` reads TypeScript inside it and fails. | agent (implementer, tester) | adopted |
| 5 | A mockup's icons, chips and badges are part of the state: the brief lists them, the implementer reuses the shared icon component or pattern and the state table says "icon: built / not built". | agent (implementer), skill (my-ship-epic) | adopted |
| 6 | Make the xlsx export timing stable or record a separate bound with a reason; find the cause of the UI-upload stall under 6 workers (S129). | tests, code (backlog S129) | adopted |
| 7 | Mockup approval notes list which captures nobody opened; before a delegated approval the lead opens at least the states with the most new behaviour (done in E10, keep doing it). | skill (my-ship-epic) | open |

## Metrics
- Stories: 10/10 done · Fix loops used: S82 (3 verify rounds), S83 (3), S85 (3), S86 (1), S87/S88 (1), S89 (0); none reached the 3-loop stop for a code defect · Mockup revisions: 0 (approved by delegation) · Deviations from plan: notifications for S86 in-app only; matched message recorded as UPDATED with nothing applied until S85; a number that belongs to no user stores nothing; WhatsApp 5 MB cap kept; new draft stories S128 to S133 (mockup gaps, S35 version warning) and S129 (perf and upload flakes).
