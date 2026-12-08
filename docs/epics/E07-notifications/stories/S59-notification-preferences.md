---
id: S59
epic: E07
title: Notification preferences
status: ready
ui: true
size: M
depends_on: [S40, S58]
mockup: ""
---

## User story
As a user, I want to choose events and channels, so that I get only what is useful.

## Acceptance criteria
- **Given** a user **When** setting each event and channel on or off **Then** later sends obey it.
- **Given** a new user **When** viewing defaults **Then** the digest is on and only the three NT-3 events are instant.

## Notes
NT-4. No mobile push channel.

## Test plan
- Unit: preference resolution.
- E2E (Playwright): one test per acceptance criterion.
