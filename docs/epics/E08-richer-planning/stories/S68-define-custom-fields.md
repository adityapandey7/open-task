---
id: S68
epic: E08
title: Define custom fields
status: ready
ui: true
size: M
depends_on: [S67]
mockup: ""
---

## User story
As an Admin, I want to define custom fields, so that tasks capture what my business needs.

## Acceptance criteria
- **Given** Advanced mode **When** an Admin defines a text, number, date or dropdown field **Then** it is available on tasks.
- **Given** a non-Admin **When** defining fields **Then** it is denied.

## Notes
TM-9.

## Test plan
- Unit: definition validation and permissions.
- E2E (Playwright): one test per acceptance criterion.
