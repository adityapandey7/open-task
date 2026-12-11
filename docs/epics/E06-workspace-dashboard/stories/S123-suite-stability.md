---
id: S123
epic: E06
title: Rule out a double-send race and fix the remaining load-only test failures
status: draft
ui: false
size: S
depends_on: []
mockup: ""
---

## User story
As a developer, I want a full verify run to fail only for real problems, so that a red run means something.

## Acceptance criteria
- **Given** `tests/integration/approval-reminder.test.ts` "send it once even when both handlers run for the same job" **When** it runs under full-suite load repeatedly **Then** it never sends twice, and the earlier one-off failure (2026-12-11, during S51) is explained: a real race fixed in code, or a test-only cause fixed in the test.
- **Given** S119 (tasks.spec duplicate "No clients assigned to you" heading) **When** investigated **Then** the cause is named and fixed (see S119 notes).

## Notes
E06 retro item 5. Seen during E06 only under full-suite load; each passed when run alone. Fixed already in E06: test email collisions (12 characters), sign-in race (park the page first), timing tests moved to the serial perf step, a broad status locator in invite-team.spec.

## Test plan
- Integration and E2E: repeat the affected tests under full-suite load until the cause is shown.
