---
id: S66
epic: E08
title: Set up recurring tasks and filter them
status: done
ui: true
size: M
depends_on: [S49, S65, S16, S15]
mockup: docs/epics/E08-richer-planning/mockups/S66-recurring-setup.html
---

## User story
As a team member, I want to set and filter recurring tasks, so that I can manage routine work.

## Acceptance criteria
- **Given** a permitted user **When** setting, editing or stopping a rule **Then** future instances follow it and past ones are unchanged.
- **Given** the recurring or one-time filter **When** applied **Then** results match.
- **Given** a user without edit rights **When** changing a rule **Then** it is denied.

## Notes
TM-4, WD-1.

## Carried from S65 (2026-12-18, must be built here)
- The Admin notice for a skipped recurrence day (`RECURRENCE_SKIPPED`, a notification row with no task) is stored but the inbox queries (list, find, counts) leave out rows without a task, so the bell and list neither show nor count it. Draw it (mockup state 18a), count it, and give it a link target (the rule page).
- Rule numbers ("R-7") are not built; rules are identified by id. Decide the display (mockup shows R-7) or use a short id.
- Task activity entries with source AUTOMATIC read "automatic reminder", which is wrong for tasks made by a rule; two existing tests pin that text, so change both together.
- `createRule` refuses a start date before today (per the mockup); rule visibility is always Internal for now.
- Engine functions to put the screens on: `createRule`, `editRule`, `stopRule`, `getRule`, `listRules`, `nextDates`, `isClamped`, `dueFor`; `recurrence.manage` is the permission (Admin or the client's assigned Manager).

## Test plan
- Unit: rule edits do not alter past instances.
- E2E (Playwright): one test per acceptance criterion.

## Progress
Built 2026-12-18 by the build agent (status left for the calling skill).
- Screens under `src/app/(app)/recurring/`: list with Active/Stopped tabs, loading and failed states, rule page (summary, next 5 dates, history, "Show these tasks", Edit/Stop, read-only reason), one form for create, create from a task (`?task=T-n`), create a similar rule (`?similar=<id>`) and edit, stop dialog, toast. Server view models in `src/server/work/rule-pages.ts`; writes through `recurring/actions.ts` onto the S65 engine (no new engine logic, no migration).
- Filter: `?recurring=yes|no` in the shared task query (`TaskQuery.recurring`, `QueryConditions.recurring`, `TaskFilter.recurring` as `recurrenceRuleId` set or null); "Repeats" picker (radio popover, phone sheet accordion), chip, saved views, Dashboard and My Work.
- Marker "Repeats weekly" in task rows, My Work rows, Kanban cards and the task page (with "Created by rule R-n on ..."); Repeat panel with "Set up repeat" on one-time tasks.
- Carried from S65: skipped-day notice drawn in the bell and `/notifications`, counted as unread, links to the rule page (`openNotification` returns `{status:"rule"}`); inbox queries no longer drop rows without a task; rule number R-n is derived (creation order per workspace); activity source "repeating task" for rule-made entries (reminder entries keep "automatic reminder", so the two existing reminder tests are unchanged).
- Navigation: "Recurring" after Tasks for Admin, Manager, Member and Guest, never Client.
- Tests: unit `tests/unit/recurring-view.test.ts`, `tests/unit/areas.test.ts`; integration `tests/integration/recurring-setup.test.ts` (18 tests); e2e `e2e/recurring-setup.spec.ts` (27 tests per project, `--repeat-each=3` on both projects passed), `e2e/invite-team.spec.ts` navigation lists updated, `portal-scope` lists extended, S65's inbox assertion updated.
