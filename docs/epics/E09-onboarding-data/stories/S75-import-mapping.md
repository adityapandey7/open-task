---
id: S75
epic: E09
title: Map columns and preview
status: done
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

## Progress
- 2026-12-19: built: migration `20261219700000_import_mapping` (applied, client generated), `src/lib/import-mapping.ts`, `src/lib/import-validate.ts`, `src/server/work/import-mapping.ts` (`openImportMapping`, `previewImport`, `saveImportMapping`, `importLookups`), data layer `imports.saveMapping`, page `/settings/import/map?batch=<id>` (page, loading, error, actions, `import-map.tsx`), CSS, and the S74 Continue link. Tests: unit (`import-mapping`, `import-validate`), integration (`import-mapping`, 19 tests), `e2e/import-mapping.spec.ts` (23 tests, 252/252 with `import-upload.spec.ts` at `--repeat-each=3`, both projects), probes and guard lists updated. Final runs: typecheck clean, lint 0 errors, full Vitest 138 files / 2845 tests pass, full Playwright 1436 passed, `npm run test:perf` exit 0 (5 passed). Decisions are in DELEGATED-DECISIONS under "E09 S75 build decisions".
