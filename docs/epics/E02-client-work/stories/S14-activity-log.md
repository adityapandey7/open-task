---
id: S14
epic: E02
title: Activity log service
status: ready
ui: false
size: S
depends_on: [S06]
mockup: ""
---

## User story
As an agency, I want every change recorded, so that I can see who did what, when and from where.

## Acceptance criteria
- **Given** any recorded change **When** saved **Then** actor, time, field, old and new value, and source are stored.
- **Given** an existing entry **When** any app path tries to edit it **Then** it cannot be changed.

## Notes
Sources include app, import, email and WhatsApp. Erasure requests (S93) anonymise personal details.

## Test plan
- Unit: entry shape and append-only behaviour.
- E2E (Playwright): not applicable.
