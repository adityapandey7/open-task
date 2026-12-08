---
id: S55
epic: E06
title: Kanban view
status: ready
ui: true
size: M
depends_on: [S23, S49]
mockup: ""
---

## User story
As a team member, I want a Kanban board, so that I can see and move work by status.

## Acceptance criteria
- **Given** filtered tasks **When** Kanban is chosen **Then** columns follow workspace status order.
- **Given** a permitted user **When** moving a card (drag or menu) **Then** status saves.
- **Given** an unpermitted move **When** attempted **Then** the card returns with a message.

## Notes
TM-6. The menu option keeps it usable on mobile and by keyboard.

## Test plan
- Unit: move permission checks.
- E2E (Playwright): one test per acceptance criterion.
