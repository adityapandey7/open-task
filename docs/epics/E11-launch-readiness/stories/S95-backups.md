---
id: S95
epic: E11
title: '[ACCOUNTS] Daily backups with 30-day retention'
status: ready
ui: false
size: S
depends_on: [S94]
mockup: ""
---

## User story
As an agency, I want daily backups, so that data can be recovered.

## Acceptance criteria
- **Given** production **When** a day passes **Then** a backup exists and those older than 30 days are removed.
- **Given** a backup **When** restored to a test environment **Then** data and files are readable.

## Notes
NEEDS ACCOUNTS: hosting and backup storage.

## Test plan
- Unit: not applicable.
- E2E (Playwright): not applicable. Verify with a documented restore drill.
