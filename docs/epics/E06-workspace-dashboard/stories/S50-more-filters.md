---
id: S50
epic: E06
title: Due range, approval state and tag filters
status: ready
ui: true
size: S
depends_on: [S18, S37, S49]
mockup: ""
---

## User story
As a team member, I want to filter by dates, approval state and tags, so that I can find specific work.

## Acceptance criteria
- **Given** "this week", "overdue" or a custom range **When** applied **Then** results match.
- **Given** an approval state or tag **When** combined with other filters **Then** results match all.

## Notes
WD-1. Weeks start Monday (assumption).

## Test plan
- Unit: date range boundaries.
- E2E (Playwright): one test per acceptance criterion.
