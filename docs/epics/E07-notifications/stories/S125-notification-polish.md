---
id: S125
epic: E07
title: Close small mockup gaps in notifications
status: draft
ui: true
size: S
depends_on: [S58]
mockup: docs/epics/E07-notifications/mockups/S58-in-app-notifications.html
---

## User story
As a user, I want the notification screens to match the approved mockups, so that they feel finished.

## Acceptance criteria
- **Given** the items below **When** each is reviewed **Then** it is fixed or recorded as accepted.

## Notes
From S58 visual QA: empty-list card on desktop spans the full width (mockup about 480px); panel loading and failed screenshots have nothing unread so "badge kept" is not shown; mark-all-saving captured with 2 unread; short pages leave the sidebar above the viewport bottom (likely existing shell CSS, unconfirmed). No screenshot of: access-lost row in the bell panel, Guest bell, bell at exactly 99, badge blanked by a failed count refresh.

## Test plan
- Playwright screenshots per item.

## Added from E08 pre-work (2026-12-17)
- `e2e/notifications.spec.ts` "the panel lists the latest five, marks all read, and works by keyboard" (line ~570: the bell is not focused after Escape) failed twice in full runs (mobile in E07, desktop in E08 pre-work) and passes alone (50 of 50). No cause found by reading `bell.tsx`; find it or decide to accept it with evidence.

## Added from S61 (2026-12-17)
- The approved S61 mockup shows an in-app "Your daily summary" bell entry. It was not built: a `Notification` row needs a task and a database event kind, so it needs a migration (nullable task, a digest kind) and a row layout in the S58 list. Until then the digest's in-app preference choice has no effect.
- Digest "waiting on you" lines read "<owner> · under review", not "under review since <date>", because My Work rows carry no such date.
