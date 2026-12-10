# Retro — E03 My Work

Date: 2026-12-09

Evidence: this session (plan, five stories, reports from the planner, mockup designers and implementers, my own verify runs and screenshot reviews). Nothing earlier is claimed.

## What went well
- All 5 stories done; my own `npm run verify` is green on the finished epic (exit 0, 401 e2e passed, 1 skipped, 899 unit/integration tests).
- Decisions were asked once, in one question set (approach, defaults, retro items); the E02 retro items 1-4 were adopted before starting and were followed (verify judged by its own exit code, specs updated in the same story).
- "Category, not name" held up: a status role (REVIEW, CHANGES) rather than name matching, with decoy-status tests, survives renames.
- Putting the pure parser (S28) first let it land while mockups were prepared.

## What didn't (friction, rework, failed loops, mockup revisions, flaky tests)
- Fix loops: S25 1, S26 2 verify runs (one flaky), S27 1, S29 1; none hit the limit of 3.
- Shared page elements broke old specs twice: an always-present empty `role=status` region (16 failures) and the quick-add form matching `main form` (S29). The "update specs in the same story" rule only helps after the failure.
- Mockup designers reported checking only 2 of 15-25 states each; I could only judge the overall structure of the 28,000 px sheet myself, so most state-level detail was never reviewed by a person.
- Flaky e2e outside the stories: `clients.spec` "role changed while editing" (mobile) once, `deliverable.spec` 27 MB upload ECONNRESET once; both passed on re-run.
- A process I did not start held port 3100, so implementers had to use `E2E_PORT=3111`.
- Implementers used one-off scripts for edits again (RETRO E00 #6) and Prettier touched unrelated specs in S25.
- The status menu made it possible for an owner to complete a task under review (by decision), which sits oddly with the review rule (S112).

## Improvements
Each item is concrete and actionable. Target = where the change goes.

| # | Improvement | Target (CLAUDE.md / skill / agent / template / code / tests) | Status (open / adopted / dropped) |
|---|-------------|------|--------|
| 1 | E2E locators must be scoped (`main form.form`, named regions); a new always-present page element needs a scoped locator convention noted in the implementer prompt, and the implementer runs the whole e2e suite once before reporting. | agent (implementer), tests | adopted |
| 2 | Mockup designers must open and check every state at both widths (crop long sheets) and list any state not checked; the epic skill's reviewer should not approve on "overall structure" alone. | agent (mockup-designer), skill (my-ship-epic) | adopted |
| 3 | Make Playwright pick a free port when 3100 is busy instead of requiring `E2E_PORT`. | code (playwright.config.ts, e2e/start-server.ts) | adopted |
| 4 | Triage the two flaky specs (S113) before E04 adds more e2e. | tests (backlog S113) | adopted |
| 5 | Implementers use the Edit tool, not scripts, and never run Prettier over files they did not otherwise change (repeat of RETRO E00 #6). | CLAUDE.md | adopted |
| 6 | Capture-time check: when a story lets users reach a state by two routes (status menu and review decision), state which rule wins (S112). | agent (requirements-analyst) | adopted |

## Metrics
- Stories: 5/5 done · Fix loops: 5 failed verify runs across the epic, none over 3 per story · Mockup revisions: 0 (all approved first time under delegation, not reviewed by the user) · Deviations from plan: second migration pair for CHANGES role (enum value cannot be used in the transaction that adds it); section cap of 200 rows (S110).
