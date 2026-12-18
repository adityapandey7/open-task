---
id: S127
epic: E08
title: Close small mockup gaps in richer planning
status: draft
ui: true
size: S
depends_on: [S63]
mockup: ""
---

## User story
As a user, I want the checklist, subtask, recurrence and custom field screens to match their approved mockups, so that they feel finished.

## Acceptance criteria
- **Given** the items below **When** each is reviewed **Then** it is fixed or recorded as accepted.

## Notes
Collected from visual QA during E08. Add items from later stories here.

From S63 (2026-12-18):
- The "2/5" chip is not shown on My Work (its own table); no screenshot of the chip on the dashboard list.
- Desktop `/tasks`: the chip drops to a second line under the title (narrow Title column).
- The "Ticked: ..." / "Added: ..." status line stays on screen after the action; the mockup shows it only in the added and saved frames.
- Ticked checkbox colour is near-black green; the mockup uses mid-green `#1f6650` with a white tick.
- "Adding..." shows no spinner and greys the field; the mockup keeps it white with a spinner.
- The "Saving..." text and spinner are very faint.
- Empty-add error state has no "Add a step" placeholder; on mobile the "231 of 200" counter wraps below the message.
- After Remove the next checkbox shows no focus ring; the Undo line does not wrap on mobile.
- No screenshots exist for: typing, saved/unticked frames, the empty edit error, the read-only empty list, keyboard frames B and C, and the sr-only "Done:" / "Not done:" labels.
- A History tab that is already open does not refresh when the checklist changes.

From S64 (2026-12-18, left after one fix loop):
- Desktop subtask row: the deactivated owner's name wraps mid-word ("(deactivat ed)") in the owner column.
- Empty state has no header "Add subtask" button (hidden to avoid two controls with the same name).
- Subtask page reads "Subtask of T-1" without the parent title or client; the breadcrumb has no client and the sidebar no "(from parent)".
- Status names are the workspace's ("Completed", "Not started"), not the mockup's "Done" and "To do"; the dashed To do pill is not drawn.
- "Reassign" on a deactivated owner opens the edit page, not an in-place reassign.
- Making a parent Internal while it has Shared subtasks shows a form field error, not the mockup's modal.
- My Work shows the marker and progress only on Today and Upcoming rows.
- Portal subtask rows are plain text; reviewer approval and the client-approval auto-move are not guarded against open subtasks; subtasks selected in the same bulk request do not count as done for their parent.
- Not looked at in the final visual pass: mobile loading, tasks-list, dialog-saving, parent-internal-refused, dialog-failed, add-failed, load-failed, parent-done-warning.

From S66 (2026-12-18, visual QA found no blockers):
- The "Repeats weekly" marker is small plain text with an icon, not the mockup's green bordered pill; on a desktop list the stopped marker wraps its icon onto its own line.
- Mobile toasts are narrow (about 195px) and cover content; the desktop toast covers part of the rule summary.
- Validation (s05) shows 3 errors; the mockup shows 5 (weekday, start/end date too) and a greyed "Fix the highlighted fields" preview; the alert has no icon.
- Rule page: no "Time zone" row; the Stop rule button is not red; the "Show these tasks" link sits inside the Summary card; edit copy says "counts from tomorrow" where the mockup says "from today".
- Start and end dates are native `dd-mm-yyyy` inputs, not "Mon 21 Dec 2026"; "Repeats" and "On these days" are separate chips, not the full-width segmented control; large vertical gaps in the mobile create form.
- Desktop: the "Next 5 dates" panel and banners extend to x=1255 while Quick add ends at 1128.
- Stopped rule banner has no "show them" link; the denied form keeps Add item enabled and says "Back" not "Back to the rule".
- Repeat panel sits in the right sidebar on desktop and far down on mobile (after Subtasks), the mockup puts it under Details.
- Repeats filter menu has no "Show tasks that" heading; chip reads "Repeats [Recurring]" and "1 of 3 tasks match" where the mockup says "Repeats: Recurring" and "4 tasks"; empty result is the generic message, not "No recurring tasks for <client>" with a "Clear Repeats filter" button.
- No captures for the Daily rule, the "Needs owner / Deactivated" list row, the daily / monthly / every 2 weeks marker pills; s25 is behaviour only.
- Known limit: a lost response after a successful save lets "Try again" create a second rule (no request key); the history label for rule-made tasks was fixed ("repeating task").

From S67 (2026-12-18, visual QA found no blockers):
- Error alerts (failed save, denied on save, load error) have no warning icon; the data-kept box has no check icon.
- On a phone the confirm dialog is pinned about 12px from the top of the viewport (the mockup centres it); the capture is full-page, so confirm at 390x844.
- The desktop Settings rows are two-column (description on the right); the mockup stacks the title over the description.
- The denied page says "Go to Home" outside a card and does not name the Admin; after a role is removed mid-session the sidebar still shows Settings until reload, and the alert is wider than the card above it.
- Accepted until S68/S69: the toast omits "Your custom field data is kept." and the switch-back counts and saved-view sentence appear only when fields exist; the "Define your first custom field" link leads to a page that S68 builds; the template notice (state 13) is built in E09; the task page "Custom fields" card, filter group and `cf.*` notice are built in S68/S69.
- The implementer piped `npm run test:perf` through `tail`, hiding its exit code; the wrap-up `npm run verify` covers it.

From S68 (2026-12-18, visual QA found no blockers; it compared only about half the captures):
- The option editor shows a visible dark live-region bar ("Event removed.") that the mockup does not have.
- The edit-dropdown capture has only unused options, so the used-count text, Retire, Restore and retired row (mockup 18) are not captured; they need S69 values.
- Edit pages always show the preview panel beside the form; the mockup is a single column. The 30-choice preview makes the cap capture very tall.
- `who-sees-what` capture is only the Settings index; the matrix is reference, not a screen.
- Captures never opened by QA: mobile create-text/number/date/dropdown, reorder-keyboard, validation-name-archived, empty (mobile), edit-locked (mobile), and the mobile mockup PNGs. The builder said it did not open the other mockup PNGs either.
- The WebServer log printed a `digest: '3415096123'` error block during the QA run that nobody inspected.

From S69 (2026-12-18, visual QA: one blocker candidate, shown to be a test artifact; the rest minor):
- Not built: filter menu loading and error (23a/b), the "view's field was archived" banner (state 21), create/edit task form fields (the mockup shows none), list columns.
- The mobile saved-view captures (s20, s22) show the amber "You changed the filters" strip right after opening an unchanged view. Cause found by reading code: the spec inserts the view with `cf.` keys in random-id order (e2e/custom-field-values.spec.ts:567), while the app compares against the sorted form (`serialiseTaskQuery` sorts `cf` keys). Views saved through the app are sorted, so real use is not affected. Fix the spec to save through the app or sort the keys, and re-capture.
- Update view is disabled while a view's field filters are hidden in Simple mode (`saved-views.tsx:773`); the QA capture could not show that.
- Load error "Try again" sits inside the sentence on desktop; notice grammar "filters was removed" and the missing "other filters were applied" clause; menu headings ("Filter by field" missing, "Archived fields with values" has no spacing, "Text, archived" label); reversed-range error shown twice; some error text dark, not red; toast is a left-aligned chip, not a bottom toast; mobile sheet differs from the mockup (no value summaries, "Show N tasks"); the filter button follows Repeats; dropdown editor is a native select.
- Captures missing: Admin "Define custom fields" variant of s1, number/date/dropdown edit forms, dropdown filter popover, filter error variants, archived option badge (s11), s25 sheets.
- Mobile mockup PNGs for s10 to s14 and s21 were not opened by QA.

From S69 (2026-12-18, two visual passes; the first compared only 5 states):
- MOST IMPORTANT: s21, a saved view whose custom field was archived, shows no green notice ("<field> was archived on <date>. This view still filters on its kept values...") and the chip has no archive icon. Builder declared it not built; visual QA called it a blocker; I accepted it as a recorded deviation to ship E08 and it should be built first here.
- Not built (declared): custom field inputs in create/edit task forms; filter menu loading and error states (s23a/b). Not captured: Admin "Define custom fields" variant of s1, number/date/dropdown-open editing (s4), archived option chip (s11), date and text-length filter errors (s17), archived entries in activity (s9).
- Field errors (s5, s17) are black bold, not red; hint stays above the error; the same message shows under Min and Max; the archived-option message is generic.
- s14 error: "Try again" sits inline mid-sentence on desktop.
- s15 menu: no "Filter by field" heading or divider; archived entry reads "(archived)" with type "Text"; spacing tighter.
- s18/s19/s20/s22: chips are label plus pill; button badge "2" not "Custom fields (3)"; count line "2 of 4 tasks match"; generic empty-result copy; s20 desktop lacks the "Showing your view... Reset to saved" list; mobile s20 and s22 show a "You changed the filters" banner; s22 grammar "filters was removed" and the Views label.
- s9 activity entries use the existing History tab style; s6 desktop Saving button has no clear spinner.

From the E08 wrap-up verify (2026-12-18):
- `e2e/subtasks.spec.ts:357` (mobile) failed once in a full run: `toBeFocused` on the T-1 status button after the confirm dialog closed (focus returned nowhere). It passed 5 of 5 alone and the next full run passed. Same pattern as the unexplained S58 bell-focus flake; cause not found. Look at where focus goes when `complete-dialog.tsx` closes.
- A first verify run showed 16 failures caused by another Playwright run sharing the database and `test-results` at the same time (not started by this session); the re-run was clean.

## Test plan
- Playwright screenshots per item.
