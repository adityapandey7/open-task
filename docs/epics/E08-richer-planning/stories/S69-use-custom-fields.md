---
id: S69
epic: E08
title: Fill and filter custom fields
status: ready
ui: true
size: M
depends_on: [S49, S68]
mockup: ""
---

## User story
As a team member, I want to fill and filter custom fields, so that I can use that information.

## Acceptance criteria
- **Given** a defined field **When** an editor fills it **Then** the value validates by type and is logged.
- **Given** a field value filter **When** combined with others **Then** results match.
- **Given** a Client **When** viewing a shared task **Then** custom fields are hidden.

## Notes
WD-1.

## Test plan
- Unit: type validation and filtering.
- E2E (Playwright): one test per acceptance criterion.
