---
id: S87
epic: E10
title: WhatsApp task reminders
status: ready
ui: true
size: S
depends_on: [S40, S41, S45, S59]
mockup: ""
---

## User story
As a staff member, I want WhatsApp reminders, so that I see due work where I already am.

## Acceptance criteria
- **Given** an opted-in staff user with a due task **When** the reminder runs **Then** a WhatsApp message naming the task and its ID is sent.
- **Given** opt-out, completed task or channel off **When** it runs **Then** nothing is sent.

## Notes
SC-3. One task per reminder so a reply is unambiguous (assumption). The mockup covers message content.

## Test plan
- Unit: eligibility rules.
- E2E (Playwright): run the job and assert fake provider records.
