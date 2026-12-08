---
id: S81
epic: E10
title: Inbound email pipeline with fake provider
status: ready
ui: false
size: M
depends_on: [S07, S80]
mockup: ""
---

## User story
As an agency, I want incoming mail filtered safely, so that only selected senders are read.

## Acceptance criteria
- **Given** mail from a sender not allowed **When** received **Then** the body and attachments are discarded unread by the app.
- **Given** an unknown address **When** received **Then** nothing is stored.
- **Given** the same message twice **When** received **Then** it is processed once.
- **Given** an unmatched message **When** logged **Then** only metadata and reason are kept.

## Notes
Email text is stored only for matched tasks. A bounce reply to unmatched senders is an open question.

## Test plan
- Unit: pipeline tests with fake provider messages.
- E2E (Playwright): not applicable.
