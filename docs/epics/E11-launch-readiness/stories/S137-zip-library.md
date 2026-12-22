---
id: S137
epic: E11
title: Replace the hand-written store-only zip with a maintained streaming zip library
status: done
ui: false
size: S
depends_on: [S91, S93]
mockup: ""
---

## User story
As the owner of the product, I want the export's zip files written by a maintained library, so that we do not maintain a file format ourselves.

## Acceptance criteria
- **Given** a workspace export or an access copy **When** it is made **Then** the zip has the same files with the same content as before, and is still written as a stream.
- **Given** a file that cannot be read, or a disk that stops taking data **When** the zip is written **Then** the export fails as before, and no file is left open.
- **Given** more entries than the end of a zip can count (65,535) **When** the zip is written **Then** it is refused, not written wrongly.

## Notes
- Library: `client-zip` 2.6.0 (MIT, no dependencies of its own, last release 2026-12-03, pinned to the exact version). It takes async sources and streams, and stores without compression, as our own code did.
- Looked at and not taken: `yazl` (last release 2024), `zip-stream` (three dependencies), `@zip.js/zip.js` (9 MB).
- `src/server/export/zip.ts` stays as a thin layer, so its callers did not change. It covers two things found while reading and testing the library:
  - With more than 65,535 entries in an archive below 4 GB it stores a wrong count. The limit stays ours (`ZipLimitError`).
  - When the writing stops early it leaves the source it was reading open, and answers the cancel with an empty error.
- The time of an entry is written in the server's own time zone (the format has none); before it was UTC. On a server that runs in UTC nothing changes.
- The size limit of an export (`EXPORT_MAX_BYTES`, 2 GB) is unchanged.

## Test plan
- Unit: content and checksum (against Node's own CRC-32), one source open at a time, a failing source, a writer that gives up, too many entries.
- Integration: the export and access copy tests of S91 and S93, unchanged.
- E2E (Playwright): the export and data request specs, unchanged.
