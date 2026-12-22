---
id: S99
epic: E00
title: Sweep stale test and e2e databases
status: done
ui: false
size: S
depends_on: [S02, S03]
mockup: ""
---

## User story
As a developer, I want what killed test runs left behind to be removed by a later run, so that the local server and the temporary directory do not fill up.

## Acceptance criteria
- **Given** a database whose whole name is one the test tools generate (`opentask_test_` or `opentask_e2e_` and 12 hex digits), made over 24 hours ago and without a connection **When** a Vitest integration run or a Playwright run starts **Then** it is dropped.
- **Given** any other database, or one that is younger, in use or of unknown age **When** a run starts **Then** it stays. A connection opened after the check makes the drop fail, and the database stays.
- **Given** the sweep fails, the server does not answer, or the server is not on this machine **When** a run starts **Then** the run goes on after at most 10 seconds and one warning line.
- **Given** an e2e upload folder in the system's temporary directory, by the same name and age rule **When** a run starts **Then** it is removed; links are neither followed nor removed.
- **Given** a developer runs `npm run test:sweep` **Then** the leftovers are listed and nothing is removed; `npm run test:sweep -- --drop` removes the old ones.
- **Given** `TEST_DB_SWEEP=off` **When** a run starts **Then** nothing is swept.

## Notes
- Assumptions, not user decisions: the safe age of 24 hours (`SAFE_AGE_MS`) and the time limit of 10 seconds (`SWEEP_TIME_LIMIT_MS`), both in `tests/support/leftovers.ts`.
- The age of a database is a time that `createDatabase` records in a comment on it, by the server's clock. Without a comment (made before this story, or killed between the two statements) it is the time of the server's `PG_VERSION` file, which only a superuser can read. Any other comment means "unknown", so a comment by hand protects a database.
- The age of an upload folder is its last change, which is the last upload or removal.
- The existing guard only checked that the server is the configured one and that the name is disposable. `assertLocalServer` is new: `127.0.0.1`, `localhost` or `::1`.
- A drop that the time limit cuts short can leave a database that Postgres marks invalid. A later run drops it.
- Playwright's global setup runs after its web server, so the e2e sweep is in `e2e/start-server.ts`, before the build.
- Not swept: the temporary folders of single integration and unit tests (`opentask-files-…`, `s82-…`). Their names are not distinctive enough.
- A run that is itself older than 24 hours and has no open connection (a forgotten Playwright UI session) could lose its database.

## Test plan
- Unit: the exact names, the local-server guard, no failure and no delay with a remote, closed or silent server, the switch.
- Integration: dry run, old, young, in use, annotated, not matching, without a comment, connected after the listing; folders with links.
- E2E (Playwright): not applicable (no visible change).
