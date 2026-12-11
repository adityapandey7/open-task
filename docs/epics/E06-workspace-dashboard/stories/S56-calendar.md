---
id: S56
epic: E06
title: Calendar view
status: done
ui: true
size: M
depends_on: [S49]
mockup: docs/epics/E06-workspace-dashboard/mockups/S56-calendar.html
---

## User story
As a team member, I want a calendar, so that I can see deadlines over a month.

## Acceptance criteria
- **Given** tasks with due dates **When** Calendar is chosen **Then** they appear on those dates by month.
- **Given** filters **When** applied **Then** the calendar respects them.

## Notes
TM-6.

## Test plan
- Unit: month grid and time zone placement.
- E2E (Playwright): one test per acceptance criterion.

## Progress
- 2026-12-12 built: Calendar tab switched on in the view switcher; `view=calendar` on /tasks and /dashboard with `month=YYYY-MM` (part of the task query, years 2000-2100, omitted for the current month, malformed values dropped with the existing notice "The month was removed."; saved views store no month). Month grid Monday first, today (Asia/Kolkata) highlighted, whole visible grid read so spill-over days show their tasks; tasks by due date only; same filters and permitted scope (`src/server/work/calendar.ts`: one groupBy by due date, the due dates that place the chips, the chips by number, counts, and the phone's selected day); up to 3 chips a day coloured by status (overdue red), "+N more" opens a day popover (whole day, up to 200, read on demand by `loadCalendarDay`) with "Open these N in the list" (List view, same filters, that day); month summary line, legend and a no-due-date line; previous / next / Today; heading switches at once with a placeholder grid while the month loads; error panel with Try again and Switch to List; empty month message with Clear all; keyboard grid (one tab stop, arrows, Home/End, Page Up/Down, Enter/Space, Esc returns focus); phones get a compact month with dots and the chosen day's cards (5, then Show N more). No drag between days.
- Data layer: `TaskFilter.inNumbers`, `tasks.dueCounts`, `tasks.dueNumbers`.
- Tests: unit `tests/unit/calendar.test.ts` (grid, month edges, leap years, IST rollover, address, words); integration `tests/integration/calendar.test.ts` (placement, spill-over, filters, due filters, day lists, Manager/Member/Guest/Client scope, foreign-workspace and unassigned-client isolation in days and counts), portal-scope probes (`calendarMonth`, `calendarDay`, `getDashboardCalendar`), Calendar timing in `dashboard-perf.test.ts` (bound `calendar: 100` ms, medians 18-32 ms); e2e `e2e/calendar.spec.ts` (6 tests, both projects; keyboard test desktop only) and a Calendar load check in the perf project; `e2e/kanban.spec.ts` updated (Calendar is now a link).
- Results: `npm run verify` exit 0 (Vitest 2024/2024, Playwright 962 passed 4 skipped, timing 7/7, perf 5/5 with Calendar load median 442 ms of 2000). `--repeat-each=3` of calendar and kanban specs: 75 passed, 6 desktop timeouts in a run that spanned a 1.3 h machine pause (dropped DB connections); those two tests rerun alone with `--repeat-each=3`: 12/12.
- Deviations: see "E06 S56 build decisions" in docs/DELEGATED-DECISIONS.md. Mockup states with no e2e: month error (7) and time-zone reference (11, covered by unit and integration tests).
