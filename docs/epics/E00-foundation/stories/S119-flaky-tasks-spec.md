---
id: S119
epic: E00
title: Find the root cause of the flaky tasks.spec "a choice that is no longer allowed creates nothing" (mobile)
status: draft
ui: false
size: S
depends_on: []
mockup: ""
---

## User story
As a developer, I want e2e failures to mean something, so that a red run is a real problem.

## Acceptance criteria
- **Given** the full Playwright suite **When** it runs repeatedly **Then** `tasks.spec.ts` "a choice that is no longer allowed creates nothing" does not fail, with the cause named in the story's notes.

## Notes
Seen once on 2026-12-11 in a full run during S42 (mobile project): after the second submit, `page.goto("/tasks/new")` showed no "No clients assigned to you" text. It passed 8 of 8 when run alone with `--repeat-each=4`, and a second full run was clean. Possible cause: the `goto` races the previous server action's response or the removal of the `client_managers` row. This story needs a root cause, not a retry or a longer timeout (RETRO rule for flaky tests).

## Test plan
- E2E (Playwright): repeat the spec under full-suite load until the cause is shown.
