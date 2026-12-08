---
id: S51
epic: E06
title: Group tasks
status: ready
ui: true
size: S
depends_on: [S49]
mockup: ""
---

## User story
As a Manager, I want to group tasks, so that I can compare by client, person, status or project.

## Acceptance criteria
- **Given** a task view **When** grouped by client, assignee, status or project **Then** tasks sit under correct headings with counts.
- **Given** active filters **When** grouping **Then** filters still apply.

## Notes
WD-4.

## Test plan
- Unit: grouping and counts.
- E2E (Playwright): one test per acceptance criterion.
