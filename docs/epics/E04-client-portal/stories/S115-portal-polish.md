---
id: S115
epic: E04
title: Match the mockups in portal loading states and small copy gaps
status: done
ui: true
size: S
depends_on: [S116]
mockup: "docs/epics/E04-client-portal/mockups/S36-approvals-inbox.html"
---

## User story
As a client, I want the portal to look the same while it loads as when it is there, so that nothing jumps and nothing looks unfinished.

## Acceptance criteria
- **Given** Approvals, Activity or Team is loading **When** the page opens **Then** the heading, the lead text and, on Approvals, the tabs are already there, and the skeleton rows have the height of real rows.
- **Given** a deliverable that is a link **When** its card is shown **Then** it has the external-link icon. **Given** a PowerPoint file **Then** the card says "PowerPoint presentation".
- **Given** an empty Activity page, or a page of older activity that did not load **When** shown on desktop **Then** the panels are as wide as in the S39 mockup.
- **Given** a request that was withdrawn or replaced **When** its notice is shown **Then** the date does not wrap in an awkward place, at both widths.

## Notes
- From the visual checks of S36 to S39 (2026-12-10). The mockups S36, S37, S38 and S39 are approved; this story brings the screens back to them, so there is no new mockup.
- The missing date of the withdrawn banner was solved by S116. Times in UTC are S106.
- The tabs of Approvals depend on the address, which is only readable inside the loading boundary. The mockup's tabs can be drawn there with neither marked as current.
- Each item is fixed, or recorded here as accepted with the reason.

## Test plan
- E2E (Playwright): one per criterion, both widths, with screenshots compared with the mockup.

## Outcome
Built:
- Approvals, Activity and Team show their heading and lead text while they load, with the names of the client and the workspace (the portal frame already knows them). Approvals also shows its two tabs, neither current. The skeleton rows are as high as real rows; the e2e tests measure them against the real list that follows.
- Home shows its heading and lead text while it loads too: the criterion does not name it, the S38 mockup draws it.
- The external-link icon is on the card of a link; a PowerPoint file says "PowerPoint presentation".
- The empty Activity panel and "We could not load more events" are 560 px wide on desktop, as in S39.
- The date in the withdrawn and replaced notices (panel, dialog and Decided tab) stays on one line at both widths.
- Found on the way and fixed: the calendar's `.day` rule also applied to the days of Activity.

Accepted:
- Neither tab is marked as current while loading, because the address is not readable there (see Notes).
- A skeleton row on Approvals has five bars where the mockup has three: a real row has five lines, and the height is the criterion.
- The caption of an image stays "PNG, 70 bytes" (mockup: "PNG image, ..."). It is not one of the criteria.
