---
id: S49
epic: E06
title: Core combinable filters
status: done
ui: true
size: M
depends_on: [S17, S121]
mockup: docs/epics/E06-workspace-dashboard/mockups/S49-core-filters.html
---

## User story
As a team member, I want to combine filters, so that I can narrow tasks to what matters.

## Acceptance criteria
- **Given** filters for client, project, assignee, assigned by, status and priority **When** combined **Then** only tasks matching all show.
- **Given** a filtered page URL **When** reloaded **Then** filters persist.
- **Given** a filter value the user may not access **When** forced in the URL **Then** no data is returned.

## Notes
WD-1.

## Test plan
- Unit: query builder and access scoping.
- E2E (Playwright): one test per acceptance criterion.

## Progress
- Built: shared `FilterBar` (`src/app/(app)/_components/filter-bar.tsx`, client component) on `/tasks` and `/dashboard`: six desktop popovers that apply on each tick, a Filters bottom sheet (native `<dialog>`) on phones with "Show N tasks" (count from the `countTasks` server action), chips grouped by field (OR inside, AND across) with Clear all, "N of M tasks match", dimmed results while a change loads. The address is the state; every change navigates to the new query string and drops `page`. Pure rules in `src/lib/task-filters.ts` (toggle, clear, `splitUnusable`, chip groups). Server: `filterOptions` (from `listClients`, `listProjects`, `members.people`, statuses; null for a Client user; an Admin is offered every non-client person, anyone else only the owners and assigners of tasks they can see plus themselves, via the new `tasks.peopleOf(filter)`, because the adversarial e2e caught that listing all people named a Member the reader may not see), `filteredTasks` and `countMatching` in `src/server/work/task-query.ts`, built on `taskQueryFilter`/`permittedFilter` so the viewer's `listFilter` scope is always ANDed. A value not in the viewer's options is dropped; a field left with none becomes an empty `in*` list (matches nothing), and the chip says "A filter you cannot use" with no name, no total and no hint it exists. `/tasks` now reads the full query (`TaskList` keeps its in-place paging, now filter-aware; `loadTasks` takes the query string); `getDashboardList` is `filteredTasks` behind `dashboard.view`. Shared `FilterEmpty` copy.
- Tests: unit `task-filters.test.ts`; integration `task-filters.test.ts` (six filters combine, forced foreign client, project, person and status ids for an Admin, a Manager's unassigned client, Member and Guest scope, Client user gets nothing, hostile values, options never include another workspace), probes for the three new exports in `portal-scope.test.ts`; e2e `e2e/task-filters.spec.ts` (one test per acceptance criterion at both projects plus dashboard bar, page-1 reset, options for a Manager).
- Deviations from the mockup: no "No client" option in the Client picker (the data filter has no null client); options are loaded with the page, so the "options loading" and "options failed" picker states are not built (a failed page load is the section error); no URL "Address" line (that was a mockup annotation); chips are in the pickers' order; the mobile Show button reads "Show tasks" until the count arrives and is disabled at 0; the dashboard's S47 preset chip (Clear filter) is kept and shown only for counts and filters outside these six; a Manager hand-typing another client's id on the dashboard now gets the "cannot use" copy instead of "No tasks match this filter" (`e2e/dashboard.spec.ts` updated).
- Not tested: picker keyboard navigation beyond Escape and Tab; the options-for-a-Manager e2e runs on desktop only.
