---
id: S79
epic: E09
title: Export view to PDF
status: done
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

## Progress (2026-12-20)
- Built: `pdfkit` 0.21.0 (MIT, in `serverExternalPackages`), bundled Geist-Regular (OFL) in `src/server/export/fonts/`, `src/server/export/write-pdf.ts`, `format=pdf` in `/api/export`, PDF item in the Export menu.
- Tests: unit (rows once, ranges join, empty and odd text), `e2e/export-pdf.spec.ts` (one per AC); S78 expectations updated (PDF is now a format; the unknown-format check uses `docx`).
- `npm run verify` (2026-12-20, exit 0, all steps). Earlier runs failed in unrelated specs (calendar, recurring-setup, then dozens at random): the first two pass alone; the later ones came from another test run on the same database, port and `test-results` folder at the same time (EADDRINUSE on 5434, vanished trace files). The last run had the machine to itself.
- Not done: no rendered-page look at the PDF against the mockup (no page-to-image tool here); layout is covered by the unit test (every row once, ranges join, page count equals page objects).
- Deviations: heading omits workspace name, filter summary and exporter name; dates are ISO as in the CSV.

- No PDF timing test exists: the performance budget step does not time a 5,000-row PDF (see the E09 retro).
