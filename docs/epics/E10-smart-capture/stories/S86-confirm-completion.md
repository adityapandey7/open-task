---
id: S86
epic: E10
title: Confirm reported completion
status: ready
ui: true
size: M
depends_on: [S26, S85]
mockup: ""
---

## User story
As a Manager or task owner, I want to confirm reported completions, so that nothing closes without a person approving it.

## Acceptance criteria
- **Given** an emailed "Done" **When** processed **Then** the task stays open with a "Reported done - confirm" banner and appears in the confirmer's My Work.
- **Given** a permitted person clicks Confirm in the app **When** saved **Then** it completes and logs both reporter and confirmer.
- **Given** Dismiss **When** clicked **Then** the flag clears and status is unchanged.
- **Given** a Client **When** confirming **Then** it is denied.

## Notes
User decision: a "Done" reported by email or WhatsApp waits for a person to confirm in the app. Permitted confirmers (Admin, the client's Manager, or the task owner) are an assumption; whether an owner may confirm their own report is open. WhatsApp reports use the same flow (S88).

## Test plan
- Unit: flag lifecycle and permissions.
- E2E (Playwright): one test per acceptance criterion.
