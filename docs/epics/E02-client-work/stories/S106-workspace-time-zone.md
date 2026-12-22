---
id: S106
epic: E02
title: Show dates in the workspace time zone
status: done
ui: true
size: S
depends_on: [S25]
mockup: "docs/epics/E04-client-portal/mockups/S34-deliverable-versions.html"
---

## User story
As a person working in India, I want the app to show when something happened on my own clock, so that something done at 02:00 today is not shown as yesterday.

## Acceptance criteria
- **Given** something that happened at 20:30 UTC on 8 December **When** staff read it in the app (comments, history, task header, deliverables, client approval, reminders, messages, email and WhatsApp sources, imports, My Work) **Then** it reads "9 Dec 2026, 02:00", with no zone name.
- **Given** the same moment **When** a client reads it in the portal **Then** it reads the same, with no zone name.
- **Given** an approval link, or an email or message that leaves the app **When** it gives a time **Then** it names the zone: "9 Dec 2026, 02:00 IST".
- **Given** a place that shows only the day of such a moment (joined, invited, deactivated, shared on, link expires, archived, stopped) **When** it is read **Then** it is the day in the workspace, and "today" means today in the workspace.
- **Given** a calendar day (due date, start date, recurrence day, custom date field, digest day) **When** it is shown anywhere **Then** it is exactly the day that was entered.

## Notes
- **No setting and no migration.** The zone is the one constant `WORKSPACE_TZ` (`Asia/Kolkata`, `src/lib/work-day.ts`). A setting per workspace is a later story.
- **Two kinds of date, two sets of functions** in `src/lib/dates.ts`. Calendar days are stored as midnight UTC: `day`, `weekdayDay`, `fullDay`, `fullWeekdayDay`. Instants: `localDay`, `localWeekdayDay`, `localFullDay`, `localFullWeekdayDay`, `localTime`, `moment`, and `momentWithZone` for what leaves the app. Giving a calendar day to an instant function does not change the day in India, so it would go unnoticed: choose by what the value is.
- `zoneName` is the one function that knows the short name, "IST". An email that gives only a day carries no zone name.
- "Today" for an instant is `isSameLocalDay`.
- One formatter per zone is kept and used again, because these run for every row.
- **Mockups.** No new mockup: nearly all approved mockups already show local-style times with no zone name, so the screens come back to them (S34 is the one named above). Three older ones show UTC: S19, S20 ("Times are UTC until S106") and S46. S42 shows "4:12 pm IST" on a staff screen, and S44 shows the approval link with no zone name. This story's decision replaces those texts.
- The export of the whole workspace and the personal data files are for machines and stay in UTC (S136).

## Results (2026-12-22, with S136)
- Typecheck clean; eslint clean on every touched file.
- Unit project: 2,098 tests in 103 files passed. Integration: 955 tests in 36 files that cover the touched areas passed; the other integration files were not run here.
- Browser, 14 specs in both projects: 372 passed, 2 failed. Both failures were one test of the new `e2e/local-times.spec.ts`, whose `main` locator also matched the loading screen. After the fix that spec passed 30 of 30 (3 repeats). The other 13 specs ran once.
- Not run for this story: the other browser specs, the performance budget, visual QA.

## Test plan
- Unit: the functions on both sides of local midnight (18:29:59Z and 18:30:00Z), month and year ends, a leap day; calendar days do not move; each area with an instant that falls on another day in UTC.
- Integration: `tests/integration/local-times.test.ts` reads every staff area back from the database.
- E2E (Playwright): `e2e/local-times.spec.ts`: a task page, the portal and an approval link, in a browser set to New York.
