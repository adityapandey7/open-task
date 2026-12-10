---
id: S23
epic: E02
title: Customise workspace statuses
status: done
ui: true
size: M
depends_on: [S16]
mockup: "docs/epics/E02-client-work/mockups/S23-custom-statuses.html"
---

## User story
As an Admin, I want to edit statuses, so that they match how my agency works.

## Acceptance criteria
- **Given** an Admin **When** adding, renaming or reordering statuses **Then** tasks and dropdowns reflect it.
- **Given** a status in use **When** removed **Then** a replacement must be chosen.
- **Given** a renamed system status (for example Completed) **When** counts run **Then** behaviour follows its category, not its name.
- **Given** a non-Admin **When** editing statuses **Then** it is denied.

## Notes
The setting for which status follows client approval is added in S37.

## Test plan
- Unit: category behaviour and replacement on removal.
- E2E (Playwright): one test per acceptance criterion.

## Approval (2026-12-09)
Mockup approved by delegation, not reviewed by the user. Choices: docs/DELEGATED-DECISIONS.md.
