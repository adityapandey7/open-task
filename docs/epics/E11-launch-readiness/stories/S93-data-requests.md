---
id: S93
epic: E11
title: Personal data requests and erasure
status: ready
ui: true
size: M
depends_on: [S82, S91, S92]
mockup: ""
---

## User story
As an Admin, I want to fulfil access and erasure requests, so that we respect people's data rights.

## Acceptance criteria
- **Given** a person's request **When** an Admin runs access **Then** that person's data is exported.
- **Given** erasure **When** confirmed **Then** personal details are removed or anonymised while task history stays consistent.
- **Given** a non-Admin **When** attempting either **Then** it is denied.

## Notes
Retention periods and erasure rules (including stored email text and backups) are open questions.

## Test plan
- Unit: anonymisation across records.
- E2E (Playwright): one test per acceptance criterion.
