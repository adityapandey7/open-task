---
id: S149
epic: E11
title: Tests that pass on any day of the year (retro E09 #2)
status: done
ui: false
size: S
depends_on: []
mockup: ""
---

## User story
As a developer, I want the tests to pass on every day when nothing is wrong, so that a red run means something.

## Acceptance criteria
- **Given** the unit, integration and e2e tests **When** they run on a Sunday, at the end of a month, in a week that spans two months, or in another year **Then** none fails because of the date.
- **Given** a fix **When** made **Then** it changes what the test expects of the date, not what it checks about the app.

## Notes
- Retro E09 #2 named two specs that failed on a Sunday (calendar grid, recurring weekdays). Both had been repaired since; all 67 of their tests pass on Sunday 31 January 2027.
- Chosen by delegation on 2026-12-24.

## What was wrong
Four test files expected something of the date that does not always hold. The app was right in each case.
- `approve-by-link`, `whatsapp-photo`: the year 2026 was written into the patterns (would fail from 1 January 2027).
- `portal-activity`: a day of an earlier year is shown with its year (would fail from 1 January 2027, for about ten days).
- `more-filters`: a week that spans two months names both (would fail from 28 December 2026).

## Checked
- Repaired specs on days +0, +7 and +38 from 2026-12-25 and `portal-activity` on +0, +7 and +8: pass.
- Desktop e2e that uses today's date on days +4, +8 and +66, and the whole desktop e2e on +400: pass, except the `portal-activity` test above (+8), repaired afterwards.
- The first full verify failed one test, `leftovers.test.ts` "drops an old one and leaves every other": the server cancelled `DROP DATABASE` at the sweep's 10 s limit. Not a date fault and not changed here; left for the slow-tests story (S150). The test passed alone, and the second full verify passed: 4,358 unit and integration, 1,976 e2e (4 skipped), 11 timing and 5 performance tests.
- One failure on an earlier pretend day, `confirm-completion.spec.ts:412`, was a slow server answer (`POST /tasks/new` took 4.6 s against a 5 s wait), not a date fault. Cause of the slowness not found.

## How a pretend day was made
"Now" was moved by a number of days in three places, only for the test run: Node's `Date` (a module loaded with `NODE_OPTIONS=--import`), the browser's `Date` (an init script), and the run's own database (its own `now()` first in the search path, the column defaults and functions changed to it). Without the third, every signed-in test fails, because seeded sessions have ended. The helper is not in the repository.
