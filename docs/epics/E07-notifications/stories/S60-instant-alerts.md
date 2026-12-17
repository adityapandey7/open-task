---
id: S60
epic: E07
title: Instant email and WhatsApp alerts
status: done
ui: true
size: M
depends_on: [S07, S41, S59]
mockup: docs/epics/E07-notifications/mockups/S60-instant-alerts.html
---

## User story
As a user, I want instant messages for urgent events only, so that I can act without being flooded.

## Acceptance criteria
- **Given** assigned, mentioned or approval decision **When** it occurs **Then** email and WhatsApp go out per preferences and opt-in.
- **Given** any other change **When** it occurs **Then** no instant message is sent.
- **Given** a task email **When** sent **Then** its subject carries [#T-245].

## Notes
NT-1, NT-3. "[#T-245]" means the task's own ID. The mockup covers message content.

## Test plan
- Unit: trigger and channel selection, subject format.
- E2E (Playwright): perform each event and assert fake provider records.

## Progress
- 2026-12-17: built. Assigned, mentioned and approval decision queue the email and WhatsApp outbox rows plus one `notify.deliver` job in the same transaction as the `Notification` row (`src/server/notify/instant.ts`), per `resolveChannels` and the person's current WhatsApp number and opt-in. The job (`src/server/notify/deliver.ts`) re-checks that the person is active, not a Client and can still see the task, then delivers; otherwise both rows end SKIPPED. Message words are in `src/lib/instant-message.ts`. Three WhatsApp template slots added. Profile staff WhatsApp text rewritten. Migration `20261217100000_email_skipped` adds `EmailStatus.SKIPPED`.
- Tests: unit (`instant-message`, `instant-queue`), integration (`instant-alerts`), e2e (`instant-alerts.spec.ts`). Build decisions are in `docs/DELEGATED-DECISIONS.md` under "E07 S60 build decisions".
