---
id: S17
epic: E02
title: Task list view
status: done
ui: true
size: M
depends_on: [S16]
mockup: "docs/epics/E02-client-work/mockups/S17-task-list.html"
---

## User story
As a team member, I want a list of tasks, so that I can see work across clients.

## Acceptance criteria
- **Given** tasks across clients **When** an Admin opens the list **Then** all show with client, owner, status, priority and due date.
- **Given** a Manager, Member or Guest **When** opening the list **Then** only permitted tasks show.
- **Given** more tasks than one page **When** paging or sorting by due date **Then** results are correct.
- **Given** no tasks **When** opened **Then** an empty state offers to create one if permitted.

## Notes
TM-6 (List). Design queries with the 5,000-task budget (S57) in mind.

## Test plan
- Unit: scoping, paging, sorting.
- E2E (Playwright): one test per acceptance criterion.

## Approval (2026-12-09)
Mockup approved by delegation, not reviewed by the user. Choices: docs/DELEGATED-DECISIONS.md.
