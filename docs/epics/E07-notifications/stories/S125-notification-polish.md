---
id: S125
epic: E07
title: Close small mockup gaps in notifications
status: done
ui: true
size: S
depends_on: [S58]
mockup: docs/epics/E07-notifications/mockups/S58-in-app-notifications.html
---

## User story
As a user, I want the notification screens to match the approved mockups, so that they feel finished.

## Acceptance criteria
- **Given** nobody has told them anything yet **When** a person opens the notifications on a desktop **Then** the card is 480px wide, as in the mockup.
- **Given** the bell's list has just arrived **When** Escape is pressed at that moment **Then** the list closes and the bell has the focus.
- **Given** unread notifications **When** the bell's list loads or cannot load **Then** the badge keeps its number.
- **Given** the items below **When** each is reviewed **Then** it is fixed or recorded under Outcome as accepted.

## Notes
From S58 visual QA: empty-list card on desktop spans the full width (mockup about 480px); panel loading and failed screenshots have nothing unread so "badge kept" is not shown; mark-all-saving captured with 2 unread; short pages leave the sidebar above the viewport bottom (likely existing shell CSS, unconfirmed). No screenshot of: access-lost row in the bell panel, Guest bell, bell at exactly 99, badge blanked by a failed count refresh.

## Outcome (2026-12-22)
- Empty card: fixed for this page only (`.npage .empty`). A later general rule had made every plain empty card 880px wide; the other pages keep it.
- Focus after Escape: cause found. The panel moves the focus to its first control in a step after it is drawn. On a busy machine Escape could come between the two, and the late step took the focus back into a panel that was closing. Closing now cancels that step. The new test presses Escape at exactly that moment.
- New pictures: `S125-*` (badge while loading and after a failure, 99, a Guest, no count, a row without access in the panel).
- Sidebar above the bottom of the window on short pages: accepted. It is the general page frame, see S109.
- "Mark all" captured with 2 unread: accepted, the state is the same with any number.
- Daily summary in the bell: split out as S140.
- "under review since <date>" in the summary: accepted. The line names the owner, and My Work has no such date.

## Test plan
- Playwright screenshots per item.

## Added from E08 pre-work (2026-12-17)
- `e2e/notifications.spec.ts` "the panel lists the latest five, marks all read, and works by keyboard" (line ~570: the bell is not focused after Escape) failed twice in full runs (mobile in E07, desktop in E08 pre-work) and passes alone (50 of 50). No cause found by reading `bell.tsx`; find it or decide to accept it with evidence.

## Added from S61 (2026-12-17)
- The approved S61 mockup shows an in-app "Your daily summary" bell entry. It was not built: a `Notification` row needs a task and a database event kind, so it needs a migration (nullable task, a digest kind) and a row layout in the S58 list. Until then the digest's in-app preference choice has no effect.
- Digest "waiting on you" lines read "<owner> · under review", not "under review since <date>", because My Work rows carry no such date.
