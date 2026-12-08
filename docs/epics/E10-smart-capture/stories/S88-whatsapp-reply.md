---
id: S88
epic: E10
title: WhatsApp reply-to-update
status: ready
ui: true
size: M
depends_on: [S86, S87]
mockup: ""
---

## User story
As a staff member, I want to reply on WhatsApp to update a task, so that updating takes seconds.

## Acceptance criteria
- **Given** a reply to a single-task reminder from the registered number **When** "Done" is sent **Then** the S86 confirmation is raised and the task stays open.
- **Given** "Need 2 more days" from the owner **When** processed **Then** the due date moves immediately and is logged with source "WhatsApp".
- **Given** an unknown number **When** it messages **Then** nothing is read into any task.
- **Given** the task cannot be determined **When** processed **Then** the sender is asked for the task ID.

## Notes
SC-3. User decisions: "Done" waits for a person to confirm in the app; a new due date from the owner applies immediately and is logged. Parsing uses S84.

## Test plan
- Unit: number mapping, task resolution, intents.
- E2E (Playwright): one test per UI-observable criterion with the fake provider.
