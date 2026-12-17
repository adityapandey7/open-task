---
id: S59
epic: E07
title: Notification preferences
status: done
ui: true
size: M
depends_on: [S40, S58]
mockup: docs/epics/E07-notifications/mockups/S59-notification-preferences.html
---

## User story
As a user, I want to choose events and channels, so that I get only what is useful.

## Acceptance criteria
- **Given** a user **When** setting each event and channel on or off **Then** later sends obey it.
- **Given** a new user **When** viewing defaults **Then** the digest is on and only the three NT-3 events are instant.

## Notes
NT-4. No mobile push channel.

## Test plan
- Unit: preference resolution.
- E2E (Playwright): one test per acceptance criterion.

## Progress
- Built: migration `20261214100000_notification_preferences` (`NotificationPreference`, `notifications.in_app`), resolver `src/lib/notification-prefs.ts`, `resolveChannels` in `src/server/notify/preferences.ts` (for S60/S61), in-app pipeline obeys the in-app choice, Notifications panel on `/profile#notifications`.
- Tests: `tests/unit/notification-prefs.test.ts`, `tests/integration/notification-preferences.test.ts`, `e2e/notification-preferences.spec.ts`; S40's `e2e/profile.spec.ts` updated for the second form and heading.
- Email and WhatsApp choices are stored and answered by `resolveChannels`; nothing sends on them until S60/S61.
- Build decisions: `docs/DELEGATED-DECISIONS.md`, "E07 S59 build decisions".
