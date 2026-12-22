---
id: S114
epic: E03
title: Do not show "Add a deliverable first." beside the current review status when a review task has no deliverable
status: done
ui: true
size: S
depends_on: [S27]
mockup: "docs/epics/E03-my-work/mockups/S27-quick-status-review.html"
---

## User story
As a team member, I want the status menu to explain only what I cannot choose, so that the status the task already has does not look wrong.

## Acceptance criteria
- **Given** a task under review with no deliverable **When** the status menu opens **Then** the current status is marked "Current", with no reason beside it and not disabled.
- **Given** a task that is not under review and has no deliverable **When** the menu opens **Then** the review status is still disabled with "Add a deliverable first."

## Notes
- No new mockup: this takes away text that the approved S27 mockup never showed on the current status.
- The same rule covers "Waiting for a reviewer." Choosing the current status still only closes the menu.

## Test plan
- E2E (Playwright): both cases.
