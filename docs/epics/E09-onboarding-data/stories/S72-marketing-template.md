---
id: S72
epic: E09
title: Marketing agency template
status: mockup-approved
ui: true
size: S
depends_on: [S71]
mockup: "docs/epics/E09-onboarding-data/mockups/S72-marketing-template.html"
---

## User story
As a marketing agency Admin, I want a ready template, so that I start with a sensible setup.

## Acceptance criteria
- **Given** the Marketing template **When** previewed **Then** its projects, statuses, fields and checklists are listed.
- **Given** it is applied **When** opening the workspace **Then** those items match the preview.

## Notes
BLOCKED until the template contents (projects, statuses, fields, SOP checklists) are supplied or approved by the user. Do not invent them.

## Test plan
- Unit: template definition is valid.
- E2E (Playwright): one test per acceptance criterion.
