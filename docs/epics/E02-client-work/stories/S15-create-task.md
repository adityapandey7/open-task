---
id: S15
epic: E02
title: Create and assign a task
status: done
ui: true
size: M
depends_on: [S13, S14]
mockup: "docs/epics/E02-client-work/mockups/S15-create-task.html"
---

## User story
As a team member, I want to create and assign tasks, so that work is captured with a clear owner.

## Acceptance criteria
- **Given** an Admin or Manager **When** creating a task **Then** client, project, owner, status and priority come from dropdowns limited to what they may access.
- **Given** a new task **When** saved **Then** it has exactly one owner, an "assigned by", a short ID (T-245), visibility Internal and status Not started.
- **Given** a Member **When** creating **Then** they can only be the owner.
- **Given** a Client or Guest **When** creating **Then** it is denied.

## Notes
TM-1, TM-2. Seed the default statuses with categories (used by counts): Not started, In progress, Under review, Waiting for client, Changes requested, Parked, Completed. Client and project are optional (assumption). Which clients and projects a Member can pick is an open question.

## Test plan
- Unit: defaults, ID sequence, permission checks.
- E2E (Playwright): one test per acceptance criterion.

## Approval (2026-12-09)
Mockup approved by delegation, not reviewed by the user. Choices: docs/DELEGATED-DECISIONS.md.
