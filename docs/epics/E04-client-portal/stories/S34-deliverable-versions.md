---
id: S34
epic: E04
title: Deliverable version history
status: done
ui: true
size: S
depends_on: [S22]
mockup: "docs/epics/E04-client-portal/mockups/S34-deliverable-versions.html"
---

## User story
As a team member or client, I want deliverable versions, so that it is clear what was reviewed.

## Acceptance criteria
- **Given** an existing deliverable **When** a new file or link is added **Then** it becomes the next version and earlier ones stay viewable.
- **Given** an approved version **When** viewing history **Then** who decided and when is shown against that version.

## Notes
CP-4. The decision record is written by S37; the second criterion is fully exercised once S37 exists (seed a decision record in tests until then).

## Test plan
- Unit: version numbering and decision linkage.
- E2E (Playwright): one test per acceptance criterion.

## Approval (2026-12-09)
Mockup approved by delegation, not reviewed by the user (checked by the assistant at crop level for some states only), with the choices in docs/DELEGATED-DECISIONS.md.

## Outcome (2026-12-10)
Staff task page and server read layer built; verify green. Client-side mockup states 38-47 (portal version history) are built in S33, which must render `getPortalDeliverable().versions`. Times show UTC with a suffix instead of the workspace zone (deviation).
