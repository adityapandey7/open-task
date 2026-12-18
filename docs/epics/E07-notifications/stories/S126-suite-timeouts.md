---
id: S126
epic: E07
title: Explain the 60 s database timeout burst in the integration suite
status: done
ui: false
size: S
depends_on: []
mockup: ""
---

## User story
As a developer, I want a full verify run not to time out on the database, so that a red run means a real problem.

## Acceptance criteria
- **Given** the integration suite run as `npm run verify` runs it **When** the cause of the E07 burst (7 tests and 4 hooks timed out at 60 s in 11 files, passing alone before and after) is investigated **Then** it is either fixed at its root or a decision to accept it is written with the evidence.
- **Given** the 4 skipped Playwright tests **When** each is examined **Then** the reason is stated, and a stale skip is removed.

## Notes
E07 retro items 7 and 8. See the Progress note.

## Test plan
- Integration: repeat the integration project under the conditions of verify and read the connection count.

## Progress (2026-12-17, E08 pre-work)
- Not reproduced: the integration project passed 6 of 6 runs here (49 files, 1076 tests, about 65 s), once with 12 extra runs of one file alongside.
- Config read: Vitest runs one worker per core (12 here, so 11 files at once), test and hook timeout 60 s. Every file builds its own Prisma clients, each with a `pg` pool of up to 10 connections. Postgres ran with the default `max_connections` of 100; Docker had 2 GB of memory and 12 CPUs (Postgres used about 200 MB, so memory is not the limit).
- Measured with a 0.3 s sampling of `pg_stat_activity` during one run: the peak was 97 connections of 100 (the baseline is about 9). That leaves three connections of room. Anything else that holds connections at the same time (a second Vitest run or an agent's spec, a dev server, a leftover next server, a Prisma client left open) makes new connections fail or queue, and a test or hook that waits for one runs to the 60 s limit. Lint, tsc and Playwright do not run at the same time as the Vitest step in `npm run verify`, so they cannot cause it, except through a leftover process holding connections. E07 ran several agents at once.
- Fix: `docker-compose.yml` now starts Postgres with `max_connections=300`. Verified: `show max_connections` is 300 after `npm run db:up` and the integration project passed with another run's load alongside. This is inferred from the measured headroom, not from a reproduced failure; the E07 failure itself was not captured.
- Skipped Playwright tests (4, all `test.skip` by project, each skipped in one of the two projects, so each is intended, none stale):
  1. `e2e/app-shell-adversarial.spec.ts:263` skipped on desktop: the menu it tests is the 390px mobile menu.
  2. `e2e/calendar.spec.ts:369` skipped on mobile: phones choose a day by tapping, the grid arrow keys are for a keyboard.
  3. `e2e/group-tasks.spec.ts:398` skipped on mobile: a phone shows a sheet, not a popover.
  4. `e2e/task-filters.spec.ts:331` skipped on mobile: the same options are asserted in the desktop run.
