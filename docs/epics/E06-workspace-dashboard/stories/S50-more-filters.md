---
id: S50
epic: E06
title: Due range, approval state and tag filters
status: done
ui: true
size: S
depends_on: [S18, S37, S49]
mockup: docs/epics/E06-workspace-dashboard/mockups/S50-more-filters.html
---

## User story
As a team member, I want to filter by dates, approval state and tags, so that I can find specific work.

## Acceptance criteria
- **Given** "this week", "overdue" or a custom range **When** applied **Then** results match.
- **Given** an approval state or tag **When** combined with other filters **Then** results match all.

## Notes
WD-1. Weeks start Monday (assumption).

## Test plan
- Unit: date range boundaries.
- E2E (Playwright): one test per acceptance criterion.

## Progress
- Built: the shared `FilterBar` (`/tasks` and `/dashboard`) gains Due date (single choice: Any date, This week with the Monday-to-Sunday dates spelled out, Overdue, Custom range with From/To; `src/app/(app)/_components/due-editor.tsx`), Approval (none, pending, approved, changes requested; no search box) and Tag pickers, with chips ("Due", "Approval", "Tag"), counts and the phone sheet sections. Desktop: presets apply at once, a custom range on Apply; phone: every valid change goes to the draft and "Show N tasks" applies. A reversed range shows the error at once, marks both dates invalid, disables Apply ("Fix the dates to apply" on the phone) and leaves the URL, chips and list alone. `Clear all` now also clears the due date. List: Approval column (row on phone) and tags under each title (`TaskRow`; `TaskLine` gained `approvalState` and `tags`). Server: `filterOptions` adds `approvals` and `tags` (new `data.tags.onTasksOf(filter)`: only tags on tasks the viewer can see, A to Z); a tag id not offered empties the field (`NOTHING` map) so a foreign or hidden tag returns nothing and shows "A filter you cannot use". `ignoredFilters` (task-query.ts) names dropped values; the bar shows the notice ("Part of this link was not a valid filter and was ignored. The date range was removed; the other filters were applied."). `FilteredTasks` gained `ignored` and `asOf`. This does the scoping part of draft S107 (tag options), not tag removal.
- Tests: unit `task-filters.test.ts` (due helpers, week boundaries incl. IST rollover, range errors, approval/tag toggles, notice wording, `ignoredFilters`); integration `tests/integration/more-filters.test.ts` (this week/overdue/range boundaries, approval, combining with S49 fields, tag options per role, foreign-workspace tag, a Manager's unassigned client's tag, tag on visible and hidden tasks, count equals list); `portal-scope.test.ts` probes for `filteredTasks`, `countMatching` and `getDashboardList` now send tag, approval and due (no new work-module exports); e2e `e2e/more-filters.spec.ts` (one test per criterion plus invalid range, persistence, notice, hidden tag, foreign tag, empty picker), dates seeded relative to now, `--repeat-each=3` on both projects. `e2e/client-work-db.ts` `SeedTask` gained `tags` and `approval`.
- Deviations: with the sidebar the nine buttons wrap to a second row at 1280 (the mockup had no sidebar), so popovers flip to the right edge in JS when they would overflow; "options failed to load" states for the pickers are not built (options load with the page, as in S49); the Approval column and tags are on the dashboard list too; a `due=today` link (from the summary) shows a "Today" chip although the picker has no Today choice; the notice also covers the S49 fields' bad values.
