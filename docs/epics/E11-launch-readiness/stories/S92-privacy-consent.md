---
id: S92
epic: E11
title: Privacy notice and consent records
status: ready
ui: true
size: S
depends_on: [S30, S40]
mockup: ""
---

## User story
As a user, I want to see the privacy notice and control consent, so that my data is handled with my knowledge.

## Acceptance criteria
- **Given** a new user **When** first signing in **Then** a privacy notice is shown and acceptance is recorded with version and time.
- **Given** consent for WhatsApp is withdrawn **When** saved **Then** messaging stops.

## Notes
India DPDP Act and GDPR. The notice text needs legal input; this story alone does not establish compliance.

## Test plan
- Unit: consent versioning.
- E2E (Playwright): one test per acceptance criterion.
