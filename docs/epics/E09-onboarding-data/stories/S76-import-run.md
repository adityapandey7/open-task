---
id: S76
epic: E09
title: Run import with error report
status: done
ui: true
size: M
depends_on: [S14, S75]
mockup: "docs/epics/E09-onboarding-data/mockups/S76-import-run.html"
---

## User story
As an importer, I want the import run with a report, so that I know what was created and what was not.

## Acceptance criteria
- **Given** a valid preview **When** confirmed **Then** tasks are created with source "import".
- **Given** invalid rows **When** run **Then** they are skipped and listed with reasons.
- **Given** a Manager **When** rows reference unassigned clients **Then** those rows are rejected.

## Notes
TM-7.

## Test plan
- Unit: creation, skip reasons, scoping.
- E2E (Playwright): one test per acceptance criterion.

## Progress
- 2026-12-19: built: migration `20261219800000_import_run` (applied), `src/lib/import-run.ts`, `src/server/work/import-run.ts` (open, poll, start, resume, the chunk job, the report), `hasLiveJob` in jobs, data layer `imports.*` run methods, `GET /api/import/report`, page `/settings/import/run?batch=<id>` (page, loading, error, actions, `import-run.tsx`), CSS, map page Continue now opens step 3. Tests: unit `import-run`, integration `import-run` (23), `import-perf` (timing project), `e2e/import-run.spec.ts` (15 tests; S75 spec updated for the new navigation). Perf: 5,000 rows in 26 chunks took 20.7 s, bound 40 s (`SERVER_BUDGET_MS.import`). Decisions are in DELEGATED-DECISIONS under "E09 S76 build decisions".
