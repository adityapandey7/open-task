---
id: S110
epic: E03
title: Say when a My Work section is cut at 200 rows
status: done
ui: true
size: S
depends_on: [S25, S26, S52]
mockup: "docs/epics/E03-my-work/mockups/S110-section-cut.html"
---

## User story
As a team member with a lot of work, I want to be told when My Work does not show everything, so that I do not miss a task.

## Acceptance criteria
- **Given** Today, Upcoming or a lower section holds more than 200 tasks **When** My Work opens **Then** its number is the real total, the 200 due first are shown, and a line under them says how many there are and how to see the rest.
- **Given** My Work is grouped by client, project or status **When** Today or Upcoming is cut **Then** one line after the last group says so.
- **Given** a section with 200 tasks or fewer **When** it opens **Then** nothing about it changes.

## Notes
- Mockup approved under the standing delegation (2026-12-22), not reviewed by the user. Opened: Today (desktop) and a lower section (mobile). The other six pictures were not opened.
- Saying it was chosen over paging: the list is meant to be short, and filters and Tasks already exist for long ones.
- The count is read only when a section is full, so usual pages cost nothing more.
- The number beside a day in Upcoming, or beside a group, still counts the rows shown.

## Test plan
- Integration: over the limit, exactly at it, with a filter, and in the lower sections.
- E2E (Playwright): a cut section at both widths.
