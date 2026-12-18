---
id: S68
epic: E08
title: Define custom fields
status: done
ui: true
size: M
depends_on: [S67]
mockup: docs/epics/E08-richer-planning/mockups/S68-define-custom-fields.html
---

## User story
As an Admin, I want to define custom fields, so that tasks capture what my business needs.

## Acceptance criteria
- **Given** Advanced mode **When** an Admin defines a text, number, date or dropdown field **Then** it is available on tasks.
- **Given** a non-Admin **When** defining fields **Then** it is denied.

## Notes
TM-9.

## Test plan
- Unit: definition validation and permissions.
- E2E (Playwright): one test per acceptance criterion.

## Progress
2026-12-18, build:
- Done: migration `20261219300000_custom_fields` (`CustomField`, `CustomFieldOption`, citext name unique per workspace, archived names reserved, one-time `create_key`); `customfield.manage` (Admin) in the policy; `src/lib/custom-fields.ts` (validation, limits 20 fields and 30 options); data layer `customFields`; `src/server/work/custom-fields.ts` (get, create, update, move, archive, restore; every write re-checks role and Advanced mode under the workspace lock); pages `/settings/custom-fields`, `/new` and `/<id>` with loading, error, Simple-mode and denied states; Settings row (Admin, Advanced only); `getWorkspaceMode().kept.fields` is now real.
- Values and "used on N tasks" counts are S69's: every count is 0 until then, so Retire (instead of Remove) and the saved-view line in the archive dialog never show yet.
- Tests: `tests/unit/custom-fields.test.ts`, `tests/integration/custom-fields.test.ts` (own-workspace assertions, roles, cap, retry key, Simple mode, isolation), permission matrix, tenant-guard, isolation, database and portal-scope probes (every new export), `e2e/custom-fields.spec.ts` (20 tests, one per criterion and mockup state). Screenshots: `e2e/__screenshots__/S68-{desktop,mobile}-*`.
- Not built or different: see "E08 S68 build decisions" in docs/DELEGATED-DECISIONS.md (no HTTP 403, no Admin name in the copy, counts of tasks and saved views wait for S69).
