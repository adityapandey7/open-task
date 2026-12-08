---
id: S45
epic: E05
title: Scheduled job runner
status: ready
ui: false
size: S
depends_on: [S03]
mockup: ""
---

## User story
As a developer, I want reliable scheduled jobs, so that reminders, digests and recurrences run on time.

## Acceptance criteria
- **Given** a scheduled job **When** its time arrives (workspace time zone) **Then** it runs once.
- **Given** a failed or re-run job **When** retried **Then** it does not send duplicates.

## Notes
Assumed time zone Asia/Kolkata.

## Test plan
- Unit: controllable clock, idempotency.
- E2E (Playwright): not applicable.
