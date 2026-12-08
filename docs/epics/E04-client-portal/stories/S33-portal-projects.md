---
id: S33
epic: E04
title: Portal Projects and shared task view
status: ready
ui: true
size: M
depends_on: [S31]
mockup: ""
---

## User story
As a client, I want to see shared work by project, so that I know where things stand.

## Acceptance criteria
- **Given** Shared tasks **When** a client opens Projects **Then** they are listed by project with status and due date.
- **Given** a shared task **When** a client opens it **Then** only Shared fields, deliverables and comments show, with no editing of status or dates.
- **Given** a client comment **When** posted **Then** it is Shared and visible to the team.

## Notes
List only, no timeline (assumption).

## Test plan
- Unit: client serialisation of tasks.
- E2E (Playwright): one test per acceptance criterion.
