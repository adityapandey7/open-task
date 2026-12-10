---
id: S20
epic: E02
title: Activity history on a task
status: done
ui: true
size: S
depends_on: [S16]
mockup: "docs/epics/E02-client-work/mockups/S20-task-history.html"
---

## User story
As a team member, I want a task's history, so that I know what changed and why.

## Acceptance criteria
- **Given** a changed task **When** history is opened **Then** entries show who, when, what and source, newest first.
- **Given** a user without access to the task **When** requesting history **Then** it is denied.

## Notes
TM-11. Uses the log from S14.

## Test plan
- Unit: ordering and access.
- E2E (Playwright): one test per acceptance criterion.

## Approval (2026-12-09)
Mockup approved by delegation, not reviewed by the user. Choices: docs/DELEGATED-DECISIONS.md.
