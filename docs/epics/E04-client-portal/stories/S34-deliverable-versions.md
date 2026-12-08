---
id: S34
epic: E04
title: Deliverable version history
status: ready
ui: true
size: S
depends_on: [S22]
mockup: ""
---

## User story
As a team member or client, I want deliverable versions, so that it is clear what was reviewed.

## Acceptance criteria
- **Given** an existing deliverable **When** a new file or link is added **Then** it becomes the next version and earlier ones stay viewable.
- **Given** an approved version **When** viewing history **Then** who decided and when is shown against that version.

## Notes
CP-4. The decision record is written by S37; the second criterion is fully exercised once S37 exists (seed a decision record in tests until then).

## Test plan
- Unit: version numbering and decision linkage.
- E2E (Playwright): one test per acceptance criterion.
