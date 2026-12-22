---
id: S140
epic: E07
title: Show the daily summary in the app and fix its link
status: done
ui: true
size: S
depends_on: [S58, S59, S61]
mockup: docs/epics/E07-notifications/mockups/S61-daily-digest.html
---

## User story
As a member of the team, I want my daily summary in the bell too, and its link to open My Work, so that I can start the day from it.

## Acceptance criteria
- **Given** someone gets the daily summary by email or WhatsApp **When** they open its link **Then** My Work opens. (It led to "Page not found": the message said `/my-work`, the page is `/home`.)
- **Given** something is due today, overdue or waiting for review, and "Daily summary" is on in the app **When** the summary runs **Then** the bell and the notification list have one entry with the counts, as in mockup state 6.
- **Given** the entry **When** it is opened **Then** it is marked as read and My Work opens.
- **Given** "Daily summary" is off in the app, or there is nothing to report **When** the summary runs **Then** there is no entry.
- **Given** only the app is chosen, not email or WhatsApp **When** the summary runs **Then** the entry is made all the same.
- **Given** the summary runs twice for one day **When** the second run ends **Then** there is still one entry.

## Notes
- Found while closing S125. S61 left the entry out because a notification needed a task; since S66 it does not.
- The approved mockup is S61, state 6. The entry shows counts only, never a title, so it can reveal nothing.
- The counts are of the moment the summary was made. They are kept in the notice's key, as the day of a skipped recurring task is: `daily-digest:<day>:<due>:<overdue>:<waiting>`. The delivery job is what makes it once per day.
- Migration: one new event kind, and it may be stored without a task.

## Test plan
- Unit: the words for each combination of counts; reading the key.
- Integration: stored once with the right counts; off in the app; only the app chosen; nothing to report; the link.
- E2E (Playwright): the entry in the bell and in the list, opened to My Work, both widths, compared with the mockup; the link in the email opens My Work.
