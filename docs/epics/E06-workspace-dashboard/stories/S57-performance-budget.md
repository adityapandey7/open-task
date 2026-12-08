---
id: S57
epic: E06
title: Performance budget at 5,000 tasks
status: ready
ui: false
size: M
depends_on: [S48, S50]
mockup: ""
---

## User story
As a user of a busy workspace, I want a fast dashboard, so that it stays usable as work grows.

## Acceptance criteria
- **Given** a seed of 5,000 tasks **When** the dashboard loads in the test environment **Then** it takes under 2s.
- **Given** the same data **When** filters change **Then** results appear in under 500ms.
- **Given** a budget is exceeded **When** the performance test runs **Then** it fails.

## Notes
Whether the budget is per workspace, and on what network and device, is an open question.

## Test plan
- Unit: seed script check.
- E2E (Playwright): timed dashboard load and filter tests.
