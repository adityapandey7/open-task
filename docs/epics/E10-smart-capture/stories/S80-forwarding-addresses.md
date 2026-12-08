---
id: S80
epic: E10
title: Forwarding addresses and allowed senders
status: ready
ui: true
size: M
depends_on: [S13]
mockup: ""
---

## User story
As an Admin, I want forwarding addresses and an allowed-sender list, so that only chosen mail becomes work.

## Acceptance criteria
- **Given** a workspace or project **When** viewing settings **Then** its unique forwarding address is shown.
- **Given** an Admin **When** adding or removing allowed senders or domains and mapping them to a client **Then** it saves.
- **Given** a non-Admin **When** changing these **Then** it is denied.

## Notes
SC-1.

## Test plan
- Unit: address uniqueness and permissions.
- E2E (Playwright): one test per acceptance criterion.
