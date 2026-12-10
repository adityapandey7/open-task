---
id: S19
epic: E02
title: Comments with visibility and mentions
status: done
ui: true
size: M
depends_on: [S16]
mockup: "docs/epics/E02-client-work/mockups/S19-comments.html"
---

## User story
As a team member, I want internal and shared comments with mentions, so that discussion stays with the task without leaking to clients.

## Acceptance criteria
- **Given** an internal user **When** posting a comment **Then** it is Internal unless they choose Shared.
- **Given** an @mention **When** posting **Then** only people who can see the task are offered.
- **Given** a Client or Guest **When** comments are requested through UI or API **Then** Internal comments are never returned.
- **Given** an Internal task **When** commenting **Then** Shared cannot expose the task to clients.

## Notes
Guest not seeing Internal comments is an assumption.

## Test plan
- Unit: visibility filtering at the data layer and mention candidates.
- E2E (Playwright): one test per UI-observable criterion.

## Approval (2026-12-09)
Mockup approved by delegation, not reviewed by the user. Choices: docs/DELEGATED-DECISIONS.md.
