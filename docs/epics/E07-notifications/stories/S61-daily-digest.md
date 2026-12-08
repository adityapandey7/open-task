---
id: S61
epic: E07
title: Daily digest
status: ready
ui: true
size: M
depends_on: [S07, S26, S41, S45, S59]
mockup: ""
---

## User story
As a user, I want one daily summary, so that I stay current without per-change alerts.

## Acceptance criteria
- **Given** due-today, overdue or waiting items **When** the digest runs **Then** the user gets one digest listing them.
- **Given** nothing to report **When** it runs **Then** nothing is sent.
- **Given** a digest **When** built **Then** it includes only tasks that user may see.

## Notes
NT-2. Send time and quiet hours are open questions. A digest does not accept reply-to-update. The mockup covers message content.

## Test plan
- Unit: content selection and scoping.
- E2E (Playwright): run the job and assert fake provider records.
