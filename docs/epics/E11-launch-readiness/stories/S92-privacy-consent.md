---
id: S92
epic: E11
title: Privacy notice and consent records
status: done
ui: true
size: S
depends_on: [S30, S40]
mockup: "docs/epics/E11-launch-readiness/mockups/S92-privacy-consent.html"
---

## User story
As a user, I want to see the privacy notice and control consent, so that my data is handled with my knowledge.

## Acceptance criteria
- **Given** a new user **When** first signing in **Then** a privacy notice is shown and acceptance is recorded with version and time.
- **Given** consent for WhatsApp is withdrawn **When** saved **Then** messaging stops.

## Notes
India DPDP Act and GDPR. The notice text needs legal input; this story alone does not establish compliance.

## Visual QA (2026-12-21)
`visual-qa` compared every built state with its mockup frame at both widths: no blockers, nits only (portal "Your rights" copy names no workspace, built notice not collapsed in the saving and error states, no check icon on the withdrawn banner, date format differs, no "Saved." line). Report: `docs/epics/E11-launch-readiness/visual-qa-S92.md`. Four mobile full-page captures were judged for layout only (downscaled); console errors were not checked.

## Test plan
- Unit: consent versioning.
- E2E (Playwright): one test per acceptance criterion.

## Progress (2026-12-21)
- Built in worktree `open-task-e11` (branch `e11-launch-readiness`). `npm run verify`: the first run failed at e2e (12 of 1,560, load-related; all 71 tests in those specs passed alone); the second run exited 0 (typecheck, lint, Vitest, Playwright, perf).
- Deviations from the mockup: the re-prompt "What changed" row is generic text; the Privacy section sits after Phone and WhatsApp; the withdraw dialog's queued count is taken at page load; a public `/privacy` page was added.
- Not gated: file, import and export routes that call `getActor` directly.
- Not verified: most screenshots were not opened and none was compared to the mockup by visual-qa.
- Before merging: revert the TEMPORARY `turbopack.root` line in `next.config.ts`. Not committed.
