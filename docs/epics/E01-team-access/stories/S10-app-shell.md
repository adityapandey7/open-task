---
id: S10
epic: E01
title: Responsive app shell with role-aware navigation
status: ready
ui: true
size: S
depends_on: [S06, S09]
mockup: ""
---

## User story
As a user, I want navigation that fits my role and screen, so that I can reach what I am allowed to use.

## Acceptance criteria
- **Given** each role **When** signed in **Then** navigation shows only permitted areas.
- **Given** a forbidden URL **When** opened directly **Then** the server denies it.
- **Given** a 390px screen **When** the menu opens **Then** all permitted areas are reachable.

## Notes
Responsive web, English only.

## Test plan
- Unit: navigation items per role.
- E2E (Playwright): one test per acceptance criterion.
