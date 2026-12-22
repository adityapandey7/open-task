---
id: S133
epic: E10
title: Close small mockup gaps in WhatsApp photo replies
status: done
ui: true
size: S
depends_on: [S89, S134, S106]
mockup: "docs/epics/E10-smart-capture/mockups/S89-whatsapp-photo.html"
---

## User story
As a member of the team, I want a photo that came by WhatsApp to be shown as approved, so that I can check it before it goes to the client.

## Acceptance criteria
- **Given** the items below **When** each is reviewed **Then** it is fixed, or recorded under Outcome as accepted with the reason.

## Notes
From the visual check of S89:
- History: the icon column, the badges and the wording
- rejected rows: icons and weight
- the channel icon on the S80 page
- the Deliverable panel: thumbnail, size and "Added by"
- "View message" as a link, not a grey pill
- the badge "Shared with you" in the portal

No screenshot existed for: the silent cases (unknown number, no right).

S35 offers the newest version by default, so a photo can become the default. S134 added the warning for that; the default stays.

The mockup is approved; this story brings the screens back to it.

## Test plan
- E2E (Playwright): one assertion per fixed item, both widths, with screenshots compared with the mockup.

## Outcome
Fixed
- History: the photo icon, "added a photo", under it the version, file name and size, and the "Internal only" label while the version is not shared. The comment sent with it says "sent with the photo".
- Rejected rows: the warning icon in its circle, and bold text in the normal colour.
- Email capture: the Channel column has the WhatsApp or Email icon with the word.
- Deliverable panel: a small picture of a photo that came by WhatsApp (an icon if it cannot be drawn). Size and "Added by" were already there.
- "View message" looks like a link everywhere. The opened message lists the version it brought ("Attached Version 2, Internal only") and says the file stays on the task when the text is deleted.
- "Shared with you" on the versions in the portal.

Accepted
- A rejected row does not say "one reply sent": the app does not record in History whether the hourly limit held the reply back.
- The newest version stays the default to send (S134 warns).

Screenshots: `S133-*` for someone with no right (History) and an unknown number (the Admin's list). A number that belongs to nobody leaves no trace at all, so there is nothing to show for it; the picture has the numbers of a person who has not reviewed the text and of a client user.
