---
id: S67
epic: E08
title: Simple and Advanced mode
status: done
ui: true
size: S
depends_on: [S16]
mockup: docs/epics/E08-richer-planning/mockups/S67-simple-advanced-mode.html
---

## User story
As an Admin, I want Simple mode by default, so that the product stays easy until I need more.

## Acceptance criteria
- **Given** a new workspace **When** opened **Then** it is in Simple mode with advanced controls hidden.
- **Given** an Admin **When** switching to Advanced **Then** custom fields become available.
- **Given** a switch back to Simple **When** done **Then** data is kept.
- **Given** a non-Admin **When** switching **Then** it is denied.

## Notes
TM-9. Dependencies and automations are V2. Field definition arrives in S68.

## Test plan
- Unit: mode gating and permissions.
- E2E (Playwright): one test per acceptance criterion.

## Progress
2026-12-18, build:
- Done: migration `20261219200000_workspace_mode` (`Workspace.advancedMode`, default false); `src/lib/workspace-mode.ts` (`advancedModeOn`, wording); `src/server/work/workspace-mode.ts` (`getWorkspaceMode`, `readAdvancedMode` for S68/S69, `setWorkspaceMode`, Admin only, re-checked against the database inside the write); page `/settings/mode` (switch, comparison card, confirm both ways, saving, failed save with Try again, success toast, loading placeholder, load error, "Nothing changed" denied-on-save); Settings row with Simple or Advanced badge; probes in the portal-scope test.
- Not built here (needs S68/S69, which do not exist yet): the Custom fields row in Settings, the card on tasks, the filter-menu group and the `cf.*` filter handling with the "removed" notice (mockup 7a-7d, 9's task-list half). They must call `readAdvancedMode(actor)` (server) before drawing anything. The "Define your first custom field" link goes to `/settings/custom-fields`, which S68 must create (until then it is a not-found page). `getWorkspaceMode().kept` is all zeros until S68/S69 store fields, values and saved views; the switch-back dialog already prints the counts and the saved-view sentence when they are not zero.
- Not built: mockup 13 (template notice), E09 S71.
- Open: see "E08 S67 build decisions" in docs/DELEGATED-DECISIONS.md.
