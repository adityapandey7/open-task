---
id: S48
epic: E06
title: Attention panel
status: done
ui: true
size: S
depends_on: [S47]
mockup: docs/epics/E06-workspace-dashboard/mockups/S48-attention-panel.html
---

## User story
As a Manager, I want problem tasks highlighted, so that I can act before they slip.

## Acceptance criteria
- **Given** tasks that are overdue, in review more than 3 days, pending client approval or not updated for 7 days **When** viewing **Then** each appears in its group.
- **Given** a completed task **When** viewing **Then** it appears in none.

## Notes
Only permitted tasks.

## Test plan
- Unit: threshold boundaries.
- E2E (Playwright): one test per acceptance criterion.

## Progress
- Built: attention panel on `/dashboard` between the summary bar and the list. `getAttention(actor, now)` in `src/server/work/dashboard.ts` (four groups read in parallel, each count plus worst five via new `tasks.worst(filter, order, take)` in the data layer; one failing group does not stop the others). Each group's "View all N tasks" opens `attentionQuery(rule)` through the same `taskQueryFilter`, so the list total is the count. New URL preset `attention=in-review-3d|stale-7d` in `src/lib/task-query.ts` (`TaskQuery.attention`); pending approval is `approval=pending&open=1`, overdue `due=overdue&open=1`. `attentionConditions` is now `resolveTaskQuery(attentionQuery(rule))`, so pending approval also excludes Completed and Parked. Pure text, reason lines and states in `src/lib/attention-view.ts`; UI in `src/app/(app)/dashboard/attention-panel.tsx`, `attention-boundary.tsx` (per-group boundary rethrown from a `Slot`, plus a panel boundary), `AttentionLoading`; list chip and title name the group; CSS from the mockup.
- Tests: unit `tests/unit/attention.test.ts` (+ updated `task-query.test.ts`); integration `tests/integration/attention.test.ts` (counts, order, exclusions, exactly 72 h and 7 days, comment does not count, Manager scope, count equals list total per group and role, all clear vs empty, group failure isolation); `getAttention` probe in `portal-scope.test.ts`; e2e `e2e/attention.spec.ts` (one test per acceptance criterion plus states), run with `--repeat-each=3` at both projects.
- Deviations: the empty-workspace panel offers a "New task" link as the S48 mockup draws it, which differs from S47's "no New task on the dashboard" (S47 e2e now scopes those checks to the list). Not built or not tested: the whole-panel error state (code path exists, cannot be forced from a test), the loading state has no e2e; reason lines for stale rows read "Last updated <day>, N days ago" (the mockup did not draw them).
- Existing expectations updated: `e2e/dashboard.spec.ts` empty-workspace and empty-manager checks scoped to the list section.
