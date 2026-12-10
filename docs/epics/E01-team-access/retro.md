# Retro — E01 Team access

Date: 2026-12-09

Written during an unattended run. The user has not reviewed it, so every improvement stays `open`.

## What went well
- All seven stories passed their checks; the final run had 453 Vitest and 174 Playwright tests (4 skipped by design).
- Independent testing after implementation found real problems each time, including invisible-only names, a Back-button leak after access ended, and invitations outliving their sender's access.
- The fail-closed data layer and ESLint boundaries held up; no cross-workspace break was found.

## What didn't (friction, rework, failed loops, mockup revisions, flaky tests)
- S09-S11 mockups were reviewed unevenly: S09 by the user, S10 and S11 approved by delegation.
- Some security behaviour (what a removed Admin's invitations do) was not in any story or mockup and only surfaced in testing.
- S11 was large for one story (about half an hour of implementation).
- A last-Admin concurrency test ran out of retries once.
- Rate limiting, consent and data purging were deferred into draft stories (S101-S104).

## Improvements
| # | Improvement | Target | Status |
|---|-------------|--------|--------|
| 1 | Stories that grant access (links, invitations) should state what happens to them when the granter loses access. | agent (requirements-analyst) | open |
| 2 | Stories with public forms or emailed links should carry rate limiting and data retention criteria from the start. | agent (requirements-analyst) | open |
| 3 | Run mockup design in the background while the previous story is built; they do not share files. | skill (my-ship-epic) | adopted |

## Metrics
- Stories: 7/7 · Fix loops used: within the limit of 3 · Mockup revisions: 0 · Deviations from plan: serializable transaction lives in the identity store, not the data layer
