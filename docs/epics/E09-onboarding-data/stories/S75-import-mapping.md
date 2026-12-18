---
id: S75
epic: E09
title: Map columns and preview
status: mockup-approved
ui: true
size: M
depends_on: [S74]
mockup: "docs/epics/E09-onboarding-data/mockups/S75-import-mapping.html"
---

## User story
As an importer, I want to map columns and preview, so that data lands in the right fields.

## Acceptance criteria
- **Given** headers **When** mapped to task fields **Then** a preview shows resulting tasks.
- **Given** unknown clients, people or statuses, or invalid dates **When** previewing **Then** those rows are flagged.
- **Given** title is unmapped **When** continuing **Then** it is blocked.

## Notes
TM-7.

## Test plan
- Unit: mapping and row validation.
- E2E (Playwright): one test per acceptance criterion.
