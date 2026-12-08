---
id: S66
epic: E08
title: Set up recurring tasks and filter them
status: ready
ui: true
size: M
depends_on: [S49, S65]
mockup: ""
---

## User story
As a team member, I want to set and filter recurring tasks, so that I can manage routine work.

## Acceptance criteria
- **Given** a permitted user **When** setting, editing or stopping a rule **Then** future instances follow it and past ones are unchanged.
- **Given** the recurring or one-time filter **When** applied **Then** results match.
- **Given** a user without edit rights **When** changing a rule **Then** it is denied.

## Notes
TM-4, WD-1.

## Test plan
- Unit: rule edits do not alter past instances.
- E2E (Playwright): one test per acceptance criterion.
