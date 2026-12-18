---
id: S77
epic: E09
title: Import from Google Sheets
status: mockup-approved
ui: true
size: S
depends_on: [S76]
mockup: "docs/epics/E09-onboarding-data/mockups/S77-import-google-sheets.html"
---

## User story
As an importer, I want to import from a Google Sheet link, so that I do not have to download it first.

## Acceptance criteria
- **Given** an accessible sheet link **When** submitted **Then** its columns enter the same mapping step.
- **Given** a private, invalid or non-Google URL **When** submitted **Then** nothing is fetched into tasks and an error shows.

## Notes
TM-7. Link-shared sheet with no Google account connection (assumption). Fetch behind an adapter, faked in tests; restrict fetches to Google hosts.

## Test plan
- Unit: URL validation.
- E2E (Playwright): one test per acceptance criterion with the fake fetcher.
