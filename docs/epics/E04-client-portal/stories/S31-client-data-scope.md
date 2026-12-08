---
id: S31
epic: E04
title: Client data scope and cross-client tests
status: ready
ui: false
size: M
depends_on: [S19, S20, S22, S30]
mockup: ""
---

## User story
As a client, I want my data visible only to my company and the agency, so that it is never exposed to others.

## Acceptance criteria
- **Given** clients X and Y **When** an X user requests any Y task, comment, file or history by ID **Then** it is not found.
- **Given** X's Internal tasks and comments **When** an X user lists or fetches them **Then** they are never returned.
- **Given** a new client-facing endpoint without a test entry **When** the suite runs **Then** it fails.

## Notes
Clients also never see costs or workload.

## Test plan
- Unit: cross-client integration suite with an endpoint registry.
- E2E (Playwright): not applicable.
