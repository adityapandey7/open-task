---
id: S24
epic: E02
title: '"All clients" task split'
status: ready
ui: true
size: S
depends_on: [S15]
mockup: ""
---

## User story
As an Admin or Manager, I want to create a task for all clients at once, so that I do not repeat it per client.

## Acceptance criteria
- **Given** an Admin choosing "All clients" **When** saving **Then** one independent task per active client is created after a count confirmation.
- **Given** a Manager **When** choosing it **Then** only assigned clients get tasks.
- **Given** one copy is edited **When** saved **Then** the others are unchanged.

## Notes
TM-3.

## Test plan
- Unit: fan-out per role and independence of copies.
- E2E (Playwright): one test per acceptance criterion.
