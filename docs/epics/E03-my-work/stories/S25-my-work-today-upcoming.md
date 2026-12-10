---
id: S25
epic: E03
title: 'My Work: Today and Upcoming'
status: done
ui: true
size: M
depends_on: [S17]
mockup: "docs/epics/E03-my-work/mockups/S25-my-work-today-upcoming.html"
---

## User story
As a team member, I want to land on my due work, so that I know what to do now and next.

## Acceptance criteria
- **Given** an internal user signs in **When** landing **Then** My Work is shown.
- **Given** owned tasks **When** viewing Today **Then** due-today and overdue incomplete tasks show.
- **Given** Upcoming **When** viewing **Then** tasks due in the next 7 days show.
- **Given** tasks owned by others or in another workspace **When** viewing **Then** they do not appear.

## Notes
MW-1. Dates use the workspace time zone (assumed Asia/Kolkata).

## Test plan
- Unit: date bucketing around midnight in the workspace time zone.
- E2E (Playwright): one test per acceptance criterion.

## Approval (2026-12-09)
Mockup approved by delegation, not reviewed by the user. Choices: docs/DELEGATED-DECISIONS.md.
