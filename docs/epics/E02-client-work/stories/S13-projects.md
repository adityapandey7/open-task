---
id: S13
epic: E02
title: Projects under a client
status: ready
ui: true
size: S
depends_on: [S12]
mockup: ""
---

## User story
As an Admin or Manager, I want projects under a client, so that tasks are grouped by engagement.

## Acceptance criteria
- **Given** a client **When** an Admin or its assigned Manager adds a project **Then** it appears under that client.
- **Given** a Manager not assigned to the client **When** they open the project **Then** it is not found.

## Notes
"Project/service" is treated as one thing (assumption).

## Test plan
- Unit: project access by assignment.
- E2E (Playwright): one test per acceptance criterion.
