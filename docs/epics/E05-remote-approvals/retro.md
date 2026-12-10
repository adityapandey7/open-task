# Retro — E05 Remote approvals

Date: 2026-12-11

## What went well
- All seven stories (S40–S46) are done. The last full run after S46 passed: typecheck, lint, Vitest (1,668 tests, four clean repeats after the isolation fix) and Playwright (767 passed, 1 skipped, exit 0).
- The plan held. The order S45 → S43 → S40 → S41 → S42 → S44 → S46 needed no replan, and each story built on the one before without rework of its interfaces.
- Independent visual QA again caught real defects the implementer's own checks missed: S42 had unstyled banners, a duplicated warning and a dialog title clipped on a phone. Those were fixed before S42 was closed.
- A repeated e2e run (`--repeat-each=3`) was used on S42, S44 and S46 specs and caught a race the implementer had introduced in `send-to-client.spec.ts`.
- Security-relevant pieces had tests aimed at the risk: identical neutral page for every dead link, tokens never logged or stored in plain text, no phone numbers in any other DTO, opt-out checked again at send time, no duplicate sends under concurrent retries.
- The user answered the S40 mockup and the three remaining mockups with the recommended options, so no story waited on an approval after that.

## What didn't (friction, rework, failed loops, mockup revisions, flaky tests)
- **Parallel agents fight over shared resources.** While S44 was built and a Playwright run was active, Vitest runs failed with Postgres "too many connections" (error 53300), and one agent's `tsc` and build broke on another agent's half-written files. Agents had to wait or use `--maxWorkers=2`.
- **An intermittent integration test.** `tests/integration/isolation.test.ts` ("rejects the unusable id …") read the whole `memberships` table before and after, but all test files share one database and run in parallel, so any file that added a membership in between failed it. It failed in 2 of 6 full runs after S46. Fixed in this wrap-up by comparing only rows seen before and the test's own workspace.
- **Screenshots of the wrong state.** Several S46 History-row states had screenshots of the Comments tab, so visual QA could not check them; S44 had no screenshots for loading, saving, failed and image states at all.
- **Mockup composites are unreadable.** The mockup PNGs are single 50,000px sheets; reviewers could only compare against the HTML source.
- **Implementers opened only a few of their own screenshots again** (3 of 26 for S42, 12 of 44 for S44, 3 of 30 for S46). Visual QA had to open the rest.
- **A shell append was used once more** (S42 appended CSS with a heredoc), despite the rule in the agent prompt and in the delegation brief.
- **Migration names.** `prisma migrate dev` names a new migration with today's date (2026-12-10), which sorts before earlier future-dated folders such as `20261212…`; two agents had to rename or hand-write migrations.
- **A flaky e2e test** in `tasks.spec.ts` ("a choice that is no longer allowed creates nothing", mobile) failed once in a full run and passed 8 of 8 alone; logged as S119, cause not found.
- Mockup revisions: 0. Fix loops used: S42 one (visual blockers), S46 one (a race in an existing spec), none over three.
- A usage limit interrupted an implementer (S43) and a visual QA run (S46); both were resumed with their work intact.

## Improvements
Each item is concrete and actionable. Target = where the change goes.

| # | Improvement | Target (CLAUDE.md / skill / agent / template / code / tests) | Status (open / adopted / dropped) |
|---|-------------|------|--------|
| 1 | Only one agent at a time runs Playwright or the full Vitest suite; agents building in parallel run only the specs they touch, and use `--maxWorkers=4` or fewer for Vitest when connection errors appear. | skill (my-ship-epic), agent (implementer) | adopted |
| 2 | Integration tests share one database and run in parallel: scope assertions to rows the test created or to its own workspace, never to a whole-table read before and after. | agent (implementer, tester) | adopted |
| 3 | A screenshot must show the state its name says (the right tab open, the dialog open); implementers check each screenshot's content, not only that the file exists. | agent (implementer) | adopted |
| 4 | A new migration folder must sort after the last existing folder; check the name after `prisma migrate dev` and rename before applying if needed. | CLAUDE.md | adopted |
| 5 | Mockup designers save per-state or cropped PNGs (no sheet taller than about 4,000px) so visual QA can compare against the image, not only the HTML source. | template (mockup-guidelines), agent (mockup-designer) | adopted |
| 6 | (carried from E04 #3) New or changed e2e specs run with `--repeat-each=3` before reporting. Followed in practice in E05. | agent (implementer, tester), template (verify-checklist) | adopted |
| 7 | (carried from E04 #6) Implementers open every screenshot they produce, or list the ones they did not open. | agent (implementer) | adopted |

## Metrics
- Stories: 7/7 done · Fix loops: 2 (S42 visual blockers, S46 spec race), none over 3 · Mockup revisions: 0 (S40, S42, S44 and S46 approved by the user in chat, with the designers' recommended choices) · Deviations from plan: S42 added a create-only tenant-guard scope for the outbox and job tables and an `approval_messages` table; S44 added a `via_link` column on comments and a Comment action on the link page; S46 added `ChangeSource.AUTOMATIC`, a reminder marker on approvals and message kinds; follow-up stories S119 (flaky test) and S120 (UI polish) added.
