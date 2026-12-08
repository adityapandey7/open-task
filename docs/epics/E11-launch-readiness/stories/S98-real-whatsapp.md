---
id: S98
epic: E11
title: '[ACCOUNTS] Real WhatsApp provider'
status: ready
ui: false
size: M
depends_on: [S42, S88, S89, S94]
mockup: ""
---

## User story
As a user, I want real WhatsApp messages and replies, so that reminders work on my phone.

## Acceptance criteria
- **Given** approved templates **When** a reminder or approval is sent **Then** it is delivered through the adapter.
- **Given** a real inbound reply with a valid signature **When** received **Then** S88/S89 rules apply; an invalid signature is rejected.

## Notes
NEEDS ACCOUNTS: WhatsApp Business account, number, message templates. Check the chosen provider's template and opt-in rules first.

## Test plan
- Unit: signature verification and payload mapping with fixtures.
- E2E (Playwright): not applicable. Manual check on a real number.
