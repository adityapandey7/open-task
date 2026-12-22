---
id: S104
epic: E01
title: Tidy invite races and People dialog edge cases
status: done
ui: true
size: S
depends_on: [S11]
mockup: "docs/epics/E01-team-access/mockups/S104-people-dialog-edges.html"
---

## User story
As an Admin, I want the People page to tell me when something changed under me, and to keep my place when a step fails, so that I always know what happened.

## Acceptance criteria
- **Given** a dialog on People whose step fails **When** the message appears **Then** keyboard focus is back on the control that had it before (the pressed button), with a visible ring, and Enter tries again.
- **Given** the Change role dialog is open and the person is deactivated meanwhile **When** Save role is pressed **Then** the dialog stays and says "Nothing changed. [Name] was deactivated while this was open. Reactivate them first, then change their role.", with Close as the only button.
- **Given** the person's data was erased meanwhile **When** Change role or Reactivate is confirmed **Then** the dialog says "Nothing changed. [Name] is no longer in this workspace." and nothing is written.
- **Given** the button that opened a dialog is gone when the dialog closes **When** it closes **Then** focus goes to the page area (the "Skip to content" target), not to nowhere.
- **Given** an invitation was cancelled meanwhile **When** Resend is pressed **Then** the page says "The invitation to [email] was cancelled. No email was sent. Use Invite someone to send a new one."
- **Given** an Admin invites an address while its owner is accepting an earlier invitation **When** both finish **Then** there is one membership and no pending invitation, and the Admin is told the person is already in the workspace. (No UI.)
- **Given** two sign-in requests at the same moment for an address that is only invited **When** the emails go out **Then** no email holds a link that was already replaced. (No UI.)

## Notes
- What the code does today: in `dialogs.tsx` only Change role is silent (`not-found` closes it). Deactivate on someone already deactivated, Reactivate on someone already active and Cancel on a cancelled invitation all report the result that is really stored, so they are not drawn. Resend is silent for `gone`.
- "Removed" can only mean erased (S93): no feature deletes a membership. An erased person stays listed as "Erased person" under Deactivated, and the server lets an Admin reactivate them, saying they "can sign in again". That is wrong, and an erased Admin made active again would count for the last-Admin check.
- `MembershipOutcome` needs to tell "deactivated" from "not found".
- Focus: the pressed button is disabled while waiting, which drops focus. `Modal` knows `busy`, so it can remember the focused control and give focus back when `busy` ends and focus is not already in the dialog. That also fixes the client, status and client-user dialogs that use `Modal`. A field error still takes focus first.
- Race 1 is in `inviteMember` (`src/server/auth/team.ts`): an acceptance between the member check and the invitation check looks like "accepted, no longer a member", so the record is deleted and a new invitation is made. Race 2 is in `resendPendingInvitations` (`src/server/auth/invites.ts`): both requests renew the token and both send.
- Not included: the Deactivate and Reactivate dialogs for client users on a client's page also close silently (`client-users-dialogs.tsx`), on purpose according to the comment there.
- Not drawn, unchanged: the People list, its loading, empty and failed states, and the success messages (S11 mockup).

### Open questions (recommended answer first)
- Where does focus go after a failure? Recommended: the button that was pressed. The other choices are the safe button, or the message.
- Is a message inside the dialog right, or should it close with a message above the list (as Cancel does for "has already joined")? Recommended: inside, because the top of a long list may be out of view.
- Refuse to reactivate an erased person in this story? Recommended: yes, it is one check and the same message.
- Another Admin changed the same person's role meanwhile: today the last save wins. Recommended: leave it.

## Test plan
- Unit: none beyond the outcome type.
- Integration: role change on a deactivated and on an erased person; reactivating an erased person; both invite races, run at the same moment (`tests/integration/team-races.test.ts`).
- E2E (Playwright): one test per UI criterion, both widths, with the keyboard; the failed step by a blocked request, the change meanwhile through the database.
