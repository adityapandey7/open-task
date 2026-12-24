---
id: S145
epic: E11
title: Delete a workspace and everything in it when its waiting time is over
status: done
ui: false
size: M
depends_on: [S93, S95, S143]
mockup: ""
---

## User story
As the owner of an agency that stops using the app, I want my workspace and everything in it to be deleted, so that no data of my team or my clients stays behind.

## Acceptance criteria
- **Given** a workspace whose waiting time is over **When** the job runs **Then** its records, its files, and the accounts and sign-ins of its people are gone, and nothing of another workspace has changed.
- **Given** the same workspace **When** the job is stopped halfway, or a file cannot be deleted **Then** nobody can use the workspace, and the job goes on until everything is gone.
- **Given** a deletion that was cancelled, even at the last moment **When** the job runs **Then** nothing is deleted.
- **Given** the deleted workspace **When** one of its people signs up again with the same address **Then** they start as a new person.
- **Given** a backup from before the deletion **When** it is restored **Then** the deletion is done again.
- **Given** a new table that belongs to a workspace **When** the tests run **Then** they fail until the deletion covers it.

## Notes
- Found while writing the facts for S135: today only the operator could do it, by hand.
- Built together with S146 (the screens). Neither is released without the other.
- What stays: a line with the workspace's number and the date, needed after a restore, and the consent records, which hold an internal number and no name (as after an erasure, S93). Backups keep the old data for about 30 days (S95).
- The activity log refuses deletes by a database trigger. The deletion needs its own narrow way through, like the erasure has.
- Each account belongs to one workspace, so the accounts go too.

## Test plan
- Integration: each criterion with two workspaces that have a row in every table; stopped halfway and run again; a missing file.
- E2E (Playwright): with S146.

## Progress (2026-12-24)
- Built in `src/server/identity/workspace-deletion-store.ts`, `src/server/auth/workspace-deletion.ts` and `src/server/jobs/workspace-deletion.ts`; one new table, `workspace_deletions`. A new table of a workspace must be added to `DELETION_ORDER`; `tests/integration/workspace-deletion.test.ts` fails until it is.
- All records go in one transaction, then the files. The database itself refuses to delete without a reminder or before the date.
- Without six new indexes, a workspace with 5,000 tasks, 200,000 history entries and 100,000 notifications took 49 seconds; with them 3.2. Measured once, with a test that was removed.
- `deploy/backup.sh`: a restore takes the list of deletions from the newest backup.
- Found in the last review and fixed: an Admin could have cancelled a deletion that was already done, in the minutes after a restore.

## Checks (2026-12-24)
- `npm run verify` exit 0 on the final code: 4,348 unit and integration tests, 1,976 e2e tests (4 skipped), the performance budget. An earlier run was stopped on purpose, to make the last fix.
- `bash scripts/check-backup.sh` exit 0.
