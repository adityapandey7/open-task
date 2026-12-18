---
id: S70
epic: E09
title: Template engine
status: done
ui: false
size: M
depends_on: [S13, S23, S63, S68]
mockup: ""
---

## User story
As an Admin, I want templates applied in one step, so that my workspace is set up quickly.

## Acceptance criteria
- **Given** a template definition **When** applied to a workspace **Then** its projects, statuses, fields and SOP checklists are created.
- **Given** a failure part way **When** applying **Then** nothing is left half created.
- **Given** existing data with the same names **When** applying **Then** nothing is overwritten or duplicated.
- **Given** a workspace in Simple mode **When** a template with custom fields is applied **Then** Advanced mode is turned on and the result reports that it was turned on.

## Notes
TM-8. User decision: applying a template that has custom fields turns Advanced mode on and tells the Admin (message shown in S71).

## Progress
- 2026-12-18: built `src/lib/templates/index.ts` (format, registry, checks), `src/server/work/templates.ts` (`applyTemplate`), the `template.apply` action (Admin only), tests (unit, integration, portal-scope probe). No migration. See `docs/DELEGATED-DECISIONS.md`, "E09 S70 build decisions".

## Test plan
- Unit: apply, rollback, conflicts, mode switch.
- E2E (Playwright): not applicable.
