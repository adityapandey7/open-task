---
id: S96
epic: E11
title: '[ACCOUNTS] Real outbound email provider'
status: ready
ui: false
size: S
depends_on: [S07]
mockup: ""
---

## User story
As a user, I want real email delivery, so that sign-in links and notifications reach me.

## Acceptance criteria
- **Given** real credentials **When** sign-in or notification mail is sent **Then** it arrives through the same adapter.
- **Given** a bounce or provider error **When** it occurs **Then** it is recorded.

## Notes
NEEDS ACCOUNTS: email provider and sending domain. Order kept as drafted.

## Test plan
- Unit: adapter contract and error handling with a stubbed provider.
- E2E (Playwright): not applicable. Manual delivery check with real credentials.

## Prerequisite (2026-12-09)
S101 (rate limits on sign-in and sign-up email requests) must be done before real email is switched on.
