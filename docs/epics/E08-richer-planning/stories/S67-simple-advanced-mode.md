---
id: S67
epic: E08
title: Simple and Advanced mode
status: ready
ui: true
size: S
depends_on: [S16]
mockup: ""
---

## User story
As an Admin, I want Simple mode by default, so that the product stays easy until I need more.

## Acceptance criteria
- **Given** a new workspace **When** opened **Then** it is in Simple mode with advanced controls hidden.
- **Given** an Admin **When** switching to Advanced **Then** custom fields become available.
- **Given** a switch back to Simple **When** done **Then** data is kept.
- **Given** a non-Admin **When** switching **Then** it is denied.

## Notes
TM-9. Dependencies and automations are V2. Field definition arrives in S68.

## Test plan
- Unit: mode gating and permissions.
- E2E (Playwright): one test per acceptance criterion.
