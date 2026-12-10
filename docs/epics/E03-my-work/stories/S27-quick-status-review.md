---
id: S27
epic: E03
title: One-tap status, send for review, manager decision
status: done
ui: true
size: M
depends_on: [S22, S26]
mockup: "docs/epics/E03-my-work/mockups/S27-quick-status-review.html"
---

## User story
As a team member, I want to update status and request review in one tap, so that updates take no effort.

## Acceptance criteria
- **Given** my own task **When** I tap a new status **Then** it changes without opening the task and is logged.
- **Given** my task with a deliverable **When** I tap "Send for review" **Then** it moves to Under review.
- **Given** a Manager reviewing it **When** they approve or request changes with a note **Then** the status updates and the owner sees the note.
- **Given** a Member or Guest **When** attempting a review decision **Then** it is denied.

## Notes
MW-3. Internal approval moves to Completed by default (assumption; the user's Completed decision was about client approval).

## Test plan
- Unit: transitions and permissions.
- E2E (Playwright): one test per acceptance criterion.

## Approval (2026-12-09)
Mockup approved by delegation, not reviewed by the user (the assistant only checked its overall structure, not every state), with the decisions in docs/DELEGATED-DECISIONS.md.
