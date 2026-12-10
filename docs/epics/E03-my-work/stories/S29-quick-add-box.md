---
id: S29
epic: E03
title: Quick-add box with preview
status: done
ui: true
size: S
depends_on: [S25, S28]
mockup: "docs/epics/E03-my-work/mockups/S29-quick-add-box.html"
---

## User story
As a team member, I want to check parsed fields before saving, so that mistakes are caught.

## Acceptance criteria
- **Given** typed text **When** parsed **Then** a preview shows editable fields before saving.
- **Given** a flagged field that is required **When** saving **Then** the user must resolve it.
- **Given** a Client or Guest **When** on any page **Then** quick add is not available.

## Notes
MW-2. Task creation rules from S15 apply.

## Test plan
- Unit: required-field handling.
- E2E (Playwright): one test per acceptance criterion.

## Approval (2026-12-09)
Mockup approved by delegation, not reviewed by the user, with the amendments in docs/DELEGATED-DECISIONS.md.
