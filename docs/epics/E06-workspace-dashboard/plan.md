# E06 plan: Workspace dashboard

Decision (recorded 2026-12-11 under the standing overnight delegation, not reviewed by the user): approach A below, with the planner's recommended defaults. Change with `/my-ship-replan E06 <change>`.

## Approaches considered
- **A (chosen): new `/dashboard` area on one shared task-query module.** One pure schema (`src/lib/task-query.ts`) covers filters, group, view (list, kanban, calendar), page and order, and round-trips to URL query params. One server builder turns a parsed query plus the viewer's permitted base filter (`listFilter`) into a `TaskFilter`; the permitted base is always ANDed with the user filter. `/tasks` (all staff) and `/dashboard` (Admin, Manager) both render it. Saved views store the canonical query string in a text column.
- B: extend `/tasks` in place. Rejected: dashboard needs its own URL that denies Member, Guest, Client, and manager blocks would mix into a page for every role.
- C: load all tasks and filter in the browser. Rejected: cannot meet 5,000 tasks in 2s for every role, ships rows a viewer may not see, JSON columns are rejected by the tenant guard.

Inside A: (a) saved view = canonical query string + surface, validated by the same parser on save and open; (b) everything server-side, 25 rows per page.

## Story order
1. **S121** (new) Dashboard query core, no UI, M: `src/lib/task-query.ts`, extended `TaskFilter`/`taskWhere`, `src/lib/attention.ts`, migration M1.
2. S47 summary bar, dashboard shell, My Work toggle, `dashboard.view` (depends on S121).
3. S49 core filters (on `/tasks` and dashboard list).
4. S48 attention panel.
5. S50 due range, approval and tag filters.
6. S57 performance budget (moved here, right after S50, to catch regressions early).
7. S51 group tasks.
8. S52 personal saved views, migration M2 (`SavedView`). If it grows past M, split "My Work filters" into its own story.
9. S53 share saved views.
10. S54 bulk edit.
11. S55 Kanban, S56 Calendar (independent of each other).
Mockups for S47-S50 first, designed ahead in the background; each UI story's mockup is approved before its build.

## Architecture and data decisions
- **Filters:** multi-valued params (`client=a&client=b`), OR within a field, AND across fields. Fields: client, project, assignee, assignedBy, status, priority, due (`this-week`, `overdue`, or from/to), approval, tag, group, view, page, order. Invalid values are dropped; the parser never throws. Plural `TaskFilter` fields are combined under `AND: []` so `involving`'s OR does not collide. A foreign id yields an empty result. Filter options come only from what the viewer can see.
- **M1 (in S121):** `Task.statusChangedAt` (set where `statusId` changes, backfilled from `updatedAt`); `Task.approvalState` enum NONE/PENDING/APPROVED/CHANGES_REQUESTED (maintained in send, decide, withdraw, supersede; backfilled; drift test); indexes `(workspaceId, projectId)`, `(workspaceId, assignedById)`, `(workspaceId, approvalState)`, `(workspaceId, statusId, dueDate)`. New migration folders must sort after the last existing one.
- **M2 (in S52):** `SavedView` (workspace, owner membership, name, surface TASKS|DASHBOARD|MY_WORK, `query` text, `shared` boolean default false) added to `MODEL_SCOPES` as tenant; unique (workspace, owner, name). `shared` ships in M2 so S53 needs no second migration.
- **Permissions:** new action `dashboard.view` (Admin all, Manager assigned clients, others denied); new area `dashboard` after `home`. Saved-view actions reject CLIENT; the portal registry exposes none (probe added). Shared views are always evaluated with the viewer's own scope; an id the viewer cannot use shows as "a filter you cannot use" without naming it. Admin and Manager may share; the creator or an Admin renames or deletes.
- **Summary:** `getDashboardSummary(actor, now)` runs parallel counts using the same preset-to-filter function the list click uses, so count equals list total. Open = not Done and not Parked; overdue = due before workspace-local today (Asia/Kolkata); waiting = approvalState PENDING; completed this week = Done category with `statusChangedAt` since Monday 00:00 IST.
- **Attention:** overdue; in review more than 72 hours (`statusChangedAt`); pending client approval; not updated in 7 days (`Task.updatedAt`; a comment does not count, documented). Count + top 5 + "view all" link. Thresholds in `src/lib/attention.ts`, elapsed time not calendar days.
- **Grouping:** one `groupBy` via a new `tasks.groupCounts(filter, by)`; rows ordered by group then due date; headings show full counts.
- **Kanban:** columns in workspace status order, 50 cards each plus "more"; moves call existing `setStatus` by server action, with a card menu as well as native drag, no new dependency; refused moves return the card with a message. **Calendar:** month window via `due: {from, to}`, per-day cap with "+N more", weeks start Monday.
- **Bulk edit:** `src/server/work/bulk.ts` `bulkUpdate(actor, items{key,version}[], change, {confirmCompleted})`; one transaction per task through shared inner functions extracted from `setStatus` and `write` (no duplicated rules); returns `{updated, skipped[]}`; cap 100 per request, selection by key on the visible page; Completed needs confirmation; activity source APP.

## Test strategy
- Unit: query parse/serialise round trip and hostile inputs; IST day/week boundaries; thresholds at exactly 72h and 7 days; preset mapping; month grid; `dashboard.view` matrix.
- Integration (own-workspace assertions per RETRO E05 #2): filter builder per role; isolation across two workspaces and two clients; `approvalState` drift across transitions; `statusChangedAt`; counts equal list totals per preset; bulk-edit edge cases; saved-view scoping; guard/model-scope tests.
- E2E: one test per acceptance criterion at desktop and mobile; scoped locators; new specs run with `--repeat-each=3`; date cases seeded relative to now or via the E05 test clock.
- Performance (S57): seed script for 5,000 tasks (about 50 clients, 150 projects, 20 members, tags, about 200 approvals, plus a noise workspace); dedicated Playwright `perf` project on the production build, budgets in `src/lib/perf-budget.ts` (dashboard load median of 3 under 2s, filter change median of 5 under 500ms); plus a server-side timing integration test. Run as its own step in `npm run verify`, outside the default Playwright run.

## Open questions, resolved by default
1. 5,000-task budget: per workspace, production build on port 3100 against Docker Postgres, desktop Chromium, no throttling, other workspaces' data present; real network numbers wait for deployment (S94).
2. WD-5 and WD-6: treated as numbering gaps, not MVP. Not confirmed with the user; flagged in the epic.
3. "Not updated in 7 days" uses `Task.updatedAt` (comments do not count).
4. Bulk edit: dashboard only, Admin and Manager, 100 tasks per request.
