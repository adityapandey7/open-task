---
id: S77
epic: E09
title: Import from Google Sheets
status: done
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

## Progress
- 2026-12-19: built: `src/lib/google-sheets.ts` (strict link check, export address builder, wording), `src/server/import/sheet-fetcher.ts` (adapter, real fetcher with manual redirects, timeout, streamed size cap; fake chosen only under `E2E_TEST_CLOCK=1`), `importGoogleSheet` in `src/server/work/imports.ts` (shares `keepParsedImport` with the upload), `POST /api/import/sheet`, page `/settings/import/sheets` (page, loading, `import-sheets.tsx`, shared `import-preview.tsx`), a link on the upload screen, CSS. No migration, no new model. Tests: unit `google-sheets`, `sheet-fetcher`; integration `import-sheet` (37) plus a probe in `portal-scope`; `e2e/import-sheets.spec.ts` (18 tests, both projects, repeated 3 times). Decisions are in DELEGATED-DECISIONS under "E09 S77 build decisions".
