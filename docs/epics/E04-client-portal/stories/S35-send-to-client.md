---
id: S35
epic: E04
title: Send to client for approval
status: ready
ui: true
size: M
depends_on: [S23, S31, S34]
mockup: ""
---

## User story
As an Admin or Manager, I want to send a deliverable to the client, so that they can approve it.

## Acceptance criteria
- **Given** a task with a deliverable **When** an Admin or Manager chooses "Send to client" **Then** task and deliverable become Shared, an approval is pending and status is Waiting for client.
- **Given** Internal comments on the task **When** it is shared **Then** they stay Internal.
- **Given** no deliverable or no client users **When** sending **Then** it is blocked with a reason.
- **Given** a Member or Guest **When** sending **Then** it is denied.

## Notes
Messages to the client are added in S42.

## Test plan
- Unit: state changes and guards.
- E2E (Playwright): one test per acceptance criterion.
