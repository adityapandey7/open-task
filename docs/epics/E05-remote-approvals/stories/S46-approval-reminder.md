---
id: S46
epic: E05
title: Approval reminder and account manager alert
status: done
ui: true
size: S
depends_on: [S44, S45]
mockup: docs/epics/E05-remote-approvals/mockups/S46-approval-reminder.html
---

## User story
As an account manager, I want unanswered approvals chased, so that work does not stall.

## Acceptance criteria
- **Given** no decision after N days **When** the job runs **Then** the client gets a reminder and the account manager an alert.
- **Given** a decided approval **When** the job runs **Then** nothing is sent.

## Notes
NT-6. N is 2 days (assumption); no story makes it editable. Account manager = the client's assigned Manager, else the Admin (assumption). The mockup covers message content.

## Test plan
- Unit: timing and decided-approval exclusion.
- E2E (Playwright): run the job and assert fake provider records.

## Progress
- Built (implementer, 2026-12-11): migration `20261212170000_approval_reminder` (`ChangeSource.AUTOMATIC`, `approvals.reminder_handled_at`, `approval_messages.kind` and `logged_state`); handler `approvalReminderHandler` in `src/server/work/approval-reminder.ts`, registered in `src/server/jobs/handlers.ts`; messages and History wording in `src/lib/approval-reminder.ts`; Reminder block (`reminder-block.tsx`) in the Client approval panel, with closed (withdrawn, replaced) panels; "Automatic" label in History.
- Tests: `tests/unit/approval-reminder.test.ts`, `tests/integration/approval-reminder.test.ts`, `e2e/approval-reminder.spec.ts`; `e2e/send-to-client.spec.ts` updated (a withdrawn request now leaves a closed panel).
- Not committed. Full e2e suite to be run by the caller.
