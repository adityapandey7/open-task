---
id: S83
epic: E10
title: Match inbound email to a task
status: ready
ui: false
size: S
depends_on: [S82]
mockup: ""
---

## User story
As a team member, I want replies matched to the right task, so that updates land where they belong.

## Acceptance criteria
- **Given** [#T-245] in the subject **When** matching **Then** that task is chosen.
- **Given** no ID but a known thread **When** matching **Then** the thread's task is chosen.
- **Given** neither **When** matching **Then** no existing task is updated; the sender mapping only suggests the client.
- **Given** a task ID from another workspace or one the sender may not access **When** matching **Then** it does not match.

## Notes
No AI content matching.

## Test plan
- Unit: one test per matching step and refusal.
- E2E (Playwright): not applicable.
