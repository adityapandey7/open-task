---
id: S47
epic: E06
title: Dashboard summary bar and My Work toggle
status: done
ui: true
size: M
depends_on: [S26, S37, S121]
mockup: docs/epics/E06-workspace-dashboard/mockups/S47-summary-bar.html
---

## User story
As a Manager, I want summary counts and a toggle to My Work, so that I can see workspace health quickly.

## Acceptance criteria
- **Given** an Admin or Manager **When** opening the dashboard **Then** open, due today, overdue, waiting for client approval and completed this week counts show for permitted tasks.
- **Given** a count is clicked **When** the list updates **Then** it matches the number.
- **Given** a Manager **When** toggling **Then** they move between My Work and the dashboard.
- **Given** a Member, Guest or Client **When** opening the dashboard URL **Then** it is denied.

## Notes
Includes the main task view (list from S17).

## Test plan
- Unit: count queries per role.
- E2E (Playwright): one test per acceptance criterion.

## Progress
- Built: action `dashboard.view` (Admin all, Manager assignedClients, others denied) and area `dashboard` (`/dashboard`, right after Home) in `src/server/policy`; `getDashboardSummary(actor, now)` (five parallel counts) and `getDashboardList` in `src/server/work/dashboard.ts`, both through `taskQueryFilter` on `presetQuery`, so a count is the list total by construction; `taskPage` extracted from `listTasks` in `src/server/work/tasks.ts` (`/tasks` behaviour unchanged); pure helpers in `src/lib/dashboard.ts` (`presetOf`, labels, `formatCount`, card notes); `/dashboard` page (`src/app/(app)/dashboard/`: summary link cards, chip with Clear filter, S17-style list with the shared `TaskRow`, loading, error, empty and zero states); `ViewToggle` in both headers, only when `canOpen(role, 'dashboard')`; dashboard CSS from the mockup appended to `globals.css`.
- Tests: unit (`dashboard`, `areas`, `permissions` matrix), integration (`dashboard.test.ts`: counts per role, count equals list total for every preset, Kolkata midnight, isolation from a second workspace; `portal-scope.test.ts` probes for `getDashboardSummary` and `getDashboardList`, `taskPage` listed as not actor-facing), e2e `e2e/dashboard.spec.ts` (one test per acceptance criterion plus the mockup's states).
- Deviations from the mockup: a Client user opening `/dashboard` is redirected to the portal home like every other staff URL (existing behaviour, asserted in `client-users.spec.ts`), not shown a denied page inside the portal chrome; the "Counts failed, no zeros" state has no e2e (only the list-failure state can be forced from a test), the code path is a separate `SectionBoundary` per section; no dimming of the cards and rows while a click loads (navigation keeps the old page until the new one is ready); pager Previous/Next and the sort header are links (full navigation), not buttons; the list heading is an h2 and the hidden summary heading an h2.
- Existing expectations updated: Manager navigation in `e2e/invite-team.spec.ts`; `/dashboard` added to the client-redirect list in `e2e/client-users.spec.ts`.
