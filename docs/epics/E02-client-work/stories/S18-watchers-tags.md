---
id: S18
epic: E02
title: Watchers and tags
status: done
ui: true
size: S
depends_on: [S16]
mockup: "docs/epics/E02-client-work/mockups/S18-watchers-tags.html"
---

## User story
As a team member, I want watchers and tags on tasks, so that others can follow and work can be categorised.

## Acceptance criteria
- **Given** a permitted editor **When** adding watchers or tags **Then** they show on the task.
- **Given** a watcher **When** viewing **Then** they can read the task but gain no edit rights.
- **Given** a Client or another workspace's user **When** picking watchers **Then** they cannot be added to an Internal task.

## Notes
Watching granting read access is an assumption.

## Test plan
- Unit: watcher access rules.
- E2E (Playwright): one test per acceptance criterion.

## Approval (2026-12-09)
Mockup approved by delegation, not reviewed by the user. Choices: docs/DELEGATED-DECISIONS.md.
