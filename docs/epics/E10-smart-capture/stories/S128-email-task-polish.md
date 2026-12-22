---
id: S128
epic: E10
title: Close small mockup gaps in email-created tasks
status: done
ui: true
size: S
depends_on: [S82, S106]
mockup: "docs/epics/E10-smart-capture/mockups/S82-task-from-email.html"
---

## User story
As a member of the team, I want tasks that came by email to look as approved, so that I can see at a glance where they came from.

## Acceptance criteria
- **Given** the items below **When** each is reviewed **Then** it is fixed, or recorded under Outcome as accepted with the reason.

## Notes
From the visual check of S82:
- layout of the notice for a removed original message
- spacing of the Needs triage banner and the Set client panel
- missing icons, and the border of the Email badge
- the message about a conflict names who changed the task and when

No screenshot existed for: Source loading and failed, original message loading, a refused message, long text, Saving, client not found.

The mockup is approved; this story brings the screens back to it.

## Test plan
- E2E (Playwright): one assertion per fixed item, both widths, with screenshots compared with the mockup.

## Outcome
Fixed
- Removed original message: one block of text beside an info icon, in a neutral box (it was broken into columns with a black border).
- Needs triage banner and Set client panel: the space below them and above the title, and the warning icon.
- Icons: warning on every error, lock on the refused message and on the button that is off, document on View original message, info on the field error, a spinner beside "Loading..." and "Saving", a tick on "Client set to ...".
- The amber labels "Needs triage" and "Reported done" have their border.
- A conflict says "<client> was chosen by <name> on <date and time>". When something other than the client changed, the title is "This task has changed." instead of naming a client nobody set.

Accepted
- The Email mark itself has no border: the mockup draws none; the bordered label next to it is the one that was missing.
- The text of an alert has the alert's colour, not the dark text of the mockup: every alert in the app does.

Screenshots: `S128-*` for Source loading and failed, original message loading, long and refused, Saving, and a client that is gone. All could be reached.
