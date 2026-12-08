---
id: S39
epic: E04
title: Portal Activity log
status: ready
ui: true
size: S
depends_on: [S33, S37]
mockup: ""
---

## User story
As a client, I want an activity log of shared work, so that I can see what happened and when.

## Acceptance criteria
- **Given** shared changes **When** a client opens Activity **Then** they are listed with who and when.
- **Given** Internal changes or comments **When** listed **Then** they do not appear.

## Notes
Only client-visible events.

## Test plan
- Unit: event filtering by visibility and company.
- E2E (Playwright): one test per acceptance criterion.
