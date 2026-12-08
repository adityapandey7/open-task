---
id: S54
epic: E06
title: Bulk edit status, assignee, dates
status: ready
ui: true
size: M
depends_on: [S23, S49]
mockup: ""
---

## User story
As a Manager, I want to edit many tasks at once, so that housekeeping is quick.

## Acceptance criteria
- **Given** selected tasks **When** status, assignee or dates are changed in bulk **Then** each updates and is logged.
- **Given** some tasks the user may not edit **When** applied **Then** those are skipped and reported.
- **Given** a bulk status change to Completed **When** applied **Then** a confirmation is required first.

## Notes
WD-3.

## Test plan
- Unit: partial permission handling and logging.
- E2E (Playwright): one test per acceptance criterion.
