---
id: S95
epic: E11
title: '[ACCOUNTS] Daily backups with 30-day retention'
status: in-progress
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

## Progress (2026-12-23)
Everything that needs no account is built. The story stays `in-progress` until a backup from the real server is at the real provider and was restored.

Built:
- `deploy/backup.sh` and `deploy/backup.Dockerfile`: the `backup` service of `deploy/compose.yml`. Daily at 02:30 Indian time, or as soon as it can after that, it copies the database and the files with restic, removes backups older than 30 days and checks the rest.
- `backup drill` restores into a throwaway database and compares every file with its record. `backup restore` fills the real database, only when that is empty.
- `scripts/check-backup.sh`, also a job of the Deployment workflow: 11 checks with invented data and a small S3 server.
- The steps for the user: `deploy/README.md`, part 7.

| Criterion | State |
|---|---|
| A backup each day, older than 30 days removed | Works in `check-backup.sh`: the service makes the day's backup by itself; one of 31 days ago goes, one of 29 days ago stays. Not seen on a real server over real days. |
| Restored, data and files are readable | Works in `check-backup.sh`: also after the database and all files were deleted. |
| Encryption of backups (from S94) | restic encrypts before sending; the check looks for known text in the storage and finds none. |

Found and fixed on the way: the service ignored a stop while it was waiting for storage that did not answer, so an update of the server would have hung.

Limits:
- "30 days" counts from the newest backup. If backups stop, the old ones stay. The provider removes a deleted file for good a day or two later, so S139 should not promise exactly 30 days.
- Nothing sends a message when backups stop; `docker compose ps` says "unhealthy".
- A restore brings back personal data that was erased after that backup. The guide says to erase it again.
- The Backblaze steps come from its documentation and were not tried.

To finish: part 7 of the guide on the real server, and its drill.
