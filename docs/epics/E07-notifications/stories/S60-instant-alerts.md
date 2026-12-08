---
id: S60
epic: E07
title: Instant email and WhatsApp alerts
status: ready
ui: true
size: M
depends_on: [S07, S41, S59]
mockup: ""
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
