---
id: S22
epic: E02
title: Deliverable as file or link
status: done
ui: true
size: S
depends_on: [S16, S21]
mockup: "docs/epics/E02-client-work/mockups/S22-deliverable.html"
---

## User story
As a task owner, I want to attach a deliverable, so that it can be reviewed.

## Acceptance criteria
- **Given** a permitted user **When** attaching a file or a link as deliverable **Then** it shows on the task.
- **Given** an invalid or non-http(s) link **When** saved **Then** it is rejected.
- **Given** a user without edit rights **When** attaching **Then** it is denied.

## Notes
The server does not fetch or preview links (assumption). Versions come in S34.

## Test plan
- Unit: link validation and permissions.
- E2E (Playwright): one test per acceptance criterion.

## Approval (2026-12-09)
Mockup approved by delegation, not reviewed by the user. Choices: docs/DELEGATED-DECISIONS.md.
