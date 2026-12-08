---
id: S46
epic: E05
title: Approval reminder and account manager alert
status: ready
ui: true
size: S
depends_on: [S44, S45]
mockup: ""
---

## User story
As an account manager, I want unanswered approvals chased, so that work does not stall.

## Acceptance criteria
- **Given** no decision after N days **When** the job runs **Then** the client gets a reminder and the account manager an alert.
- **Given** a decided approval **When** the job runs **Then** nothing is sent.

## Notes
NT-6. N is 2 days (assumption); no story makes it editable. Account manager = the client's assigned Manager, else the Admin (assumption). The mockup covers message content.

## Test plan
- Unit: timing and decided-approval exclusion.
- E2E (Playwright): run the job and assert fake provider records.
