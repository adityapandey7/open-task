---
id: S61
epic: E07
title: Daily digest
status: done
ui: true
size: M
depends_on: [S07, S26, S41, S45, S59]
mockup: docs/epics/E07-notifications/mockups/S61-daily-digest.html
---

## User story
As a user, I want one daily summary, so that I stay current without per-change alerts.

## Acceptance criteria
- **Given** due-today, overdue or waiting items **When** the digest runs **Then** the user gets one digest listing them.
- **Given** nothing to report **When** it runs **Then** nothing is sent.
- **Given** a digest **When** built **Then** it includes only tasks that user may see.

## Notes
NT-2. Send time and quiet hours are open questions. A digest does not accept reply-to-update. The mockup covers message content.

## Test plan
- Unit: content selection and scoping.
- E2E (Playwright): run the job and assert fake provider records.

## Progress
Built 2026-12-17 (status left for the calling skill).
- Pure content in `src/lib/digest.ts` (subject, plain-text email, WhatsApp counts, 10-line cap, empty day returns null). Server in `src/server/notify/digest.ts`: `notify.digest` (build and queue, built from My Work's own queries run as the recipient) and `notify.digest-send` (delivery, deactivation re-checked; the WhatsApp sender re-checks consent). The once-only record is the send job keyed `digest:<membership>:<IST date>`, created in the same transaction as the outbox rows. WhatsApp template slot `daily_digest` added.
- Tests: `tests/unit/digest.test.ts`, `tests/integration/daily-digest.test.ts`, `e2e/daily-digest.spec.ts`.
- Not built: the in-app (bell) entry shown in the mockup. It needs a Notification row without a task and a new event kind (migration); see docs/DELEGATED-DECISIONS.md, "E07 S61 build decisions". No app screen exists in this story, so no screenshots were made.
