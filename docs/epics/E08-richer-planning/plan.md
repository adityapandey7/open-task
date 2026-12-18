# E08 plan: Richer planning

Decision (2026-12-17, recommended options taken under the user's standing delegation, not reviewed by the user): approach A, native rows. Change with `/my-ship-replan E08 <change>`.

## Approaches considered
- **A (chosen): native rows.** A subtask is a `Task` with a nullable `parentId`. Checklist items, recurrence rules and custom fields are their own tables; custom field values are typed columns. Subtasks reuse owner, status, due date, notifications, visibility, policy, the T-n key and the portal filter.
- B: separate `Subtask` table, JSON for checklists and custom fields. Rejected: duplicates status, owner, notify and policy code, and JSON filters and indexes badly at 5,000 tasks.
- C: a hidden "template task" row cloned for recurrence. Rejected: pollutes lists, counts, numbering and the perf seed, and goes stale.

## Decisions on the planner's open questions (recommended options)
1. Rules: Admin or the client's assigned Manager set, edit and stop a recurring rule; any task owner (and anyone who can edit the task) adds, ticks and removes checklist items (`checklist.edit`, same scope as `task.editDates`). Members get no new rights over rules.
2. After an outage only the latest missed occurrence is created.
3. Instances copy owner and checklist only: no subtasks and no custom values in E08.
4. Subtasks appear as rows in task lists, My Work and counts, with a "subtask of T-n" marker.
5. A deactivated or no-longer-eligible rule owner: skip that day, log it, retry the next day, and tell the Admins in-app (no reassign).

## Story order
1. **Pre-work (retro items adopted):** S123 (approval-reminder race and load-only flakes) and S126 (timeout burst, skipped tests), before E08 adds more tests.
2. **S63** Checklists (migration M1 `ChecklistItem`, `checklist.edit`, `src/lib/checklist.ts`).
3. **S65** Recurrence engine (no UI, M3 `RecurrenceRule`, `Task.recurrenceRuleId`, `Task.occurrenceDate`, `src/lib/recurrence.ts`, a `recurrence.generate` job from the notify tick).
4. **S64** Subtasks (M2 `Task.parentId`, parent/child guard, server-side confirm before completing a parent in task-status, kanban and bulk).
5. **S66** Recurring setup and filter (`recurring=yes|no` in the shared task query).
6. **S67** Simple and Advanced mode (M4 `Workspace.advancedMode`, Admin only).
7. **S68** Define custom fields (M5 `CustomField`, `CustomFieldOption`).
8. **S69** Fill and filter custom fields (`CustomFieldValue`, `cf.<fieldId>` filters).
`depends_on` fixes: S66 adds S16 and S15; S69 adds S16; S65 keeps S63 only for the checklist copy. Splits (S64 rules before UI, S66 and S69 filter parts) only if a story passes M while building.

## Data and architecture
- Migrations sort after `20261217100000_email_skipped`; hand-create and apply with `migrate deploy`. Every new model goes into `MODEL_SCOPES` and the schema, tenant-guard, isolation, database and portal-scope test lists.
- Clients never see checklists, subtasks marked Internal, recurrence rules or custom fields: the portal reads through whitelists (`portalTask`, `portalProjects`, `portalActivity`), nothing is added to them, and each story adds a probe test. A Shared subtask under an Internal parent is blocked by a check.
- Recurrence: dates as midnight UTC like form due dates; weeks anchored on the Monday of the start date; month-end clamps to `min(dayOfMonth, days in month)` from the anchor (31 gives Feb 28, then Mar 31); Asia/Kolkata days; once-only by `@@unique([workspaceId, recurrenceRuleId, occurrenceDate])` plus the job dedupe key; editing a rule recomputes from today and leaves past instances alone; stopping sets `stoppedAt`.
- Mode: `settings.manage` (Admin). Switching back to Simple hides custom field UI and ignores `cf.*` filters with the existing "removed" notice; data is kept.
- Custom field values are typed columns with a CHECK that only the matching column is set, per-type indexes, archive not delete, activity logged as `custom:<fieldId>`.

## Test strategy
- Unit: checklist progress, recurrence dates for each rule type and clamping, parent/child rules, mode gating, field validation and filter conditions.
- Integration (own-workspace assertions, 12+ hex random data): idempotent generation (repeat run, two runners), rule edit does not change past instances, isolation, client probes, completion guard on every path (status change, Kanban, bulk).
- E2E (production build, `--repeat-each=3`, desktop and mobile): one test per criterion; recurrence driven by `POST /api/jobs/run` with `x-test-now` and the job prefix.
- Performance: a budget for the custom-field filter and `taskPage` staying flat with subtasks at 5,000 tasks; `npm run verify` must pass at wrap-up.
- Mockups for UI stories (S63, S64, S66, S67, S68, S69) are built in the background and approved by delegation, recorded in `docs/DELEGATED-DECISIONS.md`.
