---
id: E06
slug: workspace-dashboard
title: Workspace dashboard
status: done   # ready | in-progress | done
---

## Outcome
Managers spot problems and slice all work.

## Scope
- Summary bar: open, due today, overdue, waiting for client approval, completed this week
- Attention panel: overdue, in review more than 3 days, pending client approvals, not updated in 7 days
- WD-1 filters (combinable): client, project/service, assignee, assigned by, status, priority, due date range, approval state, tag (custom field and recurring filters arrive in E08)
- WD-2 saved views shareable with team; MW-4 personal filters and saved views
- WD-3 bulk edit status, assignee, dates; WD-4 group by client, assignee, status, project
- TM-6 Kanban and Calendar views
- Performance: 5,000-task dashboard loads in under 2s, filters under 500ms

## Out of scope
- Workload panel, client health, weekly summary, Gantt (V2)
- Export (WD-7 is in E09)

## Stories
- S121 — Dashboard query core (no UI, M; added by the plan, built first)
- S47 — Dashboard summary bar and My Work toggle (UI, M)
- S48 — Attention panel (UI, S)
- S49 — Core combinable filters (UI, M)
- S50 — Due range, approval state and tag filters (UI, S)
- S51 — Group tasks (UI, S)
- S52 — Personal saved views (UI, M)
- S53 — Share saved views with the team (UI, S)
- S54 — Bulk edit status, assignee, dates (UI, M)
- S55 — Kanban view (UI, M)
- S56 — Calendar view (UI, M)
- S57 — Performance budget at 5,000 tasks (no UI, M)

## Assumptions (defaults chosen during drafting, not user decisions; not yet shown to the user unless noted)
- Workspace time zone is Asia/Kolkata (shown to the user); weeks start Monday.
- Approval state values are none, pending, approved, changes requested.

- Performance budget (S57; default under the standing delegation, not confirmed by the user): per workspace (5,000 tasks in one workspace, another workspace's rows present), measured on the production build on the local port against Docker Postgres, desktop Chromium 1280x800, no throttling, one warm-up request first. Dashboard load is the median of 3 (navigation start until the summary and first rows are visible, under 2s); a filter change is the median of 5 (input until rows are updated, under 500ms). Budgets live in `src/lib/perf-budget.ts`; `npm run test:perf` runs them and `npm run verify` has it as its own step after e2e. Real network and device numbers wait for deployment (S94).

## Open questions
- Does the 5,000-task budget apply per workspace, and on what network and device? (Answered by default in the assumption above; real-network numbers wait for S94.)
- WD-5 and WD-6 are absent from the requirements. Are they V2 or left out by mistake?
