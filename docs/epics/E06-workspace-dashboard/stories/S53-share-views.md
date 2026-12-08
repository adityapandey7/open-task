---
id: S53
epic: E06
title: Share saved views with the team
status: ready
ui: true
size: S
depends_on: [S52]
mockup: ""
---

## User story
As a Manager, I want to share a view, so that the team looks at work the same way.

## Acceptance criteria
- **Given** a saved view **When** shared with the team **Then** permitted internal users can open it.
- **Given** a recipient with narrower access **When** opening it **Then** they see only their own permitted tasks.
- **Given** a Client **When** requesting it **Then** it is denied.

## Notes
WD-2.

## Test plan
- Unit: results scoped to the viewer, not the creator.
- E2E (Playwright): one test per acceptance criterion.
