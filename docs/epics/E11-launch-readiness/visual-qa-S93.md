# S93 visual QA (read-only comparison)

Method: every built PNG and its mockup PNG opened (Read) at both widths. No Playwright, npm or server was run. Mockup overview strips (`desktop-part1..4`, `mobile-part1..5`) were not needed; only `desktop-part1` was opened, to read the page notes.

Global differences, apply to every built capture and are not repeated per state:
- Built captures include the real app shell (sidebar, header with user, Quick add card, mobile hamburger bar). Mockups show a stripped header with an "Admin" chip. Expected, nit.
- Built shows a visible status-line text under the form or card (for example "Erasure failed. Nothing was changed. Try again."). The mockups have these lines in some states but not all. Nit.
- Built label and heading type sizes are slightly smaller or lighter in places: the "Person" label, the panel headings in done-erasure, and the dialog title and confirm label. Nit.
- The built mobile app header with the Quick add card pushes content down. Layout is consistent with the shell. Nit.
- Console errors and failed requests: not checked, because this was a read-only image comparison.

## Per-state findings

| State | Result |
|---|---|
| empty | Compared. Copy, bullets, card and button match. Built wraps bullets differently on mobile. Nit. |
| start | Compared. Matches. Built hint text sits tight against the input with no gap. Nit. Built mobile keeps the helper line "Choose a person..." below Cancel. The mockup mobile has the same line. OK. |
| start-search | Compared. No mockup state, so this is a built-only check. The dropdown shows the name, email and role "Member", with the active row highlighted. It overlaps the "Access copy" card, which is normal for a popover. On desktop the focus ring touches the hint text above the input. Nit. On mobile the long email wraps inside the option. OK. |
| start-erasure | Compared. Matches: selected radio card, amber impact preview and red "Continue to erasure" button. Wording is they/their. Counts differ (test data). On mobile the input truncates the email with no ellipsis, as in the mockup. OK. |
| dialog | Compared. Same sections, copy and buttons. Differences: "they/their" and no "avatar" (accepted); the backups sentence has no number (accepted); the title is larger in the built dialog (nit). Cancel has focus in both. On mobile the dialog fits the viewport. |
| dialog-ready | Compared. The red confirm button is enabled and the typed email matches. Matches. Same nits as dialog. |
| progress-access | Compared. Differences: the captured moment is 0 percent with no step done and an empty bar. The mockup is at 40 percent with step 1 done. The built badge reads "In progress" and the mockup reads "Preparing". The built step text is "Gathering the records about Meera" and the mockup is "Records about her gathered" (completed form). The first-name-only wording is an accepted they/their deviation. Nit: capture timing and badge copy. Not a blocker. |
| progress-erasure | Compared. Accepted deviation: plain busy text, not steps. The built card has the spinner and notice line and "Erasing Meera Iyer." The layout is otherwise equal. Nit. |
| done-access | Compared. Matches: green alert, file row with Download, details list, footnote. On mobile the file size sits on its own line in the mockup and beside the name in the built version. Nit. UTC times are accepted. |
| done-erasure | Compared. Matches: the green alert, the red "Anonymised or removed" panel and the "Left in place" panel (side by side on desktop, stacked on mobile). The built version adds a "Person: Erased person, Member" row that the mockup lacks, and has no "avatar" (accepted). Nit. |
| history | Compared. The built capture has only one row (Done), so the list shows only a single status. The mockup shows five rows (Preparing, Failed, Done on an erased person, Expired, Done). Not verified in build: the Preparing, Failed and Expired badges, the "Ref DR-0007" row, and the summary line "5 requests. 1 preparing, 1 failed." Built column widths differ and "Run by" is shown on desktop. On mobile the Run-by column is hidden, as in the mockup. Capture gap, not necessarily a code defect. Minor. |
| failed | Compared. Matches: red alert with "Try again", details card and "Failed" badge. They/their wording is accepted. On mobile the wrapping differs slightly. Nit. |
| refused-last-admin | Compared. Matches: red alert, disabled "Continue to erasure", Cancel. The built version adds a status line under the buttons. Nit. |
| refused-self | Compared. Matches: red alert and disabled Continue. The built version adds a status line under the buttons. Nit. |
| refused-not-found | Compared. Matches: red top alert, red-bordered input and "Choose a person from the list." The built input still holds the typed stale value, while the mockup shows it empty. The built button reads "Continue to erasure", while the mockup reads "Continue". The built version adds a status line. Nit. |
| non-admin | Compared. The "Only Admins can handle personal data requests" heading, role line and "Back to My Work" button match. The built page shows the Manager sidebar without People or Settings, which is correct for the role. Nit. |
| expired | Compared on the built side only. Not in the mockup (accepted). The amber alert, struck-through filename, "File deleted" and "Expired" badge look consistent with the other states. No issues. |

## Blockers

None found. Remaining items are nits, plus one capture gap: the history screenshot shows one row, so the multi-status list is not visually verified against the mockup. Also, progress-access is captured at 0 percent, so a partly filled bar with a ticked first step is not verified.

## Coverage table

| State | Desktop | Mobile |
|---|---|---|
| empty | compared | compared |
| start | compared | compared |
| start-search | compared (no mockup) | compared (no mockup) |
| start-erasure | compared | compared |
| dialog | compared | compared |
| dialog-ready | compared | compared |
| progress-access | compared | compared |
| progress-erasure | compared | compared |
| done-access | compared | compared |
| done-erasure | compared | compared |
| history | compared | compared |
| failed | compared | compared |
| refused-last-admin | compared | compared |
| refused-self | compared | compared |
| refused-not-found | compared | compared |
| non-admin | compared | compared |
| expired | compared (no mockup) | compared (no mockup) |

All 34 built screenshots were opened. All 30 matching mockup PNGs (15 states x 2 widths) were opened. Mockup `desktop-part1` was also opened; the other part files were not opened and not needed.
