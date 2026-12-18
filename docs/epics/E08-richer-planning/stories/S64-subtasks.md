---
id: S64
epic: E08
title: Subtasks
status: done
ui: true
size: M
depends_on: [S16, S17]
mockup: docs/epics/E08-richer-planning/mockups/S64-subtasks.html
---

## User story
As a team member, I want subtasks, so that larger work can be split between people.

## Acceptance criteria
- **Given** a task **When** adding a subtask **Then** it has its own single owner, status and due date under that parent and client.
- **Given** open subtasks **When** completing the parent **Then** the user is warned and must confirm.
- **Given** an Internal subtask under a Shared parent **When** a client views **Then** it is hidden.

## Notes
TM-5.

## Progress
- Built: migration `20261219100000_subtasks` (`Task.parentId`, composite self-FK, index, trigger `tasks_subtask_rules`: one level, same client, Shared only under Shared, a parent with Shared subtasks cannot go Internal), `subtask.edit` action, `src/lib/subtasks.ts`, `src/server/work/subtasks.ts`, `insertTask` shared with `createTask`, server-side completion guard (`confirmOpenSubtasks`) in `task-status.ts`, `kanban.moveCard` and `bulk.ts` (reason `open-subtasks`), edit-form refusals, history wording, portal `getPortalSubtasks` (Shared only, separate from `portalTask`). UI: `subtasks-panel.tsx` (+ skeleton), shared `complete-dialog.tsx` (task page and My Work), marker and progress on task rows, My Work rows and Kanban cards, board drop refusal and menu text, bulk skip wording, client panel in the portal.
- Tests: unit `tests/unit/subtasks.test.ts`, permissions; integration `tests/integration/subtasks.test.ts`, portal-scope probes, perf check with subtasks at 5,000 tasks; e2e `e2e/subtasks.spec.ts` (17 tests, both projects).
- Deviations: see DELEGATED-DECISIONS "E08 S64 build decisions".
- Visual QA fix loop 1: toast text colour (`.main .panel p` outranked `.sp .toast`; now `.main .panel.sp .toast`); dashboard table columns trimmed so titles read (`.tasks:has(th.c-sel)`, desktop); new captures (owner-deactivated, loading, list-states, tasks-list, dialog-saving, parent-internal-refused); warning icons on banners; mobile header, form buttons and dialog buttons side by side; "Done <date>" label and spacing; errors clear as the field is edited; Retry on a failed load shows the skeleton. Not fixed: see DELEGATED-DECISIONS.

## Test plan
- Unit: parent/child rules and visibility.
- E2E (Playwright): one test per acceptance criterion.
