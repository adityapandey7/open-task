---
id: S111
epic: E02
title: Stop the tag suggestion list shifting the Add button when it closes on blur
status: done
ui: true
size: S
depends_on: [S18]
mockup: "docs/epics/E02-client-work/mockups/S18-watchers-tags.html"
---

## User story
As a team member, I want Add to work on the first press after typing a tag, so that I do not have to press twice.

## Acceptance criteria
- **Given** a typed tag with the suggestion list open, at the bottom of the page **When** Add is pressed with the mouse **Then** the button does not move before the click, and the typed tag is added once.
- **Given** the list is open **When** the person leaves the field any other way **Then** it still closes.

## Notes
- Cause: pressing Add took focus from the field, which closed the list between the press and the click. The page got shorter, and at its end the browser scrolled, so the button moved from under the pointer.
- Fix: pressing Add keeps focus in the field, as pressing a suggestion already did. Nothing looks different, so there is no new mockup.

## Test plan
- E2E (Playwright): press and release as two steps, with the button's place checked between them.
