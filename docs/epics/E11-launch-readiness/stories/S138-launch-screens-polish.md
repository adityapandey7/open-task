---
id: S138
epic: E11
title: Close small mockup gaps in E11 screens and capture a full request history
status: done
ui: true
size: S
depends_on: [S91, S92, S93, S136]
mockup: "docs/epics/E11-launch-readiness/mockups/S93-data-requests.html"
---

## User story
As an Admin, I want the export, privacy and personal data pages to look as approved, so that these rarely used pages are easy to trust.

## Acceptance criteria
- **Given** a workspace with requests that are preparing, failed, expired and done **When** the history opens **Then** each has its badge, a failed one its reference, and the line above counts them, as in the S93 mockup.
- **Given** the items below **When** each is reviewed **Then** it is fixed, or recorded under Outcome as accepted with the reason.

## Notes
From `visual-qa-S91.md`, `visual-qa-S92.md` and `visual-qa-S93.md`:
- S91 and S93, phone: the size of a file is on its own line under its name
- S92: the green banner after a withdrawal has the check icon
- S92 on desktop: the end of the notice gives no hint that it scrolls, because it ends exactly between two paragraphs
- S93: a hint sits tight against the field above or below it
- S93: the badge of an access copy in progress reads "In progress", the mockup "Preparing"
- S93, person not found: the field keeps the old text and the button reads "Continue to erasure"; the mockup empties the field and says "Continue"
- S93: an access copy in progress was only captured at 0 percent

Accepted before, not part of this story: the app's own frame around the pages, they/their wording, no "avatar", plain busy text during an erasure.

The mockups are approved; this story brings the screens back to them.

## Test plan
- E2E (Playwright): one assertion per fixed item and the seeded history, both widths, with screenshots compared with the mockups.

## Outcome
Built:
- A test with five seeded requests (preparing, failed, erased, expired, done) checks every row, badge and the line "5 requests. 1 preparing, 1 failed." The page needed no change.
- Phone: the size of a file is on its own line under its name, on the export page and on an access copy.
- The banner after a withdrawal has the check icon.
- The notice box has a shadow at its lower edge while there is more to read; it is gone at the end of the text.
- New request: 8 px between the hint and the field, as in the mockup. The error under the field is red again (a more general rule made it grey), also in the erasure dialog.
- The badge of an access copy in progress reads "Preparing". An erasure keeps "In progress", as in its mockup.
- Person not found: the field is emptied, the hint gives way to the error, Erasure stays chosen and the button reads "Continue".
- An access copy is also captured at 40 percent, with its first step done.
- Found on the way and fixed: the names of the two zip files had the UTC day, so a file made before 05:30 in India was named after the day before.

Accepted:
- The failed row shows the person's role and not its reference, as the mockup does; there only the erased person has a "Ref". The reference of a failed request is on its own page, one click away, and the test opens it. The criterion's text can be read differently.
- The counts are under the table, as in the mockup.
- The scroll hint is a shadow and not a heading cut in half: the notice text is a placeholder, and a height that cuts today's text would not cut the final one.
- "They/their", no "avatar", the app's own frame and plain busy text: accepted before.
