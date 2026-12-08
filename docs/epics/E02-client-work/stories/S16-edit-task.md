---
id: S16
epic: E02
title: Task detail, edit and reassign
status: ready
ui: true
size: M
depends_on: [S15]
mockup: ""
---

## User story
As a team member, I want to view and update a task, so that it reflects the current state.

## Acceptance criteria
- **Given** an Admin or Manager **When** they edit title, description, owner, status, priority, start date, due date or visibility **Then** it saves and is logged.
- **Given** a Member **When** editing a task they own **Then** status and dates save; on another's task it is denied.
- **Given** a Guest **When** opening an unassigned task **Then** it is not found; on their own they can change status and dates only.
- **Given** a due date before the start date **When** saved **Then** it is rejected.

## Notes
TM-1, TM-2. Task deletion is not in scope (open question).

## Test plan
- Unit: field-level permissions and date validation.
- E2E (Playwright): one test per acceptance criterion.
