---
id: S37
epic: E04
title: Approve, request changes, comment
status: ready
ui: true
size: M
depends_on: [S36]
mockup: ""
---

## User story
As a client, I want to approve, request changes or comment, so that the team knows my decision.

## Acceptance criteria
- **Given** a pending approval **When** a client approves **Then** it closes with who and when, and the task moves to the workspace's post-approval status, which is Completed by default.
- **Given** "Request changes" without a comment **When** submitted **Then** it is rejected; with one, the task moves to Changes requested and the owner sees the note.
- **Given** a comment only **When** submitted **Then** the approval stays pending.
- **Given** an already decided or superseded version **When** a second decision arrives **Then** it is refused.
- **Given** a Member or Guest **When** deciding **Then** it is denied; an Admin or assigned Manager's decision is recorded under their name.
- **Given** an Admin **When** they choose a different post-approval status for the workspace **Then** later approvals move tasks to it, and a non-Admin cannot change the setting.

## Notes
User decision: client approval moves the task to Completed by default, configurable per workspace. The mockup must cover the Admin setting as well as the client actions.

## Test plan
- Unit: decision state machine, post-approval status setting and permissions.
- E2E (Playwright): one test per acceptance criterion.
