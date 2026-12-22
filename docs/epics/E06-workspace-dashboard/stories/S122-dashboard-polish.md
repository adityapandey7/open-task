---
id: S122
epic: E06
title: Match the S47 mockup on small content gaps
status: done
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

## Outcome
Every item above, compared with the code and the approved mockups. "Fixed" items have an e2e check on both widths unless noted; screenshots are `e2e/__screenshots__/S122-*`.

| From | Item | Outcome |
|---|---|---|
| S47 | Overdue dates in red with "N days late" | Fixed. Every list that uses the filtered query shows it (/dashboard and /tasks); completed and parked tasks are never late. |
| S47 | Copy and button on a count of 0 | Fixed. Each of the five counts has its own title and reason, with "Show all tasks". Other filters keep "No tasks match this filter" and get the button too. |
| S47 | Error behind a chosen count | Fixed. Chip kept, "We could not load the overdue tasks. The count above is still correct.", Try again. An unfiltered list keeps its own message. |
| S47 | Empty workspace | Fixed. "New task" for people who may create one; no "0 tasks" beside "All tasks". |
| S47 | "Counts failed, no zeros" never captured | Accepted, still untested: the counts are plain SQL counts and nothing in the database makes only them fail, so it needs a test hook. |
| S49 | Icon on "A filter you cannot use" | Fixed. |
| S50 | Invalid range in grey | Fixed: red, bold, with its icon. The same rule now also colours the custom field filter's error. |
| S50 | One run with 12 timeouts | Accepted: not seen again here. |
| S51 | Status headings as pills | Fixed. |
| S51 | Empty while grouped | Fixed: the mockup's copy and a filled "Clear all filters" that keeps the grouping. |
| S51 | "N tasks" when ungrouped | Fixed on /tasks. The dashboard's heading already says it, and My Work is a set of sections. |
| S51 | Notice above the Group by control | Fixed on both lists. On Kanban and Calendar it stays in the filter bar (S56's mockup draws it there; they have no Group by). |
| S51 | First load | Fixed: the filter buttons keep their place and there is one set of placeholders. |
| S51 | "Client" column label | Fixed: "Client / project" when grouped by status or assignee. |
| S52, S53 | Save view dialog: summary box, note, placeholder, green share panel | Fixed. A view saved from Kanban or Calendar says so after the page name (not in the mockup). |
| S52 | Feedback after save, rename and delete | Fixed: a dark pill with a tick. Deleting the view that is open says that its filters are still applied. |
| S53 | Client redirected to portal Home, not denied in the page | Accepted: the app-wide rule for Clients, relied on by other stories and their tests. |
| S53 | "Shared Shared by X" | Fixed: one badge ("Shared by X", "Shared with team" or "Personal"), kept whole on phones. |
| S53 | Workspace name in the share confirmation | Fixed. |
| S53 | "Save a copy" sub-line | Fixed. |
| S53 | Guest's "Show all my tasks" filled | Fixed. |
| S53 | Narrower-access chips joined by "or" | Fixed. |
| S53 | Phone Views menu as a bottom sheet | Accepted: the menu already spans the phone's width with the same rows; a sheet needs its own scrim, close button and focus handling. |
| S54 | Apply on a second row | Fixed for Status and Assignee. Dates keep a second row, as in the mockup. |
| S54 | Dates with nothing to apply | Fixed: red border on the missing date, icon on the reason, labels level. |
| S54 | Skipped reasons under the title; no icon on the heading | Fixed: a general ".why" rule had pushed the reason onto a row of its own; it has its column now. The heading has a warning (or a tick). |
| S54 | Rows not dimmed while applying | Fixed. |
| S54 | Title column about 90px | Already fixed (E08 widths); now measured in a test. |
| S54 | Long title close to the phone's checkbox | Fixed. |
| S55 | Shots caught mid-scroll | Fixed in the tests: the S122 shots wait until the board is still and are the size of the screen, because a full-page shot itself moves the board. The older S55 full-page shots can still show it between columns. Scroll-snap on a real phone was not checked. |
| S55 | Conflict message does not name who | Accepted: the server's refusal carries no person, and adding one changes the move's contract. |
| S55 | Task count repeated above the board | Fixed: dropped from the heading; the line above the board stays. |
| S55 | "Loading more..." | Fixed: "Loading 50 more" (the number that is coming). |
| S55 | States 2 and 16 never captured | Captured. Long owner, client, project and tag names wrap inside the card. |
| S56 | Empty month: place, repeated counts, odd line | Fixed: the message is above the month, the heading has no count and "every task has a due date" is left out. "0 tasks due in ..." stays, as in the mockup. |
| S56 | "1 Jan" in the accent colour on /tasks | Not reproduced: the same grey on both pages, now checked. |
| S56 | Failed day on a phone lacks the list link | Fixed. |
| S56 | Phone spinner by the Today button | Accepted: the mockup's phone state 6 draws it there too. |
| S56 | No shot of a task on a spill-over day | Captured on both pages. |
