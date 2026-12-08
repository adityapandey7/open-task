---
id: S32
epic: E04
title: Client users invite colleagues
status: ready
ui: true
size: S
depends_on: [S30]
mockup: ""
---

## User story
As a client user, I want to invite colleagues, so that my team can review work too.

## Acceptance criteria
- **Given** a permitted client user **When** inviting a colleague **Then** the new user joins the same company.
- **Given** a client **When** trying to set another company or an internal role **Then** it is rejected.

## Notes
Whether every client user is "permitted" or only a client admin is an open question.

## Test plan
- Unit: forced company and role values are rejected.
- E2E (Playwright): one test per acceptance criterion.
