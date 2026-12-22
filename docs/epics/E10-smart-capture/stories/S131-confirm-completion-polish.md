---
id: S131
epic: E10
title: Close mockup gaps in confirm reported completion
status: done
ui: true
size: S
depends_on: [S86, S106]
mockup: "docs/epics/E10-smart-capture/mockups/S86-confirm-completion.html"
---

## User story
As the person who confirms reported work, I want the screens to look as approved, so that confirming on a phone is quick and clear.

## Acceptance criteria
- **Given** a removed status whose tasks move to a Done status **When** one of them is Reported done **Then** the report is cleared, as it is when someone completes the task.
- **Given** the items below **When** each is reviewed **Then** it is fixed, or recorded under Outcome as accepted with the reason.

## Notes
From the visual check of S86:
- on a phone the dialogs come from the bottom, with the two buttons side by side
- My Work "To confirm": the card, the boxed number and the layout of a row
- the success message as a pill with its icon, and its spacing
- icons on History entries, on the reporter's notices and on alerts
- Cancel is greyed while saving
- the wording "moved it from no status"
- the text of a list row is cramped

No screenshot existed for: already dismissed, right lost meanwhile, completed elsewhere, To confirm loading and failed, the notification of a dismissal.

The mockup is approved; this story brings the screens back to it.

## Test plan
- Integration: the report is cleared when a removed status moves its tasks to Done.
- E2E (Playwright): one assertion per fixed item, both widths, with screenshots compared with the mockup.

## Outcome
Fixed
- Removing a status whose tasks move to a Done status clears their reports and says so in History, as completing the task does. Moving them to any other status keeps the report.
- On a phone both dialogs stand on the bottom edge with the two buttons side by side.
- My Work "To confirm": one card with the number in a box; a row has the task and its client, who reported it and when, the status, and Review. On a phone they are stacked.
- The success message is a dark bar with a tick, with space around it.
- Icons on History entries, the reporter's notices, every alert, the field error and the notifications (amber for a report that arrived or was dismissed).
- Cancel is greyed while saving.
- "moved it from no status": the line is left out when the last status entry is the task's creation.
- The list row: the label, the mark and the name wrap with space between them. This needed CSS only, so nothing is left for after S122.
- "View reply" (or "View message") in the banner opens the message itself for those who may read it; Close goes back to the banner. Others still get "See History".

Accepted
- No "View reply" inside the dialog: the message opens under History, behind the dialog. The banner has it.
- A confirmation and the status change it makes are two History entries: each says one thing.
- "Awaiting confirmation" lists the same columns as the task list (Owner and Due, not Reported by and Reported): the row says who reported it.
- "To confirm" while loading and after a failure: "Loading" is read out but not shown, the text is "The other sections are not affected.", and Try again stands under the alert. Every section of My Work does this.
- Notifications are in the app only, as decided for S86.

Screenshots: `S131-*` for already dismissed, completed elsewhere, right lost, To confirm loading and failed, the notification of a dismissal, and View reply. All could be reached.
