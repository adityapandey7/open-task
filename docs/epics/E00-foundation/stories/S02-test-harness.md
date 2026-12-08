---
id: S02
epic: E00
title: Vitest and Playwright harness with screenshots
status: done
ui: false
size: S
depends_on: [S01]
mockup: ""
---

## User story
As a developer, I want unit and browser test harnesses, so that every story can be verified.

## Acceptance criteria
- **Given** the app **When** I run `npx vitest run` **Then** a sample test passes.
- **Given** the app **When** I run `npx playwright test` **Then** a smoke test passes and saves 1280px and 390px screenshots.

## Notes
Screenshots go to `e2e/__screenshots__/` and `test-results/`.

## Test plan
- Unit: sample test.
- E2E (Playwright): smoke test at both widths.
