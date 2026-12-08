---
id: S94
epic: E11
title: '[ACCOUNTS] Encrypted production deployment'
status: ready
ui: false
size: M
depends_on: [S04]
mockup: ""
---

## User story
As an agency, I want an encrypted production environment, so that my data is protected in transit and at rest.

## Acceptance criteria
- **Given** production **When** accessed over HTTP **Then** it redirects to HTTPS.
- **Given** database, file storage and backups **When** configuration is checked **Then** encryption at rest is on.
- **Given** secrets **When** the repository is scanned **Then** none are present.

## Notes
NEEDS ACCOUNTS: hosting, database, file storage, domain. Provider and data region are not chosen. Backups are set up in S95, so recheck backup encryption there.

## Test plan
- Unit: secret scan.
- E2E (Playwright): redirect check against the deployed environment.
