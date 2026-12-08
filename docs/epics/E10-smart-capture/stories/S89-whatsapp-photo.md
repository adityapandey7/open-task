---
id: S89
epic: E10
title: WhatsApp photo reply
status: ready
ui: true
size: S
depends_on: [S21, S88]
mockup: ""
---

## User story
As a staff member, I want to send a photo on WhatsApp, so that proof of work is attached to the task.

## Acceptance criteria
- **Given** a photo replying to a task reminder **When** processed **Then** it is attached to that task with source "WhatsApp" and stays Internal.
- **Given** no identifiable task **When** received **Then** the photo is not stored and the sender is asked for the ID.

## Notes
SC-3. File limits from S21 apply.

## Test plan
- Unit: attach and discard paths.
- E2E (Playwright): one test per UI-observable criterion.
