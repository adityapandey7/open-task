---
id: S21
epic: E02
title: Tenant-safe file storage
status: ready
ui: false
size: M
depends_on: [S06]
mockup: ""
---

## User story
As an agency, I want files stored with access checks, so that only permitted people can get them.

## Acceptance criteria
- **Given** an upload **When** stored **Then** it is linked to one workspace and task.
- **Given** a file URL **When** requested by someone without task access **Then** it is denied.
- **Given** a file over the size limit or of a blocked type **When** uploaded **Then** it is rejected.

## Notes
The team handles storage itself; use an adapter. Size and type limits, storage location and malware scanning are open questions. Production storage is set up in S94.

## Test plan
- Unit: access checks, limits, cross-workspace denial.
- E2E (Playwright): not applicable.
