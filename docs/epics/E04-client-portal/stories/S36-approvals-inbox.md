---
id: S36
epic: E04
title: Approvals inbox with preview
status: ready
ui: true
size: M
depends_on: [S35]
mockup: ""
---

## User story
As a client, I want an approvals inbox with previews, so that I can review what is waiting on me.

## Acceptance criteria
- **Given** pending approvals **When** a client opens the inbox **Then** only their company's are listed.
- **Given** an image or PDF **When** opened **Then** it previews; other files download and links open in a new tab.
- **Given** none pending **When** opened **Then** an empty state shows.

## Notes
CP-2.

## Test plan
- Unit: inbox scoping and preview type selection.
- E2E (Playwright): one test per acceptance criterion.
