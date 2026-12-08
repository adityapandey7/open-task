---
id: S97
epic: E11
title: '[ACCOUNTS] Real inbound email provider'
status: ready
ui: false
size: M
depends_on: [S81, S94]
mockup: ""
---

## User story
As a team member, I want real forwarded mail processed, so that Smart Capture works for customers.

## Acceptance criteria
- **Given** a real message to a forwarding address **When** received **Then** it passes through the S81 rules.
- **Given** a webhook with an invalid signature **When** received **Then** it is rejected.
- **Given** a spoofed sender that fails authentication checks **When** received **Then** it is not processed.

## Notes
NEEDS ACCOUNTS: inbound email service and DNS.

## Test plan
- Unit: signature and sender authentication checks with fixtures.
- E2E (Playwright): not applicable. Manual check with a real message.
