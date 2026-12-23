---
id: S139
epic: E11
title: Say in the erasure wording how long backups are kept
status: done
ui: false
size: S
depends_on: [S93, S95]
mockup: ""
---

## User story
As an Admin, I want to know when erased data is also gone from the backups, so that I can tell the person who asked.

## Acceptance criteria
- **Given** the erasure dialog, or a finished erasure **When** an Admin reads it **Then** it says after how many days backups are deleted.
- **Given** the number of days in `deploy/backup.sh` changes **When** the tests run **Then** they fail until the wording has the same number.

## Notes
- The S93 mockup has this sentence without a number, "until S95 lands" (docs/DELEGATED-DECISIONS.md). Only the sentence changes, so there is no new mockup.
- "About 30 days", not exactly: see the limits in S95.

## Test plan
- Unit: the wording and `deploy/backup.sh` have the same number.
- E2E (Playwright): the sentence in the dialog and on the finished erasure (`e2e/data-requests.spec.ts`).

## Checks (2026-12-23)
- `npm run verify` exit 0, together with S141; the numbers, the earlier runs and the screenshots are in S141.
