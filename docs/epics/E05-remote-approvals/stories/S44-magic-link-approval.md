---
id: S44
epic: E05
title: Approve from a link without login
status: done
ui: true
size: S
depends_on: [S42, S43]
mockup: docs/epics/E05-remote-approvals/mockups/S44-magic-link-approval.html
---

## User story
As a client, I want to approve from a link, so that I do not need to sign in.

## Acceptance criteria
- **Given** a valid link **When** opened signed out **Then** the deliverable and the Approve, Request changes and Comment actions show.
- **Given** a link preview bot or mail scanner opens it **When** only loading the page **Then** no decision is made.
- **Given** an invalid link **When** opened **Then** no task details are revealed.

## Notes
CP-3. Decision rules from S37 apply.

## Test plan
- Unit: GET has no side effects.
- E2E (Playwright): one test per acceptance criterion.

## Progress
- Built (not committed): /approve/<token> page, server actions (decide, comment), token-checked file route, whitelisted reads in `src/server/portal/link.ts` registered in the portal registry, "by link" on staff approval panel and comments (migration `20261212160000_comment_via_link`), headers in `next.config.ts`.
- Tests: unit `tests/unit/approval-link-page.test.ts`, integration `tests/integration/approval-link-page.test.ts`, e2e `e2e/approve-by-link.spec.ts` (84 runs with `--repeat-each=3`, all pass). Full e2e suite not yet run by the implementer.
- Not drawn by e2e: state 4 (loading flash). Error wording of empty/too-long notes uses the shared S37 text, not the mockup's.
