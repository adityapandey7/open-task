---
id: S64
epic: E08
title: Subtasks
status: ready
ui: true
size: M
depends_on: [S16, S17]
mockup: ""
---

## User story
As a team member, I want subtasks, so that larger work can be split between people.

## Acceptance criteria
- **Given** a task **When** adding a subtask **Then** it has its own single owner, status and due date under that parent and client.
- **Given** open subtasks **When** completing the parent **Then** the user is warned and must confirm.
- **Given** an Internal subtask under a Shared parent **When** a client views **Then** it is hidden.

## Notes
TM-5.

## Test plan
- Unit: parent/child rules and visibility.
- E2E (Playwright): one test per acceptance criterion.
