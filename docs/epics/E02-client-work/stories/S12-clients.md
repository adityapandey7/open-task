---
id: S12
epic: E02
title: Client companies and team assignment
status: done
ui: true
size: M
depends_on: [S11]
mockup: "docs/epics/E02-client-work/mockups/S12-clients.html"
---

## User story
As an Admin, I want to add client companies and assign Managers, so that work is organised by client.

## Acceptance criteria
- **Given** an Admin **When** they create a client and assign a Manager **Then** both are saved.
- **Given** a Manager **When** viewing clients **Then** only assigned clients are listed.
- **Given** a Member or Guest **When** they try to create or edit a client **Then** it is denied.

## Notes
Admin creating clients is an assumption.

## Test plan
- Unit: scoping by assignment and role.
- E2E (Playwright): one test per acceptance criterion.

## Approval (2026-12-09)
Mockup approved by delegation, not reviewed by the user. Choices: docs/DELEGATED-DECISIONS.md.
