---
id: S91
epic: E11
title: Export all workspace data
status: done
ui: true
size: M
depends_on: [S21, S45, S69]
mockup: "docs/epics/E11-launch-readiness/mockups/S91-export-workspace.html"
---

## User story
As an Admin, I want to export all workspace data, so that my business owns its records.

## Acceptance criteria
- **Given** an Admin **When** requesting an export **Then** a download with all workspace records and files is produced.
- **Given** another workspace's data **When** the export is inspected **Then** none is present.
- **Given** a non-Admin or an expired download link **When** accessed **Then** it is denied.

## Notes
Runs as a background job.

## Visual QA (2026-12-21)
`visual-qa` compared all 10 states at both widths (20 built and 20 mockup images, all opened): no blockers, nits only (fixture data, app shell around the page, ready-state file size placement on mobile, a darker Try again button). Report: `docs/epics/E11-launch-readiness/visual-qa-S91.md`. The mockup's stitched overview images were not opened; console errors were not checked.

## Test plan
- Unit: completeness and isolation.
- E2E (Playwright): one test per acceptance criterion.
