---
id: S51
epic: E06
title: Group tasks
status: done
ui: true
size: S
depends_on: [S49]
mockup: docs/epics/E06-workspace-dashboard/mockups/S51-group-tasks.html
---

## User story
As a Manager, I want to group tasks, so that I can compare by client, person, status or project.

## Acceptance criteria
- **Given** a task view **When** grouped by client, assignee, status or project **Then** tasks sit under correct headings with counts.
- **Given** active filters **When** grouping **Then** filters still apply.

## Notes
WD-4.

## Test plan
- Unit: grouping and counts.
- E2E (Playwright): one test per acceptance criterion.

## Progress
- Built: `src/lib/task-groups.ts` (choices, group ordering, page slicing, wording); `tasks.groupCounts(filter, by)` in the data layer (one groupBy plus names of those groups only), `TaskFilter.inGroup`, `TaskLine.assignedBy`; `taskPage(..., group)` builds a grouped page (rows by group then due date, 25 a page, a group may continue; throws if headings and rows disagree); `filteredTasks` returns `groupFailed`; `GroupBy` control (popover / bottom sheet), `TaskTable` (headings, "continued", "Continues on page N"), group loading placeholder and `GroupFailure` (state 13), on `/tasks` and `/dashboard`; `group=owner` is dropped with the notice "The grouping was removed".
- Tests: `tests/unit/task-groups.test.ts`, `tests/integration/task-groups.test.ts` (ordering, filters, continuation, Manager/Member/other-workspace isolation, count mismatch), portal-scope probes now pass `group=`, grouped timing in `dashboard-perf.test.ts` (bound 100 ms, measured 17-30 ms), `e2e/group-tasks.spec.ts`.
- Deviations: state 13 (grouped list failed) has no e2e screenshot, the failure cannot be provoked from the browser; covered by integration tests. The first-load placeholder (state 11) still shows the generic skeleton under the placeholder headings. The "Owner by Arjun" sub-line in the by-client table is not drawn.
