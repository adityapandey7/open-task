---
id: S44
epic: E05
title: Approve from a link without login
status: ready
ui: true
size: S
depends_on: [S42, S43]
mockup: ""
---

## User story
As a client, I want to approve from a link, so that I do not need to sign in.

## Acceptance criteria
- **Given** a valid link **When** opened signed out **Then** the deliverable and the Approve, Request changes and Comment actions show.
- **Given** a link preview bot or mail scanner opens it **When** only loading the page **Then** no decision is made.
- **Given** an invalid link **When** opened **Then** no task details are revealed.

## Notes
CP-3. Decision rules from S37 apply.

## Test plan
- Unit: GET has no side effects.
- E2E (Playwright): one test per acceptance criterion.
