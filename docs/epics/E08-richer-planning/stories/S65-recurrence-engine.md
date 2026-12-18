---
id: S65
epic: E08
title: Recurrence engine
status: done
ui: false
size: M
depends_on: [S15, S45, S63]
mockup: ""
---

## User story
As an agency, I want repeating tasks created automatically, so that routine work is not forgotten.

## Acceptance criteria
- **Given** daily, weekly, monthly or custom rules **When** the date arrives **Then** one new task is created with owner and checklist copied.
- **Given** the job runs twice **When** checked **Then** no duplicate exists.
- **Given** month-end dates such as the 31st **When** a shorter month arrives **Then** the last day is used.

## Notes
TM-4. "Custom" = every N days, weeks or months, or chosen weekdays (assumption). Checklists come from S63.

## Test plan
- Unit: date generation for each rule type, idempotency.
- E2E (Playwright): not applicable.

## Progress
- Built (2026-12-18): migration `20261218200000_recurrence` (`RecurrenceRule`, `RecurrenceRun`, `Task.recurrenceRuleId` and `occurrenceDate` with the unique index, `RECURRENCE_SKIPPED` event, `Notification.taskId` nullable with a check); `src/lib/recurrence.ts` (date maths, validation, keys); `src/server/work/recurrence.ts` (generation handler, `createRule`, `editRule`, `stopRule`, `getRule`, `listRules`); the `recurrence.generate` job scheduled by the notify tick from 08:00 and registered in `handlers.ts`; policy action `recurrence.manage`.
- Tests: unit `tests/unit/recurrence.test.ts`; integration `tests/integration/recurrence.test.ts` (23); portal probes and the model lists updated; e2e `e2e/recurrence.spec.ts` drives the scheduler path through `POST /api/jobs/run`.
- Not built: no UI (S66); rule numbers ("R-7"); the Admin skip notice is stored but not drawn in the bell or list (S66).
- Decisions: see DELEGATED-DECISIONS "E08 S65 build decisions".
