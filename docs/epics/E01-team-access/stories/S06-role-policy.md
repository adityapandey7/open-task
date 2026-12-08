---
id: S06
epic: E01
title: Role permission policy
status: ready
ui: false
size: M
depends_on: [S05]
mockup: ""
---

## User story
As an Admin, I want each role limited to its permitted actions, so that people only see and change what they should.

## Acceptance criteria
- **Given** each of the five roles **When** the permission matrix tests run **Then** each action is allowed or denied exactly as in the role table.
- **Given** an action with no rule **When** checked **Then** it is denied.

## Notes
Roles: Owner/Admin, Manager, Member, Client, Guest. The role table is in `docs/epics/E01-team-access/epic.md`. Custom roles are later work.

## Test plan
- Unit: table-driven matrix test of role by action.
- E2E (Playwright): not applicable.
