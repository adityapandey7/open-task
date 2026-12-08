---
id: S26
epic: E03
title: 'My Work: Waiting, To review, Assigned by me'
status: ready
ui: true
size: M
depends_on: [S25]
mockup: ""
---

## User story
As a team member, I want to see what is waiting, needs review or was assigned by me, so that nothing stalls.

## Acceptance criteria
- **Given** tasks in Waiting for client or Under review that I own **When** viewing "Waiting on others" **Then** they show.
- **Given** a Manager **When** viewing "To review" **Then** Under review tasks for assigned clients show; a Member has no such section.
- **Given** tasks I assigned to others **When** viewing "Assigned by me" **Then** they show if I can still access them.

## Notes
MW-1. Match on status category, not name. "Suggested updates" is excluded (V2).

## Test plan
- Unit: section queries per role.
- E2E (Playwright): one test per acceptance criterion.
