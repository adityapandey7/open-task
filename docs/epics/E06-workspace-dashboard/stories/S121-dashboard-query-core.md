---
id: S121
epic: E06
title: Dashboard query core
status: done
ui: false
size: M
depends_on: [S17, S23, S37]
mockup: ""
---

## User story
As a developer, I want one shared task-query schema, filter builder and the data columns the dashboard needs, so that filters, grouping, saved views, Kanban and Calendar all run the same permitted query.

## Acceptance criteria
- **Given** a task-list URL query **When** parsed and serialised **Then** it round-trips in canonical order, and invalid, repeated-wrongly or oversized values are dropped without throwing.
- **Given** a parsed query and a viewer **When** the filter is built **Then** the viewer's permitted scope is ANDed with the user filter, and an id outside that scope returns no rows.
- **Given** a task changes status **When** saved **Then** `statusChangedAt` is set; existing tasks are backfilled from `updatedAt`.
- **Given** an approval is sent, decided, withdrawn or superseded **When** it settles **Then** the task's `approvalState` matches the latest non-superseded approval (drift test).
- **Given** the attention rules **Then** thresholds (72 hours in review, 7 days not updated) live in `src/lib/attention.ts`.

## Notes
Added by the E06 plan (not in the original capture). Contains migration M1; the folder must sort after the last existing one. Existing `/tasks` behaviour must not change.

## Test plan
- Unit: parse/serialise, hostile inputs, IST boundaries.
- Integration: filter builder per role, isolation across workspaces and clients, `approvalState` drift, `statusChangedAt`.

## Progress
- Built: `src/lib/task-query.ts` (schema, parse, canonical serialise, `resolveTaskQuery`, summary presets, attention conditions), `src/lib/attention.ts` (72 h, 7 days, top 5), `localWeekStart`/`localDayStart` in `src/lib/work-day.ts`, `TaskFilter`/`taskWhere` extension in `src/server/data/index.ts` (plural `in*` fields and time bounds, all under `AND`), `src/server/work/task-query.ts` (`permittedFilter`, `taskQueryFilter`, `taskFilterFromUrl`; the viewer's `listFilter` spreads last), migration `20261212180000_task_dashboard_columns` (M1).
- Decisions: `statusChangedAt` and `approvalState` are kept by database triggers (any code path, including `moveStatus`), not by edits in each caller; a status-change stamp is skipped if the same statement writes its own `status_changed_at` (lets tests back-date). Presets are URL-expressible: `open=1`, `done=this-week`, `due=today|this-week|overdue` (overdue implies not Done and not Parked). `/tasks` is unchanged (`task-list.ts` untouched; the new module reuses `parseListQuery`).
- Not covered by a test: the migration's own backfill against pre-existing rows (the dev database had no tasks); the backfill statement is exercised on a row instead.
