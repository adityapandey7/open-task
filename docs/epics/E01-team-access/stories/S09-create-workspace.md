---
id: S09
epic: E01
title: Create a workspace
status: ready
ui: true
size: S
depends_on: [S08]
mockup: ""
---

## User story
As a business owner, I want to create a workspace, so that my agency can start using the product.

## Acceptance criteria
- **Given** a new person **When** they submit business name and their details **Then** a workspace is created with them as Admin.
- **Given** missing required fields **When** submitted **Then** errors are shown and nothing is created.

## Notes
Self-serve creation is an assumption.

## Test plan
- Unit: validation and Admin assignment.
- E2E (Playwright): one test per acceptance criterion.
