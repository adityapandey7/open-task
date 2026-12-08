---
id: S85
epic: E10
title: Reply to a notification email to update
status: ready
ui: true
size: M
depends_on: [S60, S83, S84]
mockup: ""
---

## User story
As a task owner, I want to reply to a notification to update a task, so that I do not need to open the app.

## Acceptance criteria
- **Given** the owner replies "Need 2 more days" **When** processed **Then** the due date moves immediately, is logged, and shows the email source with a link.
- **Given** unclear text **When** matched **Then** it is added as an Internal comment and nothing else changes.
- **Given** a sender without edit rights or a client **When** replying **Then** no field changes.
- **Given** a reply asking to reassign or delete **When** processed **Then** neither happens.

## Notes
SC-2. User decision: a new due date from the owner applies immediately and is logged. A reported "Done" is handled by S86 and never closes the task by itself.

## Test plan
- Unit: permission checks per sender and intent.
- E2E (Playwright): one test per acceptance criterion with the fake inbound provider.
