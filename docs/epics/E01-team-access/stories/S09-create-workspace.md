---
id: S09
epic: E01
title: Create a workspace
status: done
ui: true
size: S
depends_on: [S08]
mockup: "docs/epics/E01-team-access/mockups/S09-create-workspace.html"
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

## User decision (2026-12-08)
Sign-in links go to known users only, so a new person needs a separate sign-up route: it takes business name and their details, verifies the email, then creates the workspace. Its screens, and the link to it from the sign-in page, belong in this story's mockup.

## User decisions (2026-12-09)
- Mockup approved. This confirms: self-serve sign-up; one email address belongs to one workspace; fields are business name, your name and email; the sign-up screens look the same whether or not the address has an account (only the email differs).
- Rate limiting waits for S101, which must land before real email delivery (S96).
- Terms/privacy consent is a later story (S102).
- The sign-out failure wording from S08 is approved.
