---
id: S29
epic: E03
title: Quick-add box with preview
status: ready
ui: true
size: S
depends_on: [S25, S28]
mockup: ""
---

## User story
As a team member, I want to check parsed fields before saving, so that mistakes are caught.

## Acceptance criteria
- **Given** typed text **When** parsed **Then** a preview shows editable fields before saving.
- **Given** a flagged field that is required **When** saving **Then** the user must resolve it.
- **Given** a Client or Guest **When** on any page **Then** quick add is not available.

## Notes
MW-2. Task creation rules from S15 apply.

## Test plan
- Unit: required-field handling.
- E2E (Playwright): one test per acceptance criterion.
