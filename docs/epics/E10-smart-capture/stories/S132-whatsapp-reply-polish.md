---
id: S132
epic: E10
title: Close small mockup gaps in WhatsApp reminders and replies
status: done
ui: true
size: S
depends_on: [S87, S88, S106]
mockup: "docs/epics/E10-smart-capture/mockups/S88-whatsapp-reply.html"
---

## User story
As a member of the team, I want what came by WhatsApp to be shown as approved, so that I can see who asked for what and how.

## Acceptance criteria
- **Given** the items below **When** each is reviewed **Then** it is fixed, or recorded under Outcome as accepted with the reason.

## Notes
From the visual checks of S87 and S88 (mockups `S87-whatsapp-reminders.html` and `S88-whatsapp-reply.html`):
- History entries: the icon in its circle, the Internal chip, weekdays and the text of the reason (with S130)
- icons on the consent banners, and the green bordered "WhatsApp is on" box
- alignment of the rows in the notification preferences
- the line "In reply to reminder for T-xxx", and "View message" inside the banner

Local times are S106.

No screenshot existed for: the ask, silent and alternative states, the views of an Admin and of a client, a number that is stored while WhatsApp is off, and the rows with a registered number on the S80 page.

The mockups are approved; this story brings the screens back to them.

## Test plan
- E2E (Playwright): one assertion per fixed item, both widths, with screenshots compared with the mockups.

## Outcome
Fixed
- History: built once with S130.
- Icons on the banners of Phone and WhatsApp and of Notifications, and the green box around "WhatsApp is on". The portal's profile uses the same form and has them too.
- Notification preferences: the columns have the mockup's width, and the two "When" choices are no longer pushed apart.
- The opened message says "In reply to reminder for T-xxx" when it answered a reminder. Messages received before this change do not have it.
- "View message" is in the banner (built with S131).

Accepted
- The mockup's "her profile" and "his profile" are "their profile".
- Times are written as everywhere in the app.

Screenshots: `S132-*` for the ask and a registered number on the Email capture page, the silent cases in History, the Admin's banner, the client's page, and a number kept while WhatsApp is off.

Not reached: the chat bubbles of the ask, the silent cases and the reminders are WhatsApp's own screens, not the app's (tests read the messages instead). The alternative with a confirming reply was drawn for a decision and not chosen, so it does not exist.
