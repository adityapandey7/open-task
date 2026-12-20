---
id: S71
epic: E09
title: Pick a template during setup
status: done
ui: true
size: M
depends_on: [S09, S70]
mockup: "docs/epics/E09-onboarding-data/mockups/S71-template-picker.html"
---

## User story
As a new Admin, I want to pick a template during setup, so that I can create a first project quickly.

## Acceptance criteria
- **Given** a new workspace **When** setup runs **Then** the Admin can preview and apply a template or skip.
- **Given** a template is chosen **When** applied with a client name **Then** a first project exists without further setup.
- **Given** a non-Admin **When** applying **Then** it is denied.
- **Given** a template with custom fields is applied to a Simple-mode workspace **When** applying finishes **Then** the Admin is told that Advanced mode has been turned on.

## Notes
TM-8. User decision on Advanced mode. Success target: first project in under 10 minutes (not timed by any story).

## Test plan
- Unit: permission and mode notice condition.
- E2E (Playwright): one test per acceptance criterion, using a test template.

## Progress
- Built: picker (`/settings/templates`, `?setup=1` for the sign-up step), preview, client name validation, apply with Created/Kept result, merge, status and field caps, failure and retry, loading and error states, denied page and denied apply, Settings Templates row, My Work hint, S67 mode notice with per-Admin dismissal, in-app TEMPLATE_MODE notification to Admins.
- New model `ModeNotice` (migration `20261219500000_template_mode_notice`), new enum value `TEMPLATE_MODE`.
- Tests: `tests/unit/template-setup.test.ts`, `tests/unit/template-registry.test.ts`, `tests/integration/template-picker.test.ts` (11), `e2e/template-picker.spec.ts` (22 tests, both projects). Screenshots `e2e/__screenshots__/S71-*`.
- With the S72/S73 templates registered the picker lists 4 cards under the e2e flag; the first e2e test expects 4.
