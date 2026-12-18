---
id: S74
epic: E09
title: Upload CSV or Excel for import
status: mockup-approved
ui: true
size: M
depends_on: [S17, S21]
mockup: "docs/epics/E09-onboarding-data/mockups/S74-import-upload.html"
---

## User story
As an Admin or Manager, I want to upload a spreadsheet, so that I can bring in existing work.

## Acceptance criteria
- **Given** an Admin or Manager with a CSV or Excel file **When** uploaded **Then** headers and sample rows show.
- **Given** an unreadable, empty or oversized file **When** uploaded **Then** a clear error shows.
- **Given** another role **When** importing **Then** it is denied.

## Notes
TM-7.

## Test plan
- Unit: parsers with good and bad fixtures.
- E2E (Playwright): one test per acceptance criterion.
