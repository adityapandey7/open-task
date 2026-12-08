---
id: S63
epic: E08
title: Checklists
status: ready
ui: true
size: S
depends_on: [S16]
mockup: ""
---

## User story
As a team member, I want checklists on tasks, so that I can track steps.

## Acceptance criteria
- **Given** a permitted user **When** adding, ticking or removing checklist items **Then** progress updates.
- **Given** a Client **When** viewing a shared task **Then** the checklist is hidden.

## Notes
TM-5.

## Test plan
- Unit: progress calculation and client serialisation.
- E2E (Playwright): one test per acceptance criterion.
