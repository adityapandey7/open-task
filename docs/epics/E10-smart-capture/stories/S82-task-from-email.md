---
id: S82
epic: E10
title: Create task from forwarded email
status: ready
ui: true
size: M
depends_on: [S20, S21, S81]
mockup: ""
---

## User story
As a team member, I want forwarded mail to become a task, so that requests are not lost.

## Acceptance criteria
- **Given** an allowed sender mails a project address **When** processed **Then** an Internal task is created in that project with subject, body and attachments.
- **Given** a workspace address **When** the sender maps to one client **Then** that client is set; otherwise it is left blank and marked "Needs triage".
- **Given** the task **When** viewed **Then** its source shows with a link to the original.

## Notes
SC-1. Task owner = the project's client Manager, else the Admin (assumption).

## Test plan
- Unit: field mapping and client resolution.
- E2E (Playwright): one test per acceptance criterion.
