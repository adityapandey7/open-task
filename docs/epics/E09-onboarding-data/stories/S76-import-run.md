---
id: S76
epic: E09
title: Run import with error report
status: mockup-approved
ui: true
size: M
depends_on: [S14, S75]
mockup: "docs/epics/E09-onboarding-data/mockups/S76-import-run.html"
---

## User story
As an importer, I want the import run with a report, so that I know what was created and what was not.

## Acceptance criteria
- **Given** a valid preview **When** confirmed **Then** tasks are created with source "import".
- **Given** invalid rows **When** run **Then** they are skipped and listed with reasons.
- **Given** a Manager **When** rows reference unassigned clients **Then** those rows are rejected.

## Notes
TM-7.

## Test plan
- Unit: creation, skip reasons, scoping.
- E2E (Playwright): one test per acceptance criterion.
