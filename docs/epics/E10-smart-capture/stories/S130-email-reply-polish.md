---
id: S130
epic: E10
title: Close mockup gaps in email reply updates
status: done
ui: true
size: S
depends_on: [S85, S106]
mockup: "docs/epics/E10-smart-capture/mockups/S85-email-reply-update.html"
---

## User story
As a member of the team, I want a change that came by an email reply to be shown as approved, so that I can trust and check it.

## Acceptance criteria
- **Given** the items below **When** each is reviewed **Then** it is fixed, or recorded under Outcome as accepted with the reason.

## Notes
From the visual check of S85:
- History entries: the icon in its circle, the text of the reason, the Internal chip
- the From email mark in the task header
- wording of the live banner for a changed due date, and of the refusal for someone without the right
- the error panel: its icon, and Try again as an outlined button

No screenshot existed for: the History entries "not applied" and "reported done", the banner for the person who confirms, and the list row.

The mockup is approved; this story brings the screens back to it. S132 has the same History items for WhatsApp: build them once.

## Test plan
- E2E (Playwright): one assertion per fixed item, both widths, with screenshots compared with the mockup.

## Outcome
Fixed
- History, for every source (also S131, S132 and S133): the icon in its circle, the Internal chip, weekdays on a date a message moved, and the reason: who sent it, their role and where they have no edit rights, what a finished task's reply asked for ("..." ignored), or the subject it answered.
- The notes above the title: a finished task says the day it was completed, when that is known; someone without the right "can view T-n but cannot edit it, so the request was ignored."; the sender is told "Nothing was sent back to you by email."
- The error panel: the warning icon, and Try again as an outlined button. The removed and refused messages have their icons.
- The From email mark lines up with the labels beside it.

Accepted
- The banner for a due date that changes while the page is open: the app has no live updates. The Due date line says it on load ("Was ... Changed by email").
- From email is shown on a task an email created, not on one an email changed: that is what the mark means since S82.
- A refusal does not say what was asked for ("request to move the due date"): the text of a refused sender is not kept, on purpose.
- Dates in Details have no weekday, and times are written as everywhere in the app.
- Full names are used where the mockup has first names, so that two people are never mixed up.
- In History the time comes before the mark, and only refused entries are bold: one shared order for all sources.

Screenshots: `S130-*` for History "not applied" and "reported this done", the banner for the person who confirms, and the list row. All could be reached.
