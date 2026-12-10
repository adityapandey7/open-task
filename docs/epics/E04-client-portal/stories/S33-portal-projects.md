---
id: S33
epic: E04
title: Portal Projects and shared task view
status: done
ui: true
size: M
depends_on: [S31]
mockup: "docs/epics/E04-client-portal/mockups/S33-portal-projects-tasks.html"
---

## User story
As a client, I want to see shared work by project, so that I know where things stand.

## Acceptance criteria
- **Given** Shared tasks **When** a client opens Projects **Then** they are listed by project with status and due date.
- **Given** a shared task **When** a client opens it **Then** only Shared fields, deliverables and comments show, with no editing of status or dates.
- **Given** a client comment **When** posted **Then** it is Shared and visible to the team.

## Notes
List only, no timeline (assumption).

## Test plan
- Unit: client serialisation of tasks.
- E2E (Playwright): one test per acceptance criterion.

## Approval (2026-12-09)
Mockup approved by delegation, not reviewed by the user (checked by the assistant at crop level for some states only), with the choices in docs/DELEGATED-DECISIONS.md.

## Carried over from S34
Render the client version history (S34 mockup states 38-47) from `getPortalDeliverable().versions`; add every new portal function to PORTAL_REGISTRY.

## Outcome (2026-12-10)
Built with the S34 client version states; verify green. Times show UTC with a suffix. First-load comments failure not reproducible in e2e (the shared component is tested via Show earlier comments).
