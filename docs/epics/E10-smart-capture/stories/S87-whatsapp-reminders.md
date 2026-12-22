---
id: S87
epic: E10
title: WhatsApp task reminders
status: done
ui: true
size: S
depends_on: [S40, S41, S45, S59]
mockup: ""
---

## User story
As a staff member, I want WhatsApp reminders, so that I see due work where I already am.

## Acceptance criteria
- **Given** an opted-in staff user with a due task **When** the reminder runs **Then** a WhatsApp message naming the task and its ID is sent.
- **Given** opt-out, completed task or channel off **When** it runs **Then** nothing is sent.

## Notes
SC-3. One task per reminder so a reply is unambiguous (assumption). The mockup covers message content.

## Test plan
- Unit: eligibility rules.
- E2E (Playwright): run the job and assert fake provider records.

## Progress
- Built with S88 (migrations `20261223100000_whatsapp_reply`, `20261223110000_report_via`). Template `task_due_reminder`; job `notify.reminder` scheduled by the 08:00 tick, per-person once-only send job `notify.reminder-send`; max 5 a person a morning in task-number order; staff owners only; consent re-checked at delivery; each message stores its provider message id and task id on `outbound_whatsapp`.
- "When" is stored as a second WhatsApp-only preference event `DUE_REMINDER_EVE` (no new table). New "Due-date reminder" row in Notifications; one new consent bullet. No Admin screen.
- Tests: `tests/unit/reminder-message.test.ts`, `tests/integration/whatsapp-reminder.test.ts`, `e2e/whatsapp-reminders.spec.ts`; `e2e/notification-preferences.spec.ts` updated for the new row/group.
