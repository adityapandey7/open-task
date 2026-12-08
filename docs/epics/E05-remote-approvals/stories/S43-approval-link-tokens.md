---
id: S43
epic: E05
title: Secure approval link tokens
status: ready
ui: false
size: M
depends_on: [S37]
mockup: ""
---

## User story
As an agency, I want approval links that are tightly scoped, so that approving without login stays safe.

## Acceptance criteria
- **Given** a token **When** used before expiry **Then** it grants only that approval to that recipient.
- **Given** an expired, tampered, revoked or superseded token **When** used **Then** it is refused.
- **Given** a decision already made with it **When** reused **Then** no second decision is recorded.
- **Given** a deactivated recipient **When** used **Then** it is refused.

## Notes
CP-3. Expiry period is an open question. No story lets anyone deactivate a client user yet (open question), so set that state directly in tests.

## Test plan
- Unit: one test per refusal case and scope.
- E2E (Playwright): not applicable.
