---
id: S03
epic: E00
title: Postgres, Prisma and resettable test database
status: done
ui: false
size: S
depends_on: [S01]
mockup: ""
---

## User story
As a developer, I want Postgres with Prisma and a resettable test database, so that data features can be built and tested reliably.

## Acceptance criteria
- **Given** an empty database **When** migrations run **Then** the schema is applied.
- **Given** two test runs **When** each starts **Then** neither sees the other's data.

## Notes
Postgres + Prisma is a user decision.

## Test plan
- Unit: integration tests for migration and reset.
- E2E (Playwright): not applicable.
