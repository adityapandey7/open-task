---
id: S136
epic: E11
title: Show times in the workspace time zone, not UTC, on the export and personal data request pages
status: done
ui: true
size: S
depends_on: [S106, S91, S93]
mockup: "docs/epics/E11-launch-readiness/mockups/S91-export-workspace.html"
---

## User story
As an Admin, I want the export and personal data request pages to show times on the workspace's clock, so that I can tell when a file was made and when its link ends.

## Acceptance criteria
- **Given** an export that finished at 20:30 UTC on 7 December and expired at 20:30 UTC on 8 December **When** an Admin opens the export page **Then** it reads "8 Dec 2026, 02:00" and "9 Dec 2026, 02:00", and "Last export expired on 9 Dec 2026."
- **Given** another Admin's export is being made **When** an Admin opens the page **Then** "started it at" gives the local time.
- **Given** a personal data request **When** an Admin reads the list or the request **Then** its times are local, with no zone name.
- **Given** the downloaded export or access copy **When** its files are read **Then** times are still ISO 8601 in UTC, and the readme says so.

## Notes
- Retro E11 #8. Uses the functions of S106, which holds the decisions: one constant zone, no setting, calendar days never shifted.
- No new mockup: the pages come back to the approved `S91-export-workspace.html` and `S93-data-requests.html`, which show times with no zone name. S93's build note "times are UTC" no longer holds for the pages.
- **Files for machines stay in UTC.** The readme's "Made on" line keeps "21 Dec 2026, 10:42 UTC" (`utcMoment`), next to "Times are in UTC (ISO 8601)." File names use the UTC day, as before.

## Results (2026-12-22)
- Built and tested together with S106, which lists the runs.
- `e2e/local-times.spec.ts` (export page, request list, one request) passed 3 times in both projects. `e2e/workspace-export.spec.ts` passed once in both. `e2e/data-requests.spec.ts` was not run.

## Test plan
- Unit: the panels rendered with an instant that falls on another day in UTC; the readmes still say UTC.
- E2E (Playwright): `e2e/local-times.spec.ts`: the export page, the request list and one request, in a browser set to New York; `e2e/workspace-export.spec.ts` for "started it at".
