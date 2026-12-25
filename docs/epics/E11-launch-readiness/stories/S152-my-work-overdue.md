---
id: S152
epic: E11
title: Overdue tasks get their own group on My Work
status: in-progress
ui: true
size: S
depends_on: [S25]
mockup: docs/epics/E11-launch-readiness/mockups/S152-my-work-overdue.html
---

## User story
As a team member, I want overdue tasks apart from today's, so that I see at once what is late.

## Acceptance criteria
- **Given** incomplete tasks of mine due before today **When** I open My Work **Then** they show under "Overdue", above "Today", the longest overdue first.
- **Given** "Today" **Then** it holds only tasks due today.
- **Given** no overdue task **Then** there is no Overdue group.
- **Given** more overdue tasks than the group shows **Then** the group says so, as other groups do.
- **Given** filters **Then** they apply to Overdue as to the rest.
- **Given** grouping by client or status **Then** nothing changes.

## Notes
- Changes what S25 put under "Today" (due today and overdue).
- The first full verify failed three desktop tests (`all-clients-split.spec.ts:32`, `approval-reminder.spec.ts:137` and `:593`; one a 30 s timeout) in a run about five minutes slower than usual. All 28 tests of those files passed when run alone. Cause of the slowness not found.
- The second full verify failed one other test (`template-picker.spec.ts:677`, mobile: an element not there within 5 s); its file passed alone, 44 of 44.
- The third full verify passed typecheck, lint, 4,358 unit and integration and all 1,978 e2e tests, then failed three Dashboard timing tests (100 ms limit; up to 466 ms). Run alone straight after, `npm run test:perf` passed: 11 timing and 5 performance tests. A voice-generation program of another project was running during part of that run.
- Came from the screen check of 2026-12-25.
- Mockup approved by the user on 2026-12-25.
- My Work now reads overdue and due-today separately, each with its own limit of 200, so a long overdue list cannot push out today's tasks. The daily summary reads the two lists and says the same as before.
- Screenshots opened against the mockup: `S25-desktop-today`, `S25-mobile-today`.
