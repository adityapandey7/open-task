---
id: S58
epic: E07
title: In-app notifications
status: ready
ui: true
size: M
depends_on: [S16, S19, S37]
mockup: ""
---

## User story
As a user, I want in-app notifications, so that I notice what needs me.

## Acceptance criteria
- **Given** I am assigned or mentioned, or an approval is decided on my task **When** it happens **Then** an in-app notification appears.
- **Given** my own action **When** it happens **Then** I am not notified.
- **Given** I lost access to a task **When** opening its notification **Then** no details show.

## Notes
NT-1 (in-app), NT-3.

## Test plan
- Unit: event to recipient mapping.
- E2E (Playwright): one test per acceptance criterion.
