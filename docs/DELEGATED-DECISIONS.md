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

## E07 plan (2026-12-12): approach A, defaults and S124 chosen by the user in chat; plan approved by the user. Mockups for S58-S62 will be recorded here as they are decided.

## E07 S124 build decisions (2026-12-12, builder judgement, not reviewed by the user)
- `Notification` is a plain tenant model, not `appendOnly`, because `readAt` must be updatable (S58). Events are a database enum (`ASSIGNED`, `MENTIONED`, `APPROVAL_DECIDED`, `OVERDUE_OWNER`, `OVERDUE_MANAGER`); a later new kind needs a migration. `actorId` is nullable for scheduled events. The once-only unique index is (workspace, recipient, `dedupeKey`), because `decision:<approval>` does not name the recipient.
- `notify(tx, event)` takes the caller's transaction and the caller supplies `keyFor(recipient)`, `now` and the actor. It reads the task's owner and client, its watchers and the client's Managers, and applies the role table's `task.view` for each candidate after the caller's own writes. People who are not in the workspace are dropped silently. The result lists who was skipped and why (own action, client, deactivated, cannot see the task); a repeat reports the same recipients with `stored: 0`.
- Tick scheduling (coarser than the plan's per-task wording, escalation per task and stage is left to S62): from 08:00 Asia/Kolkata the tick schedules one `notify.digest` job per active non-Client person per local day (`notify.digest:<ws>:<membership>:<date>`) and one workspace-level `notify.escalation` check per day. `notify.digest` and `notify.escalation` handlers are no-op stubs, so a day's jobs scheduled before S61 or S62 ship end as DONE and are not replayed. The tick re-enqueues itself under `notify.tick:<ws>:<minute>` and prunes its own finished jobs after one day.
- The first tick comes from `seedNotifyTicks`, called by `POST /api/jobs/run` (and the dev poller) before it runs jobs. It enqueues the current minute's tick for every workspace, so it also restarts a chain that ran out of attempts. It runs even for an e2e run limited by `x-test-job-prefix` (it only creates rows).
- The tick code lives in `src/server/jobs/notify-tick.ts`, not `src/server/notify/`, because the lint boundary lets only `src/server/{data,identity,email,whatsapp,jobs}` use the unscoped database client. Added `enqueueJobs` (batch, skip duplicates) to the runner for it.
- Known limit: `runDueJobs` claims at most 50 jobs per call, and the tick adds one job per workspace per minute plus the day's digest jobs, so a deployment with many workspaces may run ticks late until the limit or the cadence is revisited (not done here).
- The "client's Manager else Admin" rule is `escalationTargets` in `src/lib/escalation-target.ts` (pure), with `resolveEscalationTargets(data, clientId)` in `src/server/notify`. `approval-reminder.ts` uses it for the alert and for the staff Reminder block; its behaviour is unchanged.
- Visibility is checked with the role table directly (`can(role, "task.view", facts)`), not through `findVisibleTask`, because that needs an actor and a task number and would repeat the reads.

## E07 mockups S58 and S59 (2026-12-12): approved by the user in chat. Design questions answered by the user: use all recommendations
Guests get the bell (Clients do not); default channels in-app and email with WhatsApp off until opted in; escalation not configurable in MVP; S58's settings link points to /profile#notifications and S59 builds the target; S60 rewrites the "Nothing is sent to staff on WhatsApp yet" text; opening a row marks it read (full list has per-row Mark as read); no All/Unread filter; digest keeps the WhatsApp box and S61 decides; the access-lost notice says "ask an Admin or Manager" (confirm in S58 build that this matches who can grant access).

## E07 S58 build decisions (2026-12-12, builder judgement, not reviewed by the user)
- Bell count: the layout passes the first count; a client context refreshes it on navigation and window focus through server actions (layouts do not re-run on client moves). No polling. A failed count shows no badge and no error.
- Opening a row is an onClick plus server action (marks read, re-checks access, then navigates), not a GET that changes state. The row's href is the real task address as a fallback; a locked row is a button.
- Unread is counted up to 100 and shown as 99+; the list shows "More than 99 unread".
- Access-lost wording "ask an Admin or Manager" checked against the role table: Admin (all clients) and Manager (assigned clients) hold task.assign and task.editWatchersTags, so it is accurate. A locked row sends nothing about the task, client or person.
- An Internal-comment mention is only stored for people who hold comment.viewInternal. A Guest sees no client name.
- Mention quote is cut at 300 characters; times are worded on the server in the workspace zone (Asia/Kolkata).
- OVERDUE_* events render with a generic "flagged as overdue" fallback until S62 words them.
- A Client who opens /notifications is redirected to /portal by the shared viewer check (the mockup says "page not found"): deviation, kept because it matches every other staff page.
- Changes to existing tests: S124's notifications.test.ts clears the inbox after creating its task, since creating a task for an owner now notifies.

## E07 mockups S60, S61, S62 (2026-12-12): approved by the user in chat. All 13 design questions answered: use all recommendations
"Waiting on you" in the digest = a Manager's tasks under review for assigned clients (My Work "To review"); a Member's digest is due today and overdue. WhatsApp digest kept, off by default, counts and link only. 10 lines per section then "and N more". No hint about tasks the person can no longer see. Digest and owner alert stay separate messages. Overdue alerts are not configurable in MVP (email and in-app always, WhatsApp only with consent). When the owner is also the client's Manager, stage 2 goes to the Admins; with no owner, the owner alert is skipped and the manager alert says nobody is assigned. Re-dating to another past date starts a new cycle. Comment text quoted up to 200 characters in email only, never WhatsApp; WhatsApp title cut at 60 characters at a word break, subject title at 70; the sender is never told who was not notified. The six new WhatsApp templates (task_assigned, task_mentioned, approval_decided, daily_digest, overdue_owner, overdue_manager) go in the E11 approval pack; E07 uses fakes only.

## E07 S58 closure (2026-12-14)
Workspace transactions now wait up to 10 s for a database connection (`maxWait` in `src/server/data/index.ts`): 40 task creates at once failed with Prisma P2028 once creates also wrote notifications. Visual QA minor gaps moved to draft S125.

## E07 S59 build decisions (2026-12-14, builder judgement, not reviewed by the user)
- With the in-app choice off, the `Notification` row is still stored, with a new column `in_app = false` (added in M2), and the inbox never shows, counts or marks it. This keeps one once-only record for the email and WhatsApp sends of S60/S61. `in_app` is fixed when the row is stored, so changing a choice never alters what is already in the bell. S60/S61 must not treat a stored row as "shown in the app".
- S60/S61 call `resolveChannels(data, membershipIds, event)`; its WhatsApp answer is only the person's choice, so the sender must still check number and opt-in at delivery. Overdue events answer all channels on (they are not a choice; S62).
- Only choices that differ from the start are stored; a save replaces all of the person's rows under a lock on their membership. The events a person can choose have their own database enum (`NotificationPreferenceEvent`, including the digest), separate from `NotificationEvent`.
- WhatsApp ticks made while WhatsApp was on stay ticked (disabled) after it is turned off. "Restore starting settings" clears them too, as they are part of the start.
- Saving the phone panel updates the notification panel on the same page without a reload (a small client context; the portal is unaffected).
- While saving, Save is greyed by the app's existing `.btn[aria-disabled]` rule, as the phone form's Save and the mockup PNG are.
- The loading placeholder also carries the `#notifications` anchor, and the loaded panel scrolls to itself when the address asks for it.
- The page-level loading screen's lead text was left as S40 had it (it is shared with the portal).
- Changes to existing tests: `e2e/profile.spec.ts` now names the phone form (`form#phone-whatsapp`) and expects the third staff heading; the tenant-guard, portal-scope, isolation and database table lists gained the new model.

## E07 S60 build decisions (2026-12-17, builder judgement, not reviewed by the user)
- Delivery is a job, not an in-process call after the commit. `notify` queues the email and WhatsApp outbox rows and one `notify.deliver` job (key `notify.deliver:<workspace>:<notification id>`, due now) in the same transaction as the `Notification` row, only for the rows that call really stored (`createManyAndReturn` with skip-duplicates), so a repeat or a second runner queues nothing. The job runs on the every-minute scheduler, so an instant message goes out within about a minute, not within the request. Reason: five call sites (create, update, split, comment, decision) run inside other transactions, and a post-commit hook there would need every caller changed. A quicker path (an after-commit kick that calls the same handler) can be added later; the claim on the outbox row makes it safe.
- Delivery checks again, as of delivery: person still in the workspace, not deactivated, not a Client, and `task.view` (plus `comment.viewInternal` for a mention in an Internal comment) from the role table. If not, both rows end SKIPPED and nothing is sent. WhatsApp consent is checked by the existing sender; consent withdrawn after queuing ends SKIPPED ("No consent at delivery").
- New migration `20261217100000_email_skipped`: `EmailStatus.SKIPPED`, because an email for a deactivated person or one who lost access had no way to end other than FAILED (which retries). `skipEmail` and `skipWhatsApp` end a PENDING or FAILED row without sending.
- WhatsApp is queued only when the person ticked it for the event AND has a number and an opt-in now; no WhatsApp row exists for anyone else (nothing to log, as in S46). Email is queued when ticked. The in-app choice has no bearing on either.
- Email is plain text (the outbox holds text), laid out like the mockup: greeting, one line, the Task, Client, Due and Assigned by rows, the task address, the sign-in note, and the reason with the profile settings address. No private link. A task with no client has no Client row in email and "Internal" in WhatsApp; no due date reads "No due date" (email) and "no due date" (WhatsApp `due` slot, which carries its own "due " prefix, e.g. "due Fri 18 Dec").
- Subject title is cut at a word break so that the title part, ellipsis included, is at most 70 characters; WhatsApp title likewise at 60. A comment or note is quoted in email as one line, first 200 characters then an ellipsis, only for a mention and for "asked for changes"; never in WhatsApp. The quote of an approval with a note is not sent for "approved".
- WhatsApp slots: `task_assigned` (name, actor, key, title, client, due, link), `task_mentioned` (name, actor, key, title, client, link), `approval_decided` (name, decider, company, outcome, key, title, link). `outcome` is "approved" or "asked for changes". When a team member decides for the client, `company` reads "for Acme Retail" and the subject "Priya Sharma (for Acme Retail) approved:"; a client user reads "Meera Kapoor (Acme Retail)".
- Staff profile text names the workspace ("If you turn this on, Brightlane Studio will send..."), so `ProfilePage` and `ProfileForm` take a `workspace` prop (the portal passes its workspace name too; its own text is unchanged).
- Bulk edit and quick add were not hooked by S58 (bulk goes through `applyFields`, so it is covered; quick add was not changed here).
- Changes to existing tests: `notifyMentioned` now needs the comment `body` (two calls in `notification-inbox.test.ts`); `portal-scope.test.ts` lists the three new `src/server/notify` exports; `whatsapp-provider.test.ts` lists five templates; `e2e/profile.spec.ts` expects the new staff text.

## E07 S61 build decisions (2026-12-17, builder judgement, not reviewed by the user)
- No in-app (bell) digest entry. The mockup shows one, but a `Notification` row needs a task and its event is a database enum, so it would need a migration (nullable task, a `DAILY_DIGEST` kind) and a new row layout in S58's list. Left out of S61 as outside the brief; email and WhatsApp are built. Open for a follow-up (S125 or a new story). The digest's in-app preference choice therefore has no effect.
- Once-only record: the delivery job `notify.digest-send`, dedupe key `digest:<membership>:<IST date>` (the membership id is unique across workspaces). `outbox.job` now returns whether it created the job; the digest writes its outbox rows and that job in one transaction and rolls the rows back if the job already existed. So an empty day writes nothing, a repeat or two runners queue one set, and a channel-less person (digest email off, no WhatsApp) leaves no record.
- Built from My Work's own queries (`getMyWork`, `getWorkSection("review")`) run as the recipient, so the permitted-task filter is the one My Work uses. Due today and overdue are My Work's Today bucket split by overdue days. "Waiting on you" is My Work's To review, which exists for Managers and also Admins (every client), so an Admin gets the section too. A Member and a Guest get due today and overdue only.
- Each section reads at most 200 rows (My Work's limit), so a total never shows above 200.
- Mockup deviations: the lines do not say "under review since <date>" (My Work's rows do not carry it); they say "<owner> · under review". The email is plain text (the outbox holds text), headings and lines laid out like the mockup. The "and N more" line carries the My Work address; there is no section anchor.
- A digest job only builds its own morning: a `notify.digest` job that runs on a later local day than its payload day ends without sending. The list is built when the job runs and not rebuilt at delivery; delivery re-checks only that the person is still here, active and not a Client (and the WhatsApp sender re-checks consent). A task lost between the build and the send, within the minute before the send job runs, is therefore still listed (the mockup's fourth case is narrowed to this).
- WhatsApp is queued only for someone who ticked it, has a number and an opt-in now; the template `daily_digest` has slots name, date, due, overdue, waiting, link and carries counts only. It is added to `WHATSAPP_TEMPLATES` (E11 approval pack, as for the other five).
- The stub `notifyDigestHandler` moved out of `notify-tick.ts` to `src/server/notify/digest.ts`. Day jobs that ended as no-op stubs before this story are not replayed.
- Changes to existing tests: `whatsapp-provider.test.ts` lists six templates; `portal-scope.test.ts` lists the three new `src/server/notify` exports.

## E07 S62 build decisions (2026-12-17, builder judgement, not reviewed by the user)
- The day's check does the work itself: the workspace-level `notify.escalation` job (one per day, from S124) pages through the open overdue tasks (200 at a time, by task number) and handles each in its own transaction, which first re-reads the task. No per-task jobs were added (the plan's wording) because they would add a second job layer and run into the 50-jobs-per-run limit. One task failing does not stop the rest; the job then fails and is retried, and a retry is idempotent.
- Stages: owner when the task is overdue (due before the workspace's today), manager when overdue 2 or more calendar days. A task that is already 2 or more days overdue the first time it is seen gets both in the same run, owner first. There is no migration: the once-only record is `Notification.dedupeKey` (`escalate:owner|mgr:<task>:<due date>`), unique per recipient.
- Once-only for the manager stage is per due date for the whole group, not per recipient: if any row with the manager key exists, stage 2 does nothing, so a Manager assigned later is not told on a later day. The owner stage is per recipient, so a task given to a new owner while still overdue alerts the new owner once.
- The owner is never a stage-2 recipient (`stageTwoTargets`): other Managers of the client still get it; if the owner was the client's only active Manager the Admins do; if the Admins are only the owner, nobody. A deactivated owner counts as nobody assigned (task.owner is required in the schema, so "no owner" can only mean this), which is what the manager alert says ("Nobody is assigned to it."); the owner alert is then skipped by the pipeline's deactivated rule.
- The owner alert's last paragraph names who is told next (the Manager's name, or the Admins) and the Saturday-style date; if that day is today or past ("created already overdue"), it says "will be told as well". When nobody would be told it says nothing.
- Subject wording: `[#T-233] Overdue: <title>` and `[#T-233] Still overdue after N days: <title>` where N is the real days overdue (2 when the check runs on time). The same N is in the lead, the WhatsApp `days` slot and the bell.
- WhatsApp slots: `overdue_owner` (name, key, title, client, due, link; `due` is "Thu 10 Dec", no "due " prefix) and `overdue_manager` (name, key, title, client, owner, days, link; `owner` is "owned by Neha Iyer" or "which nobody owns"). Both added to `WHATSAPP_TEMPLATES` and the E11 approval pack.
- Messages go through the existing `notify` core and `queueInstant` (new detail kinds `overdueOwner` and `overdueManager`) and the `notify.deliver` job, so delivery re-checks that the person is active, not a Client and can still see the task, and the WhatsApp sender checks consent. Email and in-app are always on (the S59 resolver answers all channels on for the two events); WhatsApp is queued only for someone with a number and an opt-in at that moment.
- Bell wording from the mockup: the owner row "T-233 <title> is overdue", the manager row "T-233 <title> is still overdue after 2 days. Owner: Neha Iyer" (or "Nobody is assigned"), meta "Client · was due Thu 10 Dec · <when>", warning icon for the owner and the flag icon for the manager. The due date is read from the once-only key; the owner name is the task's current owner. The generic "flagged as overdue" fallback is gone. The mockup's "System alert: no actor" subtitle is not built (the panel subtitle stays "N unread").
- The /notifications page lead ("Assignments, mentions and approval decisions on your work.") was not changed; it does not mention overdue alerts.
- Not covered by a test: the re-read of the task inside the transaction, as a race (a task completed between the list and the action); the Done, Parked and re-dated cases are covered through the list. First run on an existing workspace alerts every task already overdue (and, for those 2 or more days late, their Managers) once.
- Changes to existing tests: `whatsapp-provider.test.ts` lists eight templates; `portal-scope.test.ts` lists the two new `src/server/notify` exports (`notifyEscalationHandler`, `resolveStageTwoTargets`); `notification-view.test.ts` gained the overdue kinds and wording.

## E07 S61 closure (2026-12-17, decided under the standing delegation, not reviewed by the user)
S61 closed as done with two mockup items not built (digest bell entry, "under review since" date); both moved to draft S125. Acceptance criteria are met (email and WhatsApp digest, empty day sends nothing, permitted tasks only). The in-app choice for the digest does nothing until S125 covers it.

## E07 wrap-up (2026-12-17, decided under the standing delegation, not reviewed by the user)
Final `npm run verify` exited 0 (Vitest 2301, Playwright 1072 passed and 4 skipped, performance budget 7 + 5 passed). Two earlier verify runs failed: the first on database timeouts in 11 integration files that passed when re-run alone (cause not found); the second on one mobile loading-state test in `e2e/invite-team.spec.ts`, a race between the menu opening and the link prefetch. Fixed by waiting for the network to settle before the click (test-only change; 30/30 repeat). Epic closed as done. S125 stays draft with the S58 and S61 gaps.
