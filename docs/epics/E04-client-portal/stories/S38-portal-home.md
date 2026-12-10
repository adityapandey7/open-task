---
id: S38
epic: E04
title: Portal Home
status: done
ui: true
size: S
depends_on: [S33, S37]
mockup: "docs/epics/E04-client-portal/mockups/S38-portal-home.html"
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

## Progress
- 2026-12-10: implemented against the approved mockup and the S38 delegated decisions.
  - Server: `getPortalHome` in `src/server/portal/read.ts` (registered in `registry.ts`, `ownCompanyOnly`), `tasks.homeOf` in the data layer, `portalHome` serialiser, pure counting in `src/lib/portal-home.ts`.
  - "Shared" and "completed" times come from the activity log (latest `visibility -> SHARED` entry, latest `status` entry), falling back to the task's creation time when the log has none. Completed this month = category Completed and last status change on or after midnight on the 1st in Asia/Kolkata.
  - Page: `src/app/(portal)/portal/page.tsx` replaces the S30 "Welcome, X" placeholder (heading is now "Home"; welcome banner kept); loading skeleton in `portal-states.tsx`; CSS under `.h*` classes in `globals.css`.
  - Cards link to `/portal/projects` (in progress, completed) and `/portal/approvals`. Counts cap at 99+. Nothing shared hides counts and lists.
  - Tests: `tests/unit/portal-home.test.ts`, `tests/integration/portal-home.test.ts`, a Home block in `tests/integration/portal-scope.test.ts`, `e2e/portal-home.spec.ts` (screenshots `S38-*`). Existing e2e expecting the old "Welcome, X" heading now expect "Home".

## Approval (2026-12-10)
Mockup approved by delegation, not reviewed by the user, with the choices in docs/DELEGATED-DECISIONS.md.

## Visual check (2026-12-10)
Passed, no blockers. Minor: cards link to plain /portal/projects (delegated decision; the mockup sheet showed filtered URLs); no screenshot of the overdue approval row (state 6 variant); the Approvals count badge and "Your team" link in the shell are not in the mockup nav (added by S36/S32).
