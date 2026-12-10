---
id: S37
epic: E04
title: Approve, request changes, comment
status: done
ui: true
size: M
depends_on: [S36]
mockup: "docs/epics/E04-client-portal/mockups/S37-approval-decision.html"
---

## User story
As a client, I want to approve, request changes or comment, so that the team knows my decision.

## Acceptance criteria
- **Given** a pending approval **When** a client approves **Then** it closes with who and when, and the task moves to the workspace's post-approval status, which is Completed by default.
- **Given** "Request changes" without a comment **When** submitted **Then** it is rejected; with one, the task moves to Changes requested and the owner sees the note.
- **Given** a comment only **When** submitted **Then** the approval stays pending.
- **Given** an already decided or superseded version **When** a second decision arrives **Then** it is refused.
- **Given** a Member or Guest **When** deciding **Then** it is denied; an Admin or assigned Manager's decision is recorded under their name.
- **Given** an Admin **When** they choose a different post-approval status for the workspace **Then** later approvals move tasks to it, and a non-Admin cannot change the setting.

## Notes
User decision: client approval moves the task to Completed by default, configurable per workspace. The mockup must cover the Admin setting as well as the client actions.

## Test plan
- Unit: decision state machine, post-approval status setting and permissions.
- E2E (Playwright): one test per acceptance criterion.

## Progress
Implemented 2026-12-12 in one pass, portal decision and settings together (status left `in-progress`, not set to done).
- Schema: `workspaces.post_approval_status_id` (nullable, no foreign key; migration `20261212100000_post_approval_status`). Removal of the chosen status is refused by `removeStatus` under the workspace lock.
- Pure rules: `src/lib/approval-decision.ts` (note check, state machine `transition`, `postApprovalTarget`, `changesTarget`).
- Server: `settleApproval` and staff `decideApproval` in `src/server/work/client-approval.ts` (Admin, or a Manager of the client who does not own the task; Member, Guest and clients denied; recorded under the decider's name); portal `decidePortalApproval` (`write.ts`) and `getPortalDecision` (`read.ts`), both in `registry.ts` with probes; `setPostApprovalStatus` and `postApprovalId` in `status-settings.ts`; data `approvals.decide/find`, `workspace.update({ postApprovalStatusId })`. History words "approved version N (with a note)" and "requested changes on version N".
- UI: decision panel on `/portal/tasks/[id]` (`decision-panel.tsx`); the `decideApproval` action revalidates the portal layout so the nav badge updates on client-side navigation; Settings > Task statuses "After a client approves" section (`post-approval.tsx`), tag and lock on the chosen status.
- Tests: unit `tests/unit/approval-decision.test.ts`; integration `tests/integration/portal-decision.test.ts` plus probes in `portal-scope.test.ts`; e2e `e2e/portal-decision.spec.ts`.
- Deviations: the team's own decision has no screen (no mockup), only the function; state 6 and state 42 (load failures) are built but not exercised by e2e; withdrawn notice has no date (no settled-at column); "Sent by ... on 9 Dec" has no year or time; staff history does not add "(Acme Retail)" after the client's name.
- Fix loop 1 (visual review): the setting is a card (`.settingbox`) with select and Save side by side (full-width Save on mobile); the "Cannot be removed" reason is its own line; the refusal banner sits above the crumb; staff task page has the Client approval panel (Approved or Changes requested, who and company, when, note, Version decided, Sent by with year and time) and the "Moved to X after <Client> approved (the workspace setting)" line; staff History reads "The status changed from X to Y after client approval" (or "after the client asked for changes") and names the client's company after their name; portal "Sent by" has year and time (`sentAt`); superseded versions say "Replaced before anyone decided." Screenshots and e2e added for states 31, 32, 15, 16, 17, 20-23, 38, 43.
- Still deviating after fix loop 1: state 41 (the setting skeletons alone) is not done, because the Remove lock and the "After client approval" tag in the status list depend on the same stored value, so showing the list before it loads would offer Remove on the locked status; the whole page loads together. State 6 and state 42 (failed reads) are untested, as they need a failing server read. The withdrawn banner has no date (no settled-at column; the date lives only in team history, which the portal may not read). Mobile dialog button order already matches the mockup (`.dfoot` is column-reverse, primary on top, as in S11 and S36).
- Proposed split not needed: the story fit in one pass.

## Approval (2026-12-10)
Mockup approved by delegation, not reviewed by the user, with the choices in docs/DELEGATED-DECISIONS.md.

## Visual check (2026-12-10)
Passed after fix loop 1 (setting card layout and staff Client approval panel fixed). Accepted deviations: state 41 loads the setting with the page (a separate load would briefly show Remove enabled on the locked status); states 6 and 42 (failed reads) are built but untested; the withdrawn banner has no date (no settled-at column); staff history after request changes says "after the client asked for changes" not "after client decision".
