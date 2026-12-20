---
id: S78
epic: E09
title: Export view to CSV and Excel
status: done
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

## Progress
- 2026-12-19: built: `GET /api/export?<list query>&format=csv|xlsx` (`src/app/api/export/route.ts`), `src/lib/export-file.ts` (columns, cap, formats, file name), `src/server/work/export.ts` (`openExport`, `mayExport`), `src/server/export/write-file.ts` (CSV stream, one-sheet workbook), data layer `tasks.exportRows` (keyset, 1,000 per page), new action `export.manage` (Admin all, Manager assigned clients), `ExportControl` on the Tasks list (menu, preparing, ready toast, too-many-rows confirm, empty view, error, denied), `write-excel-file` 4.1.20 (MIT). S79 adds `pdf` to `EXPORT_FORMATS`/`FORMAT_FILES`, one item in `FORMATS` of the control and a branch in the route. Tests: unit `export-file`, integration `export` plus a probe in `portal-scope` and the timing test in `dashboard-perf`, `e2e/export.spec.ts` (10 tests, both projects, repeated 3 times). Decisions are in DELEGATED-DECISIONS under "E09 S78 build decisions".
