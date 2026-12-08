---
id: S38
epic: E04
title: Portal Home
status: ready
ui: true
size: S
depends_on: [S33, S37]
mockup: ""
---

## User story
As a client, I want a home summary, so that I can see progress at a glance.

## Acceptance criteria
- **Given** shared work **When** a client opens Home **Then** in progress, awaiting approval and completed this month show.
- **Given** Internal or other-company tasks **When** counted **Then** they are excluded.

## Notes
CP-1. Counts follow status category.

## Test plan
- Unit: count queries with Internal and other-company data present.
- E2E (Playwright): one test per acceptance criterion.
