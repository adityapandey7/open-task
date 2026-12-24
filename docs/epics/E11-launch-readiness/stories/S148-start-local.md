---
id: S148
epic: E11
title: One command that starts the app on this computer
status: done
ui: false
size: S
depends_on: []
mockup: ""
---

## User story
As someone who runs the app on my own laptop, I want one command that starts everything, so that a restart does not cost me a list of steps.

## Acceptance criteria
- **Given** a computer that was just restarted **When** I run `npm run local` **Then** Docker, the database, its newest changes and the app start in that order, and I am told which address to open.
- **Given** the app runs already **When** I run it again **Then** nothing is started or stopped, and I am told the address.
- **Given** a step fails, or another program has the port **When** I run it **Then** the app is not started and I am told what to do.
- **Given** the app was started this way **When** a reminder is due **Then** it is made, and no other computer can reach the app.

## Notes
- Chosen by delegation on 2026-12-24. The user runs the app only on a laptop for now (S94 stays open). That day Docker and the app had both stopped, and the app had to be started again by hand.
- Before this the timed jobs did not run on a laptop, because `JOBS_POLL_MS` was not set.
- Signing in still needs `npm run dev:link`, because no real email is sent.

## Test plan
- `tests/unit/start-local.test.ts`, and a real start on this computer.

## Progress (2026-12-24)
- Tried for real: with the database stopped, one command brought the app back; its workspace and sign-in were kept, all timed jobs ran, and it listens on 127.0.0.1 only. A second start left it alone. With another program on port 3000 it stopped with a clear message.
- Not tried for real: the command starting Docker Desktop itself. `docker desktop start` was run by hand that evening and worked; the order is covered by a unit test. Stopping Docker again would have stopped another project's containers.

## Checks (2026-12-24)
- First `npm run verify`: exit 1. `tests/integration/portal-scope.test.ts` got no connection to Postgres within 10 s, so its 153 tests did not run; 4,205 passed. Alone it passed, 153 of 153.
- Likely cause: Docker (1.9 GB in all) had 456 MB of memory and 4 MB of swap left, because another project's containers used about 1 GB. They were stopped with the user's OK, which gave 1,392 MB and 992 MB. No code or time limit was changed.
- Second `npm run verify`, with those containers stopped: exit 0. 4,358 unit and integration tests, 1,976 e2e tests (4 skipped), the performance budget.
