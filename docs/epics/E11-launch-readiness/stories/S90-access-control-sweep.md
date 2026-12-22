---
id: S90
epic: E11
title: Access control and isolation sweep
status: done
ui: false
size: M
depends_on: [S31, S53, S69, S79, S89]
mockup: ""
---

## User story
As an agency, I want every entry point checked, so that nobody sees data they should not.

## Acceptance criteria
- **Given** every route and server action **When** the role matrix suite runs **Then** each rejects unauthenticated, wrong-role and wrong-workspace calls.
- **Given** clients X and Y **When** exports, files, links, saved views and messages are tested **Then** X never receives Y or Internal data.
- **Given** a new unlisted endpoint **When** the suite runs **Then** it fails.

## Notes
Public endpoints (sign-in, approval link, inbound webhooks) need explicit entries with their own checks.

## Test plan
- Unit: registry-driven integration suite.
- E2E (Playwright): not applicable.

## Progress
- Registry: `tests/support/access-registry.ts` (steps to register a new endpoint are at its top); scanners in `tests/support/access-scan.ts`.
- Unit: `tests/unit/access-registry.test.ts` fails on an unlisted or dangling route, action, page or job handler.
- Integration: `tests/integration/access-control.test.ts` calls every action, route and page as unauthenticated, wrong role, other workspace and client Y, plus explicit public-endpoint checks, controls and E10 data gap probes.
- Defect fixed: any user with `import.manage` (an unrelated Manager) could open, map, preview, run and download the report of another person's import batch by id. `findBatch` in `src/server/work/import-mapping.ts` and `import-run.ts` now returns not-found unless the actor uploaded the batch or is an Admin. `tests/integration/import-mapping.test.ts` updated.
