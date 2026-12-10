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
