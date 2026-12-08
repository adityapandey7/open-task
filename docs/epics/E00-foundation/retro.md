# Retro — E00 Foundation

Date: 2026-12-08

## What went well
- Typecheck, lint, 47 Vitest tests and 2 Playwright tests pass through `npm run verify`.
- The independent test run found a real bug that the implementer's passing checks had missed.
- Other projects' ports, containers and servers on the machine were left alone.

## What didn't (friction, rework, failed loops, mockup revisions, flaky tests)
- `verify.mjs` exited 0 without running any step when invoked through a junction (fixed, with a test).
- The first repair of that test broke the file through string escaping and had to be redone.
- S04 could not be finished until the push.
- The first CI run failed: a test added during the junction fix used a command that only worked on Windows.
- Port 3100 was held by another project's server on the first Playwright run (`E2E_PORT` override added).
- Newest TypeScript, ESLint and Prisma releases were unusable (peer ranges, release candidate).
- The user did not review the approach or plan.

## Improvements
Each item is concrete and actionable. Target = where the change goes.

| # | Improvement | Target (CLAUDE.md / skill / agent / template / code / tests) | Status (open / adopted / dropped) |
|---|-------------|------|--------|
| 1 | When capturing stories, flag criteria that need something outside the machine (a push, an account), as S04 criterion 2 did, so the story can be split or the dependency settled early. | agent (requirements-analyst) | open |
| 2 | Define what "continue without my approval" covers: which gates are skipped, and that mockup approval, commit and push still need an explicit yes. | skill (my-ship-epic) | open |
| 3 | Allow one implementer run for a small enabling epic whose stories are sequential and have no UI. | skill (my-ship-epic) | open |
| 4 | Ask the tester to exercise command-line entry points, not only exported functions; the verify script could report success without running anything. | agent (tester) | open |
| 5 | Name `npm run verify` in the verify checklist so the manual steps and CI stay the same. | template (verify-checklist) | open |
| 6 | Edit source files with the Edit tool, not inline scripts; an escaped newline broke a test file once. | CLAUDE.md | open |

## Metrics
- Stories: 4/4 done · Fix loops used: 2 · Mockup revisions: 0 (no UI) · Deviations from plan: one implementer and one tester run for all four stories
