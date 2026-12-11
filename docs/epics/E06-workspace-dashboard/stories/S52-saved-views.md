---
id: S52
epic: E06
title: Personal saved views
status: done
ui: true
size: M
depends_on: [S25, S50, S51]
mockup: docs/epics/E06-workspace-dashboard/mockups/S52-saved-views.html
---

## User story
As a team member, I want to save filtered views, so that I can return to them quickly.

## Acceptance criteria
- **Given** filters and grouping on the dashboard or My Work **When** saved with a name **Then** the view restores them.
- **Given** a personal view **When** another user lists views **Then** it is not shown.
- **Given** a saved view **When** its creator renames or deletes it **Then** the list updates.

## Notes
WD-2, MW-4. Includes adding filters to My Work.

## Test plan
- Unit: view serialisation and ownership.
- E2E (Playwright): one test per acceptance criterion.

## Progress
- Built: migration M2 `20261212190000_saved_views` (`SavedView`: workspace, owner membership, surface TASKS|DASHBOARD|MY_WORK, name, `name_key`, `query`, `shared` default false and never written, unique per workspace+owner+surface+name_key, index (workspace, shared)); `SavedView` in `MODEL_SCOPES` as tenant; `data.savedViews` accessor; `src/lib/saved-views.ts` (names, canonical stored query, My Work cleaning, "changed" test, menu wording); `src/server/work/saved-views.ts` (listSavedViews, getSavedView, saveView, saveCopy, renameView, updateView, deleteView; owner only, CLIENT denied, 60 characters, 50 per person per page, duplicates ignoring case and spaces); `savedView=` is a marker field of `TaskQuery` (never narrows, never stored); Views menu, Save view, dialogs and "Viewing" strip (`_components/saved-views.tsx`) on /tasks, /dashboard and My Work (/home); a link with only `savedView=` redirects to the view's filters, a stale, foreign or wrong-page id shows "That view is not available". My Work gains the filter bar (no Assignee) and Group by Day/Client/Project/Status (Guest: Day/Status), ANDed onto Today, Upcoming and each section (`narrowed()` in `my-work.ts`); `countTasks` counts My Work's own list on the phone sheet.
- Tests: unit `saved-views.test.ts`, tenant-guard cases; integration `saved-views.test.ts` (owner-only, per page, workspaces, CLIENT, limits, names), `my-work-filters.test.ts`, probes in `portal-scope.test.ts`, `isolation.test.ts` key list; e2e `e2e/saved-views.spec.ts` (13 tests, both projects, `--repeat-each=3`: 78 passed).
- Deviations: row actions (Rename, Delete view) open inline under the row, not as a floating menu; shared-view wording ("Shared", "Save a copy" for others' views) is S53, `saveCopy` only copies the owner's own view; Views menu has no keyboard arrow navigation; the 50-view limit is count-then-insert (a race could overshoot by a few); My Work is drawn as the existing Today/Upcoming sections (or one "Tasks" section when grouped), not the mockup's single table; My Work lives at /home; states 15 (menu loading/failed) have no e2e; filter change on a Guest cannot group by client/project.
- Existing expectations: `filtered` on /tasks now also true when grouped (the bar stays when a grouped list is empty).
