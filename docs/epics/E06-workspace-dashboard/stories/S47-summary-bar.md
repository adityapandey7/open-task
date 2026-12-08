---
id: S47
epic: E06
title: Dashboard summary bar and My Work toggle
status: ready
ui: true
size: M
depends_on: [S26, S37]
mockup: ""
---

## User story
As a Manager, I want summary counts and a toggle to My Work, so that I can see workspace health quickly.

## Acceptance criteria
- **Given** an Admin or Manager **When** opening the dashboard **Then** open, due today, overdue, waiting for client approval and completed this week counts show for permitted tasks.
- **Given** a count is clicked **When** the list updates **Then** it matches the number.
- **Given** a Manager **When** toggling **Then** they move between My Work and the dashboard.
- **Given** a Member, Guest or Client **When** opening the dashboard URL **Then** it is denied.

## Notes
Includes the main task view (list from S17).

## Test plan
- Unit: count queries per role.
- E2E (Playwright): one test per acceptance criterion.
