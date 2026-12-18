---
id: S63
epic: E08
title: Checklists
status: done
ui: true
size: S
depends_on: [S16]
mockup: docs/epics/E08-richer-planning/mockups/S63-checklists.html
---

## User story
As a team member, I want checklists on tasks, so that I can track steps.

## Acceptance criteria
- **Given** a permitted user **When** adding, ticking or removing checklist items **Then** progress updates.
- **Given** a Client **When** viewing a shared task **Then** the checklist is hidden.

## Notes
TM-5.

## Progress
- Built: migration `20261218100000_checklists` (`ChecklistItem`), `checklist.edit` (same scope as `task.editDates`), `src/lib/checklist.ts`, `src/server/work/checklist.ts`, panel `src/app/(app)/tasks/[id]/checklist-panel.tsx` (own Suspense, skeleton and load-failed with Retry), 2/5 chip in `TaskRow` (/tasks and dashboard list), history wording, tenant-guard/isolation/database/portal-scope lists and a Client probe.
- Tests: unit `tests/unit/checklist.test.ts`; integration `tests/integration/checklist.test.ts`, portal-scope probes; e2e `e2e/checklist.spec.ts` (18 tests, both projects).
- Not built: chip in My Work (its own table); see DELEGATED-DECISIONS "E08 S63 build decisions".

## Test plan
- Unit: progress calculation and client serialisation.
- E2E (Playwright): one test per acceptance criterion.
