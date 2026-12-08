---
id: S65
epic: E08
title: Recurrence engine
status: ready
ui: false
size: M
depends_on: [S15, S45, S63]
mockup: ""
---

## User story
As an agency, I want repeating tasks created automatically, so that routine work is not forgotten.

## Acceptance criteria
- **Given** daily, weekly, monthly or custom rules **When** the date arrives **Then** one new task is created with owner and checklist copied.
- **Given** the job runs twice **When** checked **Then** no duplicate exists.
- **Given** month-end dates such as the 31st **When** a shorter month arrives **Then** the last day is used.

## Notes
TM-4. "Custom" = every N days, weeks or months, or chosen weekdays (assumption). Checklists come from S63.

## Test plan
- Unit: date generation for each rule type, idempotency.
- E2E (Playwright): not applicable.
