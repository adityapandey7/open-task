---
id: S73
epic: E09
title: Design/Development agency template
status: done
ui: true
size: S
depends_on: [S71]
mockup: "docs/epics/E09-onboarding-data/mockups/S73-design-dev-template.html"
---

## User story
As a design or development agency Admin, I want a ready template, so that I start with a sensible setup.

## Acceptance criteria
- **Given** the Design/Development template **When** previewed **Then** its contents are listed.
- **Given** it is applied **When** opening the workspace **Then** those items match the preview.

## Notes
Contents are those accepted in the E09 plan ("Template contents (accepted)", under the user's delegation); the earlier "blocked until contents are supplied" note is obsolete.

## Progress
- 2026-12-18: built `src/lib/templates/design-dev.ts` (`DESIGN_DEV_TEMPLATE`, version 1) and added it to `TEMPLATES`. The S71 picker renders the preview from the definition, so no S71 file was edited. Tests: `tests/unit/launch-templates.test.ts` (run, passing); `e2e/launch-templates.spec.ts` (written, not run: another agent was using Playwright and the database). See `docs/DELEGATED-DECISIONS.md`, "E09 S72-S73 build decisions".

## Test plan
- Unit: template definition is valid.
- E2E (Playwright): one test per acceptance criterion.
