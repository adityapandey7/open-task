---
id: S55
epic: E06
title: Kanban view
status: done
ui: true
size: M
depends_on: [S23, S49]
mockup: docs/epics/E06-workspace-dashboard/mockups/S55-kanban.html
---

## User story
As a team member, I want a Kanban board, so that I can see and move work by status.

## Acceptance criteria
- **Given** filtered tasks **When** Kanban is chosen **Then** columns follow workspace status order.
- **Given** a permitted user **When** moving a card (drag or menu) **Then** status saves.
- **Given** an unpermitted move **When** attempted **Then** the card returns with a message.

## Notes
TM-6. The menu option keeps it usable on mobile and by keyboard.

## Test plan
- Unit: move permission checks.
- E2E (Playwright): one test per acceptance criterion.

## Progress
- 2026-12-12 built: view switcher (List, Kanban, Calendar disabled until S56) on /tasks and /dashboard, `view=` in the URL; Kanban board from the same filtered, permitted query (`src/server/work/kanban.ts`), columns in workspace status order with totals from `groupCounts`, 50 cards per column and "Show 50 more" per column with loading and failed states; cards with id, title, client/project, owner, due (overdue red), priority; moves by the card's Actions menu (popover on desktop, bottom sheet on phones) and native drag on desktop, through `setStatus`; refusals return the card with the reason; Members see the menu greyed on watched tasks; phone chip strip, one column at a time. Bulk edit stays List-only.
- Tests: unit `tests/unit/kanban.test.ts`; integration `tests/integration/kanban.test.ts` (order, totals, scope per role, foreign-workspace and unassigned-client isolation, paging, move rules), portal-scope probes, Kanban timing in `dashboard-perf.test.ts`; e2e `e2e/kanban.spec.ts` (8 tests, both projects, `--repeat-each=3` 48/48) and a Kanban load check in the perf project (median 648 ms of 2000).
- Deviations: see "E06 S55 build decisions" in docs/DELEGATED-DECISIONS.md. Mockup states with no e2e: board loading (14) and board error (15).
