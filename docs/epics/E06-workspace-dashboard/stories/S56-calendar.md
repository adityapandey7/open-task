---
id: S56
epic: E06
title: Calendar view
status: ready
ui: true
size: M
depends_on: [S49]
mockup: ""
---

## User story
As a team member, I want a calendar, so that I can see deadlines over a month.

## Acceptance criteria
- **Given** tasks with due dates **When** Calendar is chosen **Then** they appear on those dates by month.
- **Given** filters **When** applied **Then** the calendar respects them.

## Notes
TM-6.

## Test plan
- Unit: month grid and time zone placement.
- E2E (Playwright): one test per acceptance criterion.
