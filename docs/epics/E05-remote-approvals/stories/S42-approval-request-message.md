---
id: S42
epic: E05
title: Approval request by email and WhatsApp
status: ready
ui: true
size: S
depends_on: [S07, S35, S40, S41]
mockup: ""
---

## User story
As a client, I want to be told when work needs my approval, so that I can act quickly.

## Acceptance criteria
- **Given** "Send to client" **When** saved **Then** each client user of that company gets an email with a link, plus WhatsApp if opted in.
- **Given** the message content **When** inspected **Then** it contains no Internal data and nothing about other clients.

## Notes
The link points to the portal until S44 provides the no-login page. The mockup covers message content.

## Test plan
- Unit: recipients and message content.
- E2E (Playwright): trigger send and assert fake provider records.
