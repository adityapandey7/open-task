---
id: S82
epic: E10
title: Create task from forwarded email
status: done
ui: true
size: M
depends_on: [S20, S21, S81]
mockup: docs/epics/E10-smart-capture/mockups/S82-task-from-email.html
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

## Progress note
Built (UI, ingest seam, data layer, migration `20261221100000_email_tasks`). Tests: `tests/unit/email-task.test.ts`, `tests/integration/email-task.test.ts`, `e2e/email-task.spec.ts` (14 tests, both projects, repeat-each 3 passed).
Decisions and deviations:
- Email files become Deliverable versions (existing upload rules); no separate Attachments panel.
- The task-to-message link is `InboundMessage.taskId` (partial unique index per task for CREATED); no `ActivityEntry.sourceMessageId`.
- "Needs triage" is derived (a CREATED message and no client); the owner is the project client's first active Manager, else the first active Admin.
- A Member/Guest owner is offered no clients in Set client (limited by `listClients`).
- Quick-filter chips show only when the viewer has email-created tasks or a filter is on.
- No notification is sent to the owner; task deletion does not exist, so "removed" is body = null.
