---
id: S52
epic: E06
title: Personal saved views
status: ready
ui: true
size: M
depends_on: [S25, S50, S51]
mockup: ""
---

## User story
As a team member, I want to save filtered views, so that I can return to them quickly.

## Acceptance criteria
- **Given** filters and grouping on the dashboard or My Work **When** saved with a name **Then** the view restores them.
- **Given** a personal view **When** another user lists views **Then** it is not shown.
- **Given** a saved view **When** its creator renames or deletes it **Then** the list updates.

## Notes
WD-2, MW-4. Includes adding filters to My Work.

## Test plan
- Unit: view serialisation and ownership.
- E2E (Playwright): one test per acceptance criterion.
