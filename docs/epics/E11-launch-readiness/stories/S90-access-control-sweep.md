---
id: S90
epic: E11
title: Access control and isolation sweep
status: ready
ui: false
size: M
depends_on: [S31, S53, S69, S79, S89]
mockup: ""
---

## User story
As an agency, I want every entry point checked, so that nobody sees data they should not.

## Acceptance criteria
- **Given** every route and server action **When** the role matrix suite runs **Then** each rejects unauthenticated, wrong-role and wrong-workspace calls.
- **Given** clients X and Y **When** exports, files, links, saved views and messages are tested **Then** X never receives Y or Internal data.
- **Given** a new unlisted endpoint **When** the suite runs **Then** it fails.

## Notes
Public endpoints (sign-in, approval link, inbound webhooks) need explicit entries with their own checks.

## Test plan
- Unit: registry-driven integration suite.
- E2E (Playwright): not applicable.
