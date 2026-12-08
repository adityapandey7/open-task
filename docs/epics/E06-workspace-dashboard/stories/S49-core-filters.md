---
id: S49
epic: E06
title: Core combinable filters
status: ready
ui: true
size: M
depends_on: [S17]
mockup: ""
---

## User story
As a team member, I want to combine filters, so that I can narrow tasks to what matters.

## Acceptance criteria
- **Given** filters for client, project, assignee, assigned by, status and priority **When** combined **Then** only tasks matching all show.
- **Given** a filtered page URL **When** reloaded **Then** filters persist.
- **Given** a filter value the user may not access **When** forced in the URL **Then** no data is returned.

## Notes
WD-1.

## Test plan
- Unit: query builder and access scoping.
- E2E (Playwright): one test per acceptance criterion.
