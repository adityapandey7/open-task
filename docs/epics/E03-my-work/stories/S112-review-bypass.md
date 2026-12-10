---
id: S112
epic: E03
title: Keep the review decision from being bypassed with the status menu
status: done
ui: true
size: S
depends_on: [S27]
mockup: "docs/epics/E03-my-work/mockups/S27-quick-status-review.html"
---

## User story
As a workspace Admin, I want a task under review to be completed only by a reviewer, so that review cannot be skipped.

## Acceptance criteria
- **Given** a task under review **When** its owner (Member, Guest, or a Manager who owns it) picks a Completed-category status in the status menu **Then** it is refused and the menu item is disabled with "Waiting for a reviewer."
- **Given** a task under review **When** its owner picks any other status **Then** it changes as before (for example back to In progress).
- **Given** a task under review **When** an Admin, or a Manager of its client who does not own it, uses the menu to pick a Completed-category status **Then** it changes, as an Approve would.
- **Given** a forged request to the server **When** the same owner submits it **Then** it is refused.

## Notes
Decided under delegation (2026-12-09), not reviewed by the user: while the current status has the review role, moving to the Completed category requires someone who could decide the review. Amends the approved S27 mockup with one more disabled-item reason; no new states.

## Test plan
- Unit/integration: setStatus per role and per current status.
- E2E (Playwright): one test per acceptance criterion.
