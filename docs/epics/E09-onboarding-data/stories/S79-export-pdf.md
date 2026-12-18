---
id: S79
epic: E09
title: Export view to PDF
status: mockup-approved
ui: true
size: S
depends_on: [S78]
mockup: "docs/epics/E09-onboarding-data/mockups/S79-export-pdf.html"
---

## User story
As a Manager, I want a PDF of a view, so that I can share a readable copy.

## Acceptance criteria
- **Given** a filtered view **When** exported to PDF **Then** it lists the same tasks with headings and date.
- **Given** a long list **When** exported **Then** pages break without losing rows.

## Notes
WD-7.

## Test plan
- Unit: row count in generated PDF.
- E2E (Playwright): one test per acceptance criterion.
