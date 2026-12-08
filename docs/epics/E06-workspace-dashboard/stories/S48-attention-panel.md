---
id: S48
epic: E06
title: Attention panel
status: ready
ui: true
size: S
depends_on: [S47]
mockup: ""
---

## User story
As a Manager, I want problem tasks highlighted, so that I can act before they slip.

## Acceptance criteria
- **Given** tasks that are overdue, in review more than 3 days, pending client approval or not updated for 7 days **When** viewing **Then** each appears in its group.
- **Given** a completed task **When** viewing **Then** it appears in none.

## Notes
Only permitted tasks.

## Test plan
- Unit: threshold boundaries.
- E2E (Playwright): one test per acceptance criterion.
