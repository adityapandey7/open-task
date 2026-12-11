# Decisions made under delegation

On 2026-12-09 the user said "build everything on your recommendation". The choices below, and every mockup marked "approved by delegation", were **not reviewed by the user**. Change any of them with `/my-ship-replan`.

Not delegated: commit and push, real service accounts (S94-S98).

## S10 app shell (mockup approved by delegation)
- Tasks, Projects, Clients and Settings appear as "Nothing here yet" placeholders until built.
- Navigation follows the permission policy; no Approvals or Dashboard item yet. A Client's company area is labelled "Your company".
- On mobile, account details and Sign out move into the menu.
- Forbidden pages say "You do not have access to this page"; other workspaces' records look not found.

## S11 team (mockup approved by delegation)
- Invitations offer Manager, Member and Guest; Admin is given by changing an existing person's role.
- Invite links last 7 days, are single-use, and pressing Join signs the person in.
- Nothing is created until an invitation is accepted. A pending invitee asking at sign-in gets a fresh invitation link with the same expiry.
- Inviting an address that already has an account looks the same to the Admin; only the email differs.
- Resend, cancel and reactivate are included.
- An Admin may demote or deactivate themselves only while another Admin exists.
- A pending invitee may still create their own workspace; the invitation is then refused.
- The invite email carries the business name and inviter. S101 rate limiting must cover invites.

## E02 mockups S12, S13, S15, S16, S17 (approved by delegation)

### Permissions (new policy actions; the policy had none)
- `client.manage`: Admin only. `project.manage` and `task.editDetails` (title, description, priority, visibility): Admin, or the Manager assigned to that client.
- A Manager must choose a client when creating a task (they cannot see client-less tasks). Managers are not offered as owner for client-less tasks or for clients they are not assigned to.
- Members and Guests see only tasks they own; anything else is "Page not found".

### Clients and projects
- A client has only a name (unique per workspace, ignoring case); zero or more Managers. No delete or archive.
- Removing a Manager warns that they lose access, including to tasks they own there; those tasks keep that owner. **Worth reviewing.**
- A project has only a name (unique per client), added from the client page. No rename or delete.

### Tasks
- Create is a full page. Owner defaults to yourself; status defaults to Not started and can be changed.
- Priorities: Low, Medium (default), High, Urgent. Dates optional. New tasks are Internal.
- A Member can pick only clients and projects they already have tasks for, or "No client". **Worth reviewing:** a new Member can create only internal tasks.
- Client and project cannot be changed after creation. A Member cannot reassign their own task. "Assigned by" is whoever last changed the owner. Shared needs a client.
- List: sorted by due date, undated last, 25 per page, completed included, no overdue highlight. Guests see client and project names as text.

## Open risks to review (found by testing, not fixed)
- S09: opening someone else's sign-up link and pressing "Create workspace" while signed in switches you to that account; only the shown email warns you.
- A production proxy must overwrite `x-forwarded-host`.
- Used and expired sign-up requests are never purged (draft S103); the email outbox holds plain-text link tokens (S96).
- Timing differences between sign-up cases were not measured.

## Added after testing S11 (my call)
- Deactivating or demoting an Admin deletes the pending invitations they sent.
- Not fixed, low: an invite racing an acceptance can leave a stray pending invitation; overlapping sign-in requests can email a replaced invite link; a failed confirm dialog loses keyboard focus; the role dialog closes silently if the person was deactivated meanwhile (draft S104).
- Browser Back can still show a cached screen if access ended and no request reached the server.

## Added after testing S12 and S13 (my call)
- Demoting a Manager removes their client assignments. Deactivation keeps them, so reactivating restores them.
- Client and project names collapse extra spaces and drop invisible characters before the duplicate check.
- Not fixed: an Edit client dialog left open can overwrite another Admin's newer Manager choice (draft S105). Dates display in UTC, so India sees the previous day until 05:30 (draft S106).

## E02 mockups S18-S20, S22-S24 (approved by delegation)
Mockups accepted as drawn, except: **a Guest who owns a task may attach, replace and remove its deliverable** (the story says "task owner").

New policy actions: edit watchers/tags, post a comment, view history, edit deliverable. Watching grants read access.

**Please review these, they are the risky ones**
- Only Admin or assigned Manager edits watchers and tags.
- Guests can be watchers (with a warning). Guests read Shared comments only, cannot post, and see no history.
- Watchers who are Members can read internal comments and post.
- Comments cannot be edited or deleted. Shared comments reappear if a task is re-shared.
- Deliverable replace/remove is permanent until S34. Files: 25 MB; PDF, images, Office, CSV, text, MP4; no ZIP/SVG/HTML; **no malware scanning**.
- Removing a status moves its tasks, with no undo. New tasks start in the first "Not started" category status.
- "All clients" has no cap and no undo (there is no task deletion).

## Added after testing S18-S20
- A Guest still sees Shared comments after a task returns to Internal.
- Tag suggestions list every workspace tag, including ones used only on clients a Manager is not assigned to (draft S107).

## E03 mockup S25 (approved by delegation)
- The Home page becomes "My Work" (h1 and navigation label); the address stays /home. Existing specs that expect "Home" are updated in the same story.
- Today lists due-today and overdue tasks, overdue first and oldest first, with "N days overdue" in text as well as colour. Upcoming is tomorrow through 7 days ahead, one small table per day; days with no tasks are not shown.
- Guests lose the Client / project column. Client users are sent to their portal (E04), not shown My Work.
- No date-range note under Upcoming; within a day, soonest first with no priority sub-sort.

## E03 mockup S26 (approved by delegation)
- Section order: Waiting on others, To review, Assigned by me. Admin and Manager see all three; Members and Guests see only Waiting on others (the other two are omitted, not shown empty).
- Waiting on others = my tasks whose status category is Waiting. Rows do not say who it is waiting on.
- To review lists tasks in the review status for clients the Manager is assigned to (every client for an Admin), never their own tasks. It stays visible, empty, for a Manager with no clients.
- Assigned by me lists open tasks only (not Completed) that I assigned to someone else and can still see; rows show the owner.
- Each section loads and fails on its own, with its own Try again.

## E03 mockup S29 (approved by delegation, with amendments)
- The quick-add box shows on every page of the shell for Admin, Manager and Member; nothing for Guest or Client.
- Amendment: Members can only create tasks for themselves (task.create and task.assign are "own"), so Owner is plain read-only text for a Member, not the select the mockup draws. Admin and Manager keep the Owner select.
- The Client choices are exactly those of New task (S15) for the role; quick add adds no new rules.
- The due date uses the browser's date input, as New task does.
- A flagged client blocks saving only when a client is required (Managers); an ambiguous date or priority is optional and does not block. A flagged or empty title always blocks.
- The success banner names the owner when it is not the person ("assigned to Neha Iyer"); focus returns to the box.

## E03 mockup S27 (approved by delegation)
- Request changes moves the task to the status with the new role CHANGES (default "Changes requested"), found by role, not name. This adds a second StatusRole value and a migration in S27 (the default status is backfilled by name in the migration only). Approve moves to the first Completed-category status. A role-bearing status cannot be removed while it is the last one with that role.
- The status menu lists every workspace status. The review status is disabled with "Add a deliverable first." until the task has a deliverable (use Send for review). Completed and Waiting stay selectable by the owner.
- An Admin may decide on a task they own; a Manager may not decide on a task they own.
- Guests can change status on tasks they own, like Members; neither has decision controls.
- Admin may use the status menu on any task; a Manager within their assigned clients (existing task.editStatus rules).
- Confirmation text "T-2 is now In progress." with no Undo; the decision note is posted as an internal comment and logged in history.

## E03 follow-up S112 (decided by delegation)
- While a task's status has the review role, moving it to a Completed-category status through the status menu requires someone who could decide the review: an Admin, or a Manager of its client who does not own it. Owners (including a Manager who owns it) can still move it to any other status, for example back to In progress.
- Amends the approved S27 mockup with one more disabled-item reason, "Waiting for a reviewer."

## E04 mockups S30, S33, S34 (approved by delegation)
- The portal shell of the S33 mockup is canonical (green header with the agency name and a "Client portal" tag, company name, signed-in name, Sign out; nav Home, Projects, Approvals, Activity; mobile menu). S30's /portal landing uses it, not the staff-style frame drawn in the S30 sheet.
- Status wording for clients: the internal review status is shown as "In progress"; the CLIENT_REVIEW status as "Awaiting your approval" (only while an approval is pending, otherwise its own name); other statuses by their own names.
- Client comments: plain text, up to the same limit as staff comments, no edit or delete.
- S30: Cancel invite has no confirmation. An expired invitation shows the Invited badge with "Invitation expired" text. A deactivated client's address stays blocked for other companies. The "already a client user here" message is acceptable. Reactivation sends no email. Inviting an address already used elsewhere looks identical to the inviter, as in S11.
- S34: a pending approval is superseded when a newer version is sent to the client (S35), not when it is added. A client may see gaps in version numbers (1, 2, 4) when an internal version was never shared. A Guest stays read-only for deliverables (as S22). A client's own decisions read "(you)". After removing the latest unshared version the number is reused.
- Sample data differs between sheets (agency names); not a product decision.

## E04 mockups S32 and S35 (approved by delegation, 2026-12-10)
- S32: the entry point is a "Your team" link in the portal header (in the menu drawer on phones), page /portal/people titled "People at <Company>". Every client user of a company may invite colleagues; colleagues are listed by name only; an invitation list shows only the viewer's own invitations, with Resend and Cancel invite (no confirmation). Inviting an address that is already a member or used elsewhere shows the same success banner as a real invitation, with no new row (S11 precedent).
- S35: "Send to client" sits beside "Send for review" in the Status panel for an Admin or an assigned Manager (a Manager who owns the task may send; only deciding is barred for owners). Disabled with a reason when there is no deliverable, no client, no active client user, or it is already pending. The confirmation says what the client will see and that client users are not emailed yet (E05).
- S35: switching a task with a pending approval to Internal is blocked ("Withdraw the approval request first."); with no pending approval it only warns. "Withdraw request" (any Admin or assigned Manager) marks the approval superseded, the task stays Shared and returns to the status it had before sending; it does not revert to Internal. Sending again after a decision reuses the same dialog.

## E04 mockups S38 and S39 (approved by delegation, 2026-12-10)
- S38: the summary cards link to /portal/approvals (awaiting approval) and plain /portal/projects (the other two); no Projects status filter is added, since no approved story has one. "In progress" counts open shared work not awaiting approval and not Completed or Parked (including Not started and Waiting). "Completed this month" is dated by completion time in Asia/Kolkata. Counts cap at 99+. When nothing is shared, the counts are hidden and the placeholder wording shows.
- S39: the log starts at each task's first sharing, newest first by day, times labelled India Standard Time, 50 rows then "Load more". Rows link to the task as "T-12 Title"; the viewer appears as "You"; staff by name only. "Changes requested" names the decider like the approve rows ("Anita Rao requested changes on version 2 of T-12"), a small change from the sheet's passive wording.

## E04 mockups S36 and S37 (approved by delegation, 2026-12-10)
- S36: /portal/approvals has tabs "Waiting for you" and "Decided" with a count badge on the nav link; list left and detail right on desktop, list-then-detail on phones. Previews: image/PDF inline, a download card for other files, a link card that opens in a new tab (rel noopener noreferrer) and is never fetched by the server. An item decided or withdrawn by someone else shows "This request is no longer waiting." The Decided tab lists decided and replaced-by-newer-version items; withdrawn requests are not listed.
- S37: confirmations "Approved. Thank you." and "Changes requested." each followed by "The team will see this in their task." (no email until E05). Request changes needs a note; Approve's note is optional and is stored on the decision record only, while a Request-changes note is also posted as a shared comment. Client notes and comments: 5,000 characters, same as staff. No comment is posted when a decision has no note. Clients see the post-approval status by its own name. Admin setting "After a client approves, move the task to" on Settings > Task statuses: any status may be chosen (warning if it is not in the Completed category), default Completed, and the chosen status cannot be removed.
- S37 is large (43 states): the implementer may split it (portal decision vs. staff settings) and must report a proposed split rather than half-finish.

## E05 S40 (approved by the user in chat, 2026-12-10)
- S40 mockup approved by the user directly (not by delegation). Built with these deviations from the sheet: a "Saved. No phone number is stored, and WhatsApp is off." banner for saving with no number; the portal drawer shows "My profile" to every client user; saving a changed number while WhatsApp is on records a fresh opt-in time. Visual QA found no blockers; states not eyeballed by QA were spot-checked (saving, load failed, opted out).

## E05 mockups S42, S44, S46 (approved by the user in chat, 2026-12-10, with the designers' recommended choices)
- S42: the send dialog says one reminder goes out after 2 days; Retry for Admins and assigned Managers with no cap; staff statuses Sent / Failed / Sending / Not sent; no phone numbers on any screen; closing line of the email reads "reply to this email or contact your account manager" (replies are not monitored yet: reword if that stays true).
- S44: a decided link still opens a read-only "Already decided" page (matches S43); every other dead link gets one identical neutral page; Comment by link allowed, posted as a shared comment marked "by link"; a colleague's decision note is not shown.
- S46: History gets an "Automatic" source label; no History row when a request is decided, withdrawn or superseded; nothing sent and nobody alerted when no active client user is left; the fresh link expires 14 days after the original request; failed sends retry automatically only (no manual button); times in UTC until S106.

## E05 retro (2026-12-11, adopted under the 2026-12-10 overnight delegation, not reviewed by the user)
- Adopted all seven retro items (E05 #1-#7, including carried E04 #3 and #6): one agent at a time runs Playwright or the full Vitest suite; integration assertions scoped to own rows; screenshots must show the state named; migrations must sort last; per-state mockup PNGs under about 4,000px; `--repeat-each=3`; open every screenshot. Applied to CLAUDE.md, the implementer, tester and mockup-designer agents, my-ship-epic, verify-checklist and mockup-guidelines. Change any with `/my-ship-replan` or by editing those files.
- Fixed the intermittent `tests/integration/isolation.test.ts` "unusable id" test (it read the whole memberships table while other files ran in parallel). Four clean full Vitest runs after the fix.
- Not adopted, still open: E04 #4 (portal loading skeletons) and #5 (forced read failure; S44 added an e2e-only forced failure but not a general mechanism).

## E06 plan (approved by delegation, 2026-12-11, not reviewed by the user)
- Approach A: a new /dashboard area (Admin, Manager) and the existing /tasks page both render one shared task-query schema; filters, groups, Kanban and Calendar are views of the same server-side query; saved views store the canonical query string. Plan in docs/epics/E06-workspace-dashboard/plan.md.
- Added story S121 (dashboard query core, no UI) first, with migration M1 (statusChangedAt, approvalState, indexes). S57 (performance) moved to right after S50. Possible S52 split (My Work filters) decided at S52.
- Defaults: 5,000-task budget is per workspace on the local production build; WD-5/WD-6 treated as numbering gaps (please confirm); "not updated in 7 days" ignores comments; bulk edit is dashboard-only, 100 tasks per request; Admin and Manager share views, creator or Admin deletes.

## E06 mockups S47 and S48 (approved by delegation, 2026-12-11, not reviewed by the user)
- S47: /dashboard (Admin, Manager) with five link cards; clicking a count goes to /dashboard?preset=... (names final in S121) and shows a chip with "Clear filter"; My Work / Dashboard toggle in both headers, hidden for Member and Guest; no "New task" button on the dashboard; Client opening /dashboard gets the same "You do not have access to this page" copy inside the portal chrome. Failed counts draw no zeros.
- S48: four groups in a 2x2 grid (stacked on phones), 5 rows each plus "View all N tasks"; a task may appear in more than one group; Completed and Parked tasks are excluded; "not updated" ignores comments. Not drawn: mobile nav drawer item, Completed-this-week/Open click states.

## E06 mockups S49 and S50 (approved by delegation, 2026-12-11, not reviewed by the user)
- S49: desktop pickers apply on each tick, phones use a Filters bottom sheet with "Show N tasks"; chips grouped by field (OR within, AND across) with Clear all; a forced unusable id shows "a filter you cannot use" with no name and no total; filters live in the URL and survive reload. Same bar on /tasks and /dashboard.
- S50: due date is a single choice (any, this week, overdue, custom range; invalid range disables Apply); URL names follow S121 (`due=today|this-week|overdue`, `dueFrom`/`dueTo`), `approval=` values none, pending, approved, changes-requested; malformed URL values are dropped with a notice. The Approval column and tags in the list are kept as drawn. Overdue = before today and not Completed or Parked.
- Not all per-state PNGs were opened by the designer; I opened S49 state 7 (mobile) and the designer opened about 12 others.

## E06 mockups S51, S52 and S53 (approved by delegation, 2026-12-11, not reviewed by the user)
- Adopted the designer's recommendations: each page's Views menu lists only views saved on that page (Tasks, Dashboard, My Work); URL param `savedView=` (since `view=` is list/kanban/calendar); "Update view" for the creator or an Admin, "Save a copy" for others; Admin may delete but not un-share someone else's view; Guests may save personal views and open shared ones (seeing only their own tasks); 50 views per person per page; names 60 characters, duplicates compared ignoring case and spaces per person per page (the unique key therefore includes the surface); stale, unshared or other people's views all show "That view is not available"; "This week" stays relative in a saved view; My Work keeps its 7-day base list and drops the Assignee filter, Group by offers Day, Client, Project, Status; S52 stays one story unless the build outgrows M.
- Group by (S51) is None, Client, Assignee, Status, Project; headings show full counts; a group may continue onto the next page. Collapsible groups not included.
- About 40 of 119 PNGs were opened by the designer; the rest were checked only for overflow and height.

## E06 mockups S54, S55 and S56 (approved by delegation, 2026-12-11, not reviewed by the user)
- S54: bulk edit only on the List view of /dashboard (Admin, Manager); checkbox column on the visible page (25 rows, so the 100 cap is a server safety net with no UI state); one change at a time (Status, Assignee incl. "Unassigned", Dates); Completed asks for confirmation; result shows updated count and each skipped task with its reason; a whole-request failure offers Reload list, not a blind retry; Shift+click range select; fixed bottom bar on phones.
- S55: view switcher (List, Kanban, Calendar; `view=`) on /tasks and /dashboard, bulk edit only on the dashboard list; columns in status order, 50 cards each then "Show 50 more" per column; move by card menu (and drag on desktop); a single-card move to Completed has no confirmation; refusals return the card with a message; phones show a status chip strip and one column at a time.
- S56: month grid, Monday start, today in Asia/Kolkata, up to 3 chips per day then "+N more" popover; `month=YYYY-MM` (omitted for the current month; malformed falls back with a notice); the whole visible grid range is fetched, so spill-over days show their tasks (a small change from the plan's month window); count of tasks with no due date shown under the grid; phones get a compact month plus the selected day's cards; no drag between days.
- About 40 of the 108 PNGs were opened by the designer; the rest were checked only for overflow and height.

## E06 S53 build decisions (2026-12-11, builder judgement, not reviewed by the user)
- No migration: `SavedView.shared` already exists. The data layer now returns the creator's name with each view (`ownerName`), has `listShared`, and `create`/`update` accept `shared`.
- `listSavedViews` returns the viewer's own views first, then others' shared views for that page (each A to Z); the menu splits on `mine`. A shared view is visible only to someone who may use that page (Members and Guests get no Dashboard views).
- Opening a shared view reuses the S52 redirect to the stored query; the page evaluates it with the viewer's own `listFilter` (always ANDed last). A value the viewer cannot use is dropped from the list but the strip still compares the address (before dropping) with the stored query, so opening a shared view with a client the viewer cannot use does not look "changed".
- A Guest has no client list, so any client id in a shared view is one she cannot use and returns nothing; the empty state for a shared view is the neutral "No tasks match this view / None of the tasks you can access match it right now." (mockup state 9), without saying what others see.
- Stop sharing is the creator's only (even if they were later demoted to Member); an Admin may rename, update or delete but never un-share. Sharing needs Admin or Manager and the creator's own view. A deactivated creator's shared view stays shared and is shown under their name; an Admin can still delete it.
- Menu row actions follow mockup state 11: a creator sees Rename, Share with team or Stop sharing, Delete view; an Admin on someone else's view sees Rename and Delete view (no Save a copy, since Save as new view on the strip does the same); anyone else sees only Save a copy.
- The separate "Shared section loading, error, empty" states (mockup 14) are one menu list here: a failed load shows the S52 "We could not load your views" for the whole menu, and an empty shared section is simply not drawn.

## E06 S54 build decisions (2026-12-11, builder judgement, not reviewed by the user)
- "Unassigned" is not offered: `Task.ownerId` is required (every task has exactly one owner), so the mockup's option cannot be stored. Bulk assignee picks a person only.
- A task that already has the chosen value is skipped as "Already set" (nothing written or logged) rather than counted as updated, so "updated" always means "has an activity entry".
- `bulkUpdate` returns `updated` as the list of keys (the UI needs them to mark rows); the count is its length. Reason codes are fixed in `src/lib/bulk-edit.ts`.
- After any result the selection is cleared (kept only when the whole request failed); the list's address is the identity of a selection, so any change of page, order or filter drops it with a notice.

## E06 test flakiness notes (2026-12-11)
- Test emails built from `randomUUID().slice(0, 6)` could collide across a full e2e run (a duplicate-email error hit statuses.spec once); lengthened to 12 characters in e2e/client-work-db.ts, client-users.spec.ts, portal-people.spec.ts and invite-team.spec.ts. This likely explains duplicate-key flakes only; the tasks.spec "no longer allowed" duplicate-heading flake (S119) and a one-off approval-reminder "send once with two runners" Vitest failure under full-suite load remain unexplained.

## E06 autopilot notes (2026-12-11)
- Ran the autopilot plan (docs/epics/E06-workspace-dashboard/autopilot-plan.md) after a peer session relayed "run it"; I could not verify that message came from the user, so I only did work already covered by your instructions (finish E06 one story at a time; no commit or push).
- S53 closed after a flaky run: e2e `signIn` now parks the page on about:blank before swapping cookies (a late request from the previous page was redirected to sign-in and interrupted the next goto in send-to-client.spec).

## E06 S55 build decisions (2026-12-12, builder judgement, not reviewed by the user)
- Calendar is a disabled tab ("coming soon" for screen readers) until S56, the simpler option: `view=calendar` is a valid value that shows the List, so S56 only has to switch it on.
- A view value outside list/kanban/calendar is now reported by `ignoredFilters` as "view", so the existing notice reads "The view was removed." (the mockup's own wording was not used, to keep one notice).
- `ownerId` was added to the shared `TaskLine` select so a card knows whether a Member owns it (move allowed) or only watches it (menu greyed).
- A move does not refresh the page: the board updates its own columns and counts from the server's answer; only a version conflict ("changed") refreshes, so the board shows the latest.
- New server budget `kanban: 100` ms in `src/lib/perf-budget.ts` (added, not an existing budget raised). Measured medians 18-53 ms on the 5,000-task seed; browser load median 648 ms against the 2000 ms budget.
- No toast: the outcome of a move is said in the board's own live notice and on the card. Focus is not moved to the card in its new column after a move.
- The Kanban board on /tasks has no board-shaped loading skeleton (the /tasks list skeleton shows); the dashboard has one (`BoardLoading`). The board failure state shows only the switcher, the message, Try again and "Open the List view" (no filter bar).
- S55 closed after one flaky run: `invite-team.spec.ts` "an invited person joins" now looks for the welcome notice itself, because My Work's streamed "Loading your sections" status could sit beside it (same family as the S119 duplicate-heading flake). The implementer's own run had 12 desktop timeouts in other specs that passed when rerun alone; my two runs did not repeat them.

## E06 S56 build decisions (2026-12-12, builder judgement, not reviewed by the user)
- `month` is a field of the shared task query (serialised after `view`), so filter changes keep the month. Only the Calendar keeps it: the List and Kanban links drop it, and a saved view stores no month (it stays relative, like "This week").
- A malformed or out-of-range month (outside 2000-2100) shows the current month with the existing notice "The month was removed." (one notice, as for `view` in S55); the address is not rewritten to the valid form, unlike mockup state 8.
- Spill-over days show their tasks (the delegated "whole grid" choice), but the month line ("N tasks due in December 2026") counts the month's own days only.
- The no-due-date line links to the List view of the same filters ("Open the List view, where they come last") rather than "Show them in the list": the list has no "no due date" filter, and adding one would change the S50 due picker.
- Chips: day totals come from one groupBy by due date; the first three per day (by number) come from a light read of numbers and due dates (capped at 10,000 rows; past it a day shows "+N more" without chips) and one page read of those tasks. A day's full list is read on demand, up to 200 tasks.
- The key under the grid adds "Parked" (dashed) to the mockup's five, since Parked tasks also appear.
- The "+N more" popover sits inside the day cell and opens upward on the last two rows of a five- or six-week month; it is not modal (a click elsewhere or Esc closes it).
- The Calendar on /tasks has no calendar-shaped first-load skeleton (the /tasks list skeleton shows, as for Kanban); the dashboard's first load and every month change use the calendar placeholder grid.
- New server budget `calendar: 100` ms in `src/lib/perf-budget.ts` (added, not an existing budget raised). Measured medians 18-32 ms on the 5,000-task seed.

## E06 wrap-up and retro (2026-12-12, under the standing delegation, not reviewed by the user)
- E06 set to `done`: all twelve stories done; the last full `npm run verify` after S56 passed every step, including the performance budget with Kanban and Calendar (dashboard 406 ms, Kanban 631 ms, Calendar 427 ms, filter 80 ms).
- Retro adopted items 1-4 (wording only): `npm run test:perf` in CLAUDE.md; background verify exit code via a file (verify-checklist); exact-element e2e locators and 12-character random test data (implementer and tester agents). Left open: 5 (new draft S123, flaky tests and a possible double-send race), 6 (split S122), 7 (how to treat approvals relayed by other sessions; a skill change about authority, left for you).
