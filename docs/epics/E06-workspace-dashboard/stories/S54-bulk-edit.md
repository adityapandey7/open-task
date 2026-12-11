---
id: S54
epic: E06
title: Bulk edit status, assignee, dates
status: done
ui: true
size: M
depends_on: [S23, S49]
mockup: docs/epics/E06-workspace-dashboard/mockups/S54-bulk-edit.html
---

## User story
As a Manager, I want to edit many tasks at once, so that housekeeping is quick.

## Acceptance criteria
- **Given** selected tasks **When** status, assignee or dates are changed in bulk **Then** each updates and is logged.
- **Given** some tasks the user may not edit **When** applied **Then** those are skipped and reported.
- **Given** a bulk status change to Completed **When** applied **Then** a confirmation is required first.

## Notes
WD-3.

## Progress
- Built: `src/server/work/bulk.ts` (`bulkUpdate`, `mayBulkEdit`, `getBulkOptions`), one transaction per task through `holdVisibleTask`, `applyStatus` (extracted from `setStatus`) and `applyFields` (the old `write` of `updateTask`, exported); result `{status:"ok", updated: keys[], skipped:[{key, reason}]}`, plus whole-request outcomes `denied`, `too-many` (cap 100), `needs-confirmation`, `invalid` (dates), `unavailable`. Pure words and helpers in `src/lib/bulk-edit.ts`. UI in `src/app/(app)/dashboard/` (`bulk-provider`, `bulk-panel`, `bulk-select`, `bulk-state`, `actions.ts`); `TaskTable`/`TaskRow` take `bulk`; `TaskListRow` now carries `version`.
- Tests: unit `bulk-edit.test.ts`; integration `bulk-edit.test.ts` (roles, partial permission, version conflict, review rule, deliverable, assignee a Manager cannot hold, date order, one activity entry per change as APP, failure isolation, cap, foreign workspace and unassigned-client keys skipped "not found"); `portal-scope.test.ts` probes; e2e `e2e/bulk-edit.spec.ts` (13 tests, both projects, `--repeat-each=3` green).
- Deviations: no "Unassigned" assignee option (a task always has exactly one owner); assignee and status pickers are native selects, not the searchable popover; the "list loading, bar disabled" state (mockup 4) is not drawn (a list change drops the selection and shows the notice; stale versions are refused per task anyway); no per-row skeleton column in the loading screen; skipped reasons are worded by the builder; states with no e2e: phone sheet apply error line, Dates "Clear" on start date.

## Test plan
- Unit: partial permission handling and logging.
- E2E (Playwright): one test per acceptance criterion.
