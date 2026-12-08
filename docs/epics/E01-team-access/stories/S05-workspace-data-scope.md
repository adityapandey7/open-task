---
id: S05
epic: E01
title: Workspace-scoped data access and isolation tests
status: ready
ui: false
size: M
depends_on: [S03]
mockup: ""
---

## User story
As an agency, I want my data scoped to my workspace, so that no other business can reach it.

## Acceptance criteria
- **Given** workspaces A and B **When** a request in A lists or fetches records **Then** nothing from B is returned.
- **Given** a B record ID **When** a user of A reads, updates or deletes it **Then** the result is "not found" and nothing changes.
- **Given** a query without workspace context **When** executed **Then** it fails.

## Notes
Includes the workspace and user models. Application-layer enforcement is an assumption. One workspace = one agency or business.

## Test plan
- Unit: integration tests with two seeded workspaces; reusable isolation helper for later stories.
- E2E (Playwright): not applicable.
