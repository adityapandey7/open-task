# Retro — E04 Client portal

Date: 2026-12-10

## What went well
- All ten stories (S30–S39) are done. The full `npm run verify` exited 0 at the end: typecheck, lint, Vitest (1317 tests) and Playwright (635 passed, 1 skipped).
- The portal registry and probe tests from S31 caught every new export: each new portal read or write (people, approvals, files, decisions, home, activity) was registered with probes for another client, another workspace, guessed ids and staff actors.
- Visual review with all screenshots opened caught real misses in S37 (setting layout, missing staff "Client approval" panel) that the implementer's own checks did not.
- A repeat run (`--repeat-each`) exposed a real race in the S36 mobile test that a single passing run had hidden.
- The last full run found a real server bug (the deliverable route locked the request stream, so its drain step silently failed).

## What didn't (friction, rework, failed loops, mockup revisions, flaky tests)
- **Edit-tool rule broken again** (repeat of RETRO E00 #6 and E03 #5): S36 and S37 implementers used node and python scripts, `sed` and heredoc appends. S38 and S39 followed the rule only after the delegation prompt said so explicitly.
- **A flaky test was closed without a cause.** S113 was marked done after 40 clean runs with the cause unknown; the 27 MB upload `ECONNRESET` came back in the E04 wrap-up run and cost a fix loop. The cause was a locked request stream in the route, found only by reading the code.
- **A race passed once by luck.** The S36 mobile spec ("decided or withdrawn meanwhile") failed twice, then passed after an unrelated refactor that the S37 implementer thought had fixed it. A repeat run showed it failing 2 of 3.
- **Loading states miss the mockup again** in S32, S36, S37 (setting), S38 and S39: the skeleton shows a heading and bars but not the lead text, tabs or card framing the mockup keeps. Recorded as minor each time, never fixed.
- **Failed-read states cannot be tested** (S37 states 6 and 42): Playwright cannot make a server read fail in the production build, so they are built but untested.
- **Implementers reviewed only part of their own screenshots** (three to six of dozens); the independent visual check had to open the rest.
- Fix loops used: S37 one (visual blockers), S36 flake one, deliverable flake one. None over the limit of three.

## Improvements
Each item is concrete and actionable. Target = where the change goes.

| # | Improvement | Target (CLAUDE.md / skill / agent / template / code / tests) | Status (open / adopted / dropped) |
|---|-------------|------|--------|
| 1 | Put the "Edit tool only; no scripts, sed or heredoc appends" rule in the implementer and tester agent prompts themselves, not only in CLAUDE.md, and name `sed -i`, `cat >>` and inline python/node as banned. | agent (implementer, tester) | adopted |
| 2 | A flaky-test story cannot be set to `done` without a root cause or a written decision to accept the flake; "N clean runs" alone is not enough, and the story keeps a `Recurrence` note if it returns. | skill (my-ship), template (verify-checklist) | adopted |
| 3 | A new or changed e2e spec is run with `--repeat-each=3` (both projects) before the implementer or tester reports; a single pass is not evidence. | agent (implementer, tester), template (verify-checklist) | open |
| 4 | Make the shared portal loading skeletons keep the page heading, lead text and tabs, and state that in the mockup guidelines, so loading states stop missing the mockup. | code (portal-states), template (mockup-guidelines) | open |
| 5 | Add a test-only way to force a server read to fail (for example a header or cookie honoured only in the e2e build) so failed-read states can be tested. (Done in S118 without a switch in the app: a test breaks one of its own rows.) | code, tests (see S118) | adopted |
| 6 | Implementers must open every screenshot they produce, or list the ones they did not open, in their report. | agent (implementer) | open |

## Metrics
- Stories: 10/10 done · Fix loops: 3 (S37 visual blockers, S36 flaky test, deliverable flake), none over 3 · Mockup revisions: 0 (approved by delegation, not reviewed by the user) · Deviations from plan: Approval decision also gets a staff-side `decideApproval`; S38 derives "shared at" and "completed at" from the activity log (no stored column); S37 state 41 and states 6 and 42 not done; four follow-up stories added (S115–S118).
