---
id: S74
epic: E09
title: Upload CSV or Excel for import
status: done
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

## Progress
- 2026-12-19: built so far: migration `20261219600000_import_upload` (applied, client generated), `ImportBatch` and `ImportRow` in `MODEL_SCOPES` and the guard/isolation/database/portal-scope test lists, `import.manage` action and the Import area, `src/lib/tabular.ts`, `src/lib/import-file.ts`, `src/server/import/*` (parse, zip guard), `src/server/work/imports.ts`, `POST /api/import/upload`, the page `/settings/import` with every mockup state, unit and integration tests, `e2e/import-upload.spec.ts`. E2E spec 114/114 at `--repeat-each=3` (both projects); typecheck, lint and full Vitest (135 files, 2793 tests) pass. Remaining: full Playwright and `npm run test:perf` results (see the report), then review.
