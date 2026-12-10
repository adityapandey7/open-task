---
id: S13
epic: E02
title: Projects under a client
status: done
ui: true
size: S
depends_on: [S12]
mockup: "docs/epics/E02-client-work/mockups/S13-projects.html"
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

## Approval (2026-12-09)
Mockup approved by delegation, not reviewed by the user. Choices: docs/DELEGATED-DECISIONS.md.
