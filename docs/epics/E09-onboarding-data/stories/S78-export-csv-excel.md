---
id: S78
epic: E09
title: Export view to CSV and Excel
status: mockup-approved
ui: true
size: S
depends_on: [S50]
mockup: "docs/epics/E09-onboarding-data/mockups/S78-export-csv-excel.html"
---

## User story
As a Manager, I want to export a view, so that I can use it outside the product.

## Acceptance criteria
- **Given** a filtered view **When** exported to CSV or Excel **Then** the file contains exactly those permitted tasks.
- **Given** text starting with a formula character **When** exported **Then** it is not executed as a formula.

## Notes
WD-7.

## Test plan
- Unit: scoping and formula escaping.
- E2E (Playwright): one test per acceptance criterion.
