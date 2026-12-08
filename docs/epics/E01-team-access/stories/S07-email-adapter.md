---
id: S07
epic: E01
title: Email adapter with fake provider
status: ready
ui: false
size: S
depends_on: [S03]
mockup: ""
---

## User story
As a developer, I want email sent through an adapter with a fake provider, so that features can be built without real accounts.

## Acceptance criteria
- **Given** the fake provider **When** the app sends an email **Then** it is recorded with recipient, subject and body, and nothing leaves the machine.
- **Given** a provider failure **When** sending **Then** the failure is recorded and can be retried.

## Notes
The real provider is S96.

## Test plan
- Unit: adapter contract tests, including simulated failure.
- E2E (Playwright): not applicable.
