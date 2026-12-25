---
id: S150
epic: E11
title: Tests that hit their time limit when the computer is busy
status: done
ui: false
size: S
depends_on: []
mockup: ""
---

## User story
As a developer, I want the tests not to run out of time when the computer is busy, so that a red run means something.

## Acceptance criteria
- **Given** the four tests that ran out of time **When** run **Then** each does less work or waits less, and checks what it checked before.
- **Given** the app **Then** its behaviour is unchanged.

## Causes and fixes
- `secret-scan.test.ts` opened about 1,300 files one after another. Now 32 at a time, and a read that fails for any reason but a deleted file fails the test. About 1.5 s to 0.3 s.
- `access-registry.test.ts` listed and read `src` again for every check. `tests/support/access-scan.ts` now does each once.
- `workspace-export.test.ts` wrote 65,536 zip entries to reach the limit. `zipStream` takes the limit as a second argument; the test uses 3 and checks the real value by itself.
- `leftovers.test.ts`: the server cancelled `DROP DATABASE` at the sweep's 10 s limit (seen in its log). Deleting a database forces a disk sync, which the test cannot make faster. The tests now allow 40 s; the limit the sweep uses at the start of a run stays 10 s.

## Not covered
The one slow `POST /tasks/new` noted in S149 (4.6 s): cause not found.

## Checked
`npm run verify` passed: 4,358 unit and integration, 1,976 e2e (4 skipped), 11 timing and 5 performance tests.
