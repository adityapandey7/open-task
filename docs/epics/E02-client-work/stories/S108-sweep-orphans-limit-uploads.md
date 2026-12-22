---
id: S108
epic: E02
title: Sweep orphaned upload files and limit uploads
status: done
ui: false
size: S
depends_on: [S21, S45, S74]
mockup: ""
---

## User story
As the people who run the product, we want files that nothing uses to be removed and uploads to be limited, so that storage does not fill up by accident or by abuse.

## Acceptance criteria
- **Given** a stored file that no database row points at (an interrupted upload, a transaction that rolled back, a removed row), last written over 24 hours ago **When** the daily job runs **Then** it is deleted.
- **Given** a file that any row points at, whatever its age, or any file younger than 24 hours **When** the job runs **Then** it stays.
- **Given** a lookup of the references fails **When** the job runs **Then** nothing is deleted, and the job is tried again. Each file is looked up once more right before it is deleted.
- **Given** more than 20 old files and a database that points at none of them (the wrong or an emptied database) **When** the job runs **Then** nothing is deleted and the log says so.
- **Given** a new database column that looks like a storage key **When** it is not in the sweep's list **Then** a unit test fails.
- **Given** a person who uploaded 120 files in the last hour **When** they upload another **Then** it is refused with an answer the route already has, before any byte is stored; other people are not affected.

## Notes
- Assumptions, not user decisions: the safe age of 24 hours (`ORPHAN_FILE_AGE_HOURS`), 120 files (`UPLOADS_PER_HOUR`) in a sliding hour (`UPLOAD_WINDOW_MS`), and one run a day.
- Storage keys are held by `Deliverable` (WhatsApp photos and email files too), `WorkspaceExport` and `DataRequest`. An import keeps parsed rows, never the file.
- `storage.sweep` (`src/server/jobs/storage-sweep.ts`) is for the whole installation, not a workspace.
- The limit covers task files, spreadsheet imports and Google Sheets imports together (all make the same rows). A person is a membership. It counts existing rows: History entries of attached files (so a removed file still counts) and import batches. No migration.
- The refusal is `400 {"status":"failed"}`, so the page shows its general "did not work" message and does not mention the limit. A clearer message needs a UI story.
- Not counted: an upload that is refused or fails (wrong content, conflict, cut short) leaves no row. Imports sent at the same moment can pass the limit by a few; task files cannot. Files that arrive by email or WhatsApp have their own limits.
- An expired export or access copy whose file could not be deleted keeps its key in the row, so the sweep leaves that file.
- Two databases must never share one storage folder (README).

## Test plan
- Unit: the schema check, listing only the storage's own files.
- Integration: orphan, young, interrupted, each model that holds a key, lookup failure, recheck, once a day, the test clock; the limit's boundary, window, other person, uploads at the same moment, each route's answer.
- E2E (Playwright): not applicable (no visible change).
