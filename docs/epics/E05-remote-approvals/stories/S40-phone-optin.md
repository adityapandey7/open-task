---
id: S40
epic: E05
title: Phone numbers and WhatsApp opt-in
status: ready
ui: true
size: S
depends_on: [S11, S30]
mockup: ""
---

## User story
As a user, I want to add my number and opt in, so that I get WhatsApp messages only if I agree.

## Acceptance criteria
- **Given** any user **When** saving a valid phone number and opting in **Then** the consent time is recorded.
- **Given** no opt-in or after opt-out **When** a WhatsApp send is requested **Then** none is sent.

## Notes
India first; accept international numbers in standard format.

## Test plan
- Unit: number validation and consent gate.
- E2E (Playwright): one test per UI-observable criterion.
