---
id: S69
epic: E08
title: Fill and filter custom fields
status: done
ui: true
size: M
depends_on: [S49, S68, S16]
mockup: docs/epics/E08-richer-planning/mockups/S69-use-custom-fields.html
---

## User story
As a team member, I want to fill and filter custom fields, so that I can use that information.

## Acceptance criteria
- **Given** a defined field **When** an editor fills it **Then** the value validates by type and is logged.
- **Given** a field value filter **When** combined with others **Then** results match.
- **Given** a Client **When** viewing a shared task **Then** custom fields are hidden.

## Notes
WD-1.

## Test plan
- Unit: type validation and filtering.
- E2E (Playwright): one test per acceptance criterion.

## Progress
2026-12-18 (build finished, awaiting caller verification): everything in the list below plus the task page panel (`custom-fields-panel.tsx`, actions, page wiring), the FilterBar Custom fields group, sheet section, chips, empty state, saved-view Simple-mode hint and server guard, tests (unit, integration, `e2e/custom-field-values.spec.ts`) and screenshots `e2e/__screenshots__/S69-*`. Not built: create/edit task form fields, filter menu loading/error (s23a/b), the s21 archived-view banner. See DELEGATED-DECISIONS "E08 S69 build decisions". Earlier note: DONE so far: migration `20261219400000_custom_field_values` applied (`CustomFieldValue`, typed columns, CHECK one column), schema/models/guard lists, data layer (`customValues`, `customFields` filter conditions, `savedViews.customFilterQueries`), `src/lib/custom-values.ts`, `cf` in TaskQuery/filters/ignoredNotice, server `src/server/work/custom-values.ts`, counts in `custom-fields.ts` and `workspace-mode.ts`, history wording. LEFT: task page panel UI + actions, FilterBar group and chips, saved view Simple-mode hint, tests, screenshots, DELEGATED-DECISIONS. Docker Desktop would not start in this session (daemon never answered); a temporary native Postgres 18 runs on 127.0.0.1:5434 from the session scratchpad instead.
(Earlier handover follows.) NOT STARTED at that time (status stays mockup-approved). S68 is done and gives the base: `CustomField` and `CustomFieldOption` (migration `20261219300000_custom_fields`), `src/lib/custom-fields.ts`, `src/server/work/custom-fields.ts`, `readAdvancedMode(actor)` in `src/server/work/workspace-mode.ts`.
To build here: value storage (typed columns per plan.md); the Custom fields card on the task page and in the create/edit forms; the filter-menu group (`cf.*`) with 'None defined yet' when no field exists; field columns on lists; the 'filter removed' notice when Advanced mode is switched off (`ignoredNotice` in `src/lib/task-filters.ts`); saved views with a custom field filter.
Fill in the counts that S68 left at 0: `view` and `used` in `src/server/work/custom-fields.ts` (values per field, option used, saved views), the switch-back dialog counts from S67 (`getWorkspaceMode().kept`), the archive dialog's 'N saved views' line, option Retire and Restore when an option is in use, and 'N tasks hold a value' on the edit page.
Use `readAdvancedMode(actor)` before drawing anything; Clients never see custom fields (portal whitelists and probes).
