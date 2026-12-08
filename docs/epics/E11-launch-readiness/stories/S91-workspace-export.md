---
id: S91
epic: E11
title: Export all workspace data
status: ready
ui: true
size: M
depends_on: [S21, S45, S69]
mockup: ""
---

## User story
As an Admin, I want to export all workspace data, so that my business owns its records.

## Acceptance criteria
- **Given** an Admin **When** requesting an export **Then** a download with all workspace records and files is produced.
- **Given** another workspace's data **When** the export is inspected **Then** none is present.
- **Given** a non-Admin or an expired download link **When** accessed **Then** it is denied.

## Notes
Runs as a background job.

## Test plan
- Unit: completeness and isolation.
- E2E (Playwright): one test per acceptance criterion.
