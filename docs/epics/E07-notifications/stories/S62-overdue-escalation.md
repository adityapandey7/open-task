---
id: S62
epic: E07
title: Overdue escalation
status: ready
ui: true
size: S
depends_on: [S45, S60]
mockup: ""
---

## User story
As a Manager, I want overdue work escalated, so that it gets attention.

## Acceptance criteria
- **Given** a task becomes overdue **When** the job runs **Then** the owner is alerted once.
- **Given** it stays overdue N days **When** the job runs **Then** the manager is alerted once.
- **Given** it is completed or re-dated **When** the job runs **Then** escalation stops.

## Notes
NT-5. N is 2 days (assumption); no story makes it editable. Manager = the client's assigned Manager, else the Admin (assumption). Whether weekends count is an open question. The mockup covers message content.

## Test plan
- Unit: escalation timing and reset.
- E2E (Playwright): run the job and assert fake provider records.
