---
id: S122
epic: E06
title: Match the S47 mockup on small content gaps
status: draft
ui: true
size: S
depends_on: [S47]
mockup: docs/epics/E06-workspace-dashboard/mockups/S47-summary-bar.html
---

## User story
As a Manager, I want the dashboard's small states to read as designed, so that empty and filtered views are clear.

## Differences found by visual QA of S47 (all minor)
- Overdue click: due dates should show in red bold with an "N days late" subline; the build shows plain dates.
- Clicking a zero count: show "No tasks due today" style copy with a "Show all tasks" button; the build says "No tasks match this filter" with no button.
- Filtered list error: copy should be "We could not load the overdue tasks. The count above is still correct." with the chip kept.
- Empty workspace: add the "New task" button and drop the "0 tasks" next to "All tasks".
- From S49 visual QA: the "A filter you cannot use" chip lacks the warning icon the mockup shows.
- From S50 visual QA: the invalid-range error text is dark grey, the mockup shows it red. One earlier full verify run timed out on 12 unrelated desktop tests (cause not found; next run clean): watch for repeats.
- From S51 visual QA (minor): status group headings are plain text, the mockup draws coloured status pills; the empty-while-grouped copy and a filled "Clear all filters" button differ ("Try removing a filter, or widen the date range. Grouping by status is kept."); the "N tasks" count line is missing when ungrouped; the malformed-grouping notice sits below the Group by control, the mockup puts it above; first load drops the filter chips row and adds a second generic skeleton; column label reads "Client" where the mockup says "Client / project" when grouped by status or assignee.
- From S52 visual QA: the Save view dialog lacks the mockup's summary box (Page, Filters, Grouping, Sort and the note about page number and "This week") and the "For example: Overdue for Acme" placeholder; success feedback is inline grey text, not a "View saved" pill; no feedback after rename or delete beyond the updated list.
- From S53 visual QA (minor): a Client opening a saved-view or dashboard address is redirected to portal Home, the mockup shows an in-page denial; the Save dialog lacks the summary table and green share panel; the "Viewing" strip shows "Shared" plus "Shared by X" (wraps to "Shared Shared by X" on phones) where the mockup has one badge; confirm copy says "in your workspace" not the workspace name; "Save a copy" lacks its sub-line; Guest "Show all my tasks" button is outlined, not filled; narrower-access chips are not grouped with "or"; the mobile Views menu is a dropdown, not a bottom sheet.
- From S54 visual QA (nits): desktop bulk bar puts Apply on a second row (mockup: inline); Dates "nothing to apply" lacks the red border and info icon, Start date label misaligned; skipped reasons stack under the title instead of a second column, no warning icon on the result heading; rows are not dimmed while applying; the desktop Title column is about 90px wide (existing `table-layout: fixed`), so long titles break mid-word over many lines (mockup gives about 280px); on phones a long title runs close to the checkbox.
- From S55 visual QA (nits): phone refused-conflict and show-more shots catch the board mid-scroll (test scrolls programmatically; also check scroll-snap re-settles on a real phone); the conflict message does not name who changed the task; the task count repeats two or three times above the board; "Loading more…" vs mockup "Loading 50 more"; mockup states 2 (scrolled sideways) and 16 (long names on cards) have no built screenshot, so long-text wrapping on cards is unverified.
- From S56 visual QA (nits): empty-month panel sits below the month heading (mockup: above) and shows the count three times plus an odd "every task has a due date" line; spill-over "1 Jan" label looks accent-coloured on /tasks but grey on /dashboard (unconfirmed); a failed day on phones lacks "Open these N in the list"; phone loading spinner sits by the Today button, not the month name; no screenshot shows a task on a spill-over day (covered only by integration tests).
- Not tested: the "counts failed, no zeros" state (needs a way to force a counts failure; see RETRO E04 #5).
