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

## E07 sightings (2026-12-12)
- `tests/integration/tasks.test.ts` "numbers a larger burst without gaps or repeats" failed once in a full Vitest run during S124 verify (3.5 s, under load); passed 5 of 5 alone and in the next full verify. Task numbering must never repeat: check this too.
- S124 implementer saw e2e timeouts (`task-activity-adversarial`, `approval-reminder:136` ECONNRESET, `send-to-client:576`) under parallel agent load; all passed on rerun.
- 2026-12-14: the burst test also failed in S58 verify and the S58 implementer's first run (P2028 "Unable to start a transaction" there). Did not reproduce in 1 integration-only and 2 full runs after a machine restart.
- `tests/integration/team.test.ts` "keeps an Admin when at once each deactivates themselves" failed once in a full run: the serializable retry in `team-store.ts` (`serializable`, ATTEMPTS) ran out on a write conflict under load. Pre-existing E01 code.
- 2026-12-14: burst test cause found (P2028 under Prisma's 2 s default maxWait once task creates also wrote notifications); fixed in `src/server/data/index.ts` (`maxWait: 10_000`), next full verify passed. Watch it.
