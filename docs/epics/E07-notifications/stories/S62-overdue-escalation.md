---
id: S62
epic: E07
title: Overdue escalation
status: done
ui: true
size: S
depends_on: [S45, S60, S61]
mockup: docs/epics/E07-notifications/mockups/S62-overdue-escalation.html
---

## User story
As a Manager, I want overdue work escalated, so that it gets attention.

## Acceptance criteria
- **Given** a task becomes overdue **When** the job runs **Then** the owner is alerted once.
- **Given** it stays overdue N days **When** the job runs **Then** the manager is alerted once.
- **Given** it is completed or re-dated **When** the job runs **Then** escalation stops.

## Notes
NT-5. N is 2 days (assumption); no story makes it editable. Manager = the client's assigned Manager, else the Admin (assumption). Whether weekends count is an open question. The mockup covers message content.

## Test plan
- Unit: escalation timing and reset.
- E2E (Playwright): run the job and assert fake provider records.

## Progress
- 2026-12-17 built, not committed. Decisions are in docs/DELEGATED-DECISIONS.md under "E07 S62 build decisions".
- Built: day's check (`src/server/notify/escalation.ts`, registered in `src/server/jobs/handlers.ts`), pure rules (`src/lib/escalation.ts`, `stageTwoTargets` in `src/lib/escalation-target.ts`), messages (`src/lib/overdue-message.ts`), WhatsApp templates `overdue_owner` and `overdue_manager`, data reads (`overdueTasks`, `escalationTask`, `keyed` in `src/server/data/index.ts`), bell and list wording for both alerts.
- Tests: unit `tests/unit/escalation.test.ts`, `tests/unit/overdue-message.test.ts`, additions to `tests/unit/notification-view.test.ts`; integration `tests/integration/overdue-escalation.test.ts`; e2e `e2e/overdue-escalation.spec.ts` (screenshots `e2e/__screenshots__/S62-*`).
