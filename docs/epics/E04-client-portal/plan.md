# Plan — E04 Client portal

Approved by the user on 2026-12-09 (approach A, approval design, visibility defaults, story order).

## Decision
Approach A: a separate `(portal)` route group at `/portal/...` with its own layout and a server read layer `src/server/portal/` that returns whitelisted fields only. Clients opening staff URLs are redirected to `/portal`; non-clients opening `/portal` go to `/home`. Rejected: B (client branches in every internal query), C (database-level isolation; deferred).

## Decisions approved
- Scope: nullable `Membership.clientId` (composite FK to the client company; DB check: CLIENT needs it, others must not have it); `Invitation.clientId`; invitation role check allows CLIENT.
- Approval: new tenant model `Approval` (PENDING, APPROVED, CHANGES_REQUESTED, SUPERSEDED; deliverable version; requester, decider, times, note; `decidedVia` PORTAL now, TOKEN in E05; at most one PENDING per task). Created in S34 (not S35) because version history shows decisions.
- Third status role `CLIENT_REVIEW` (default "Waiting for client", shown to clients as "Awaiting your approval"); separate from the internal REVIEW role. At least one status keeps each role.
- Approve moves the task to a workspace setting `postApprovalStatusId` (null = first Completed-category status; any status may be chosen). Request changes moves it to the CHANGES-role status and posts the note as a shared comment.
- A pending approval blocks staff from moving the task to a Completed-category status unless an Admin overrides (which marks the approval superseded).
- Admin or assigned Manager (not the task owner Member/Guest) may send to client. Managers may not decide on tasks they own.
- Deactivate and reactivate client users (Admin, assigned Manager) in S30.
- Deliverable versions append (no overwrite); staff cannot remove a shared version.
- No client email until E05; one email belongs to one client company only.

## Order
S30 -> S31 -> S34 -> S33 -> S32 -> S35 -> S36 -> S37 -> S38 -> S39. Mockups for UI stories are prepared in parallel while earlier stories are built; mockup approval by delegation.

## Per story (short)
- S30: migrations (Membership.clientId, Invitation.clientId, role check); `inviteClientUser`; `completeInvitation` carries clientId; invite and sign-in land clients on `/portal`; `(portal)` layout `requirePortalViewer`; `(app)` redirects clients; client users section on the client page with invite, deactivate, reactivate.
- S31: `portal/scope.ts` (`clientScope`), `findVisibleTask` and `holdVisibleTask` set `ownCompany` and `sharedWithClient`; DTO serialisers; registry plus tests; every staff work function denies a CLIENT actor.
- S34: `Deliverable` versions (drop the one-per-task unique, add version, retired marker); `Approval` table (migration only plus seed helpers); history wording.
- S33: portal projects, task view, shared comments (matrix change: CLIENT may post comments, forced SHARED).
- S32: client users invite colleagues (forced into their own company).
- S35: `sendToClient` (new `approval.send`), CLIENT_REVIEW role migration.
- S36: approvals inbox, portal file route (nosniff, scoped), previews.
- S37: `decideApproval`, post-approval status setting in S23 settings.
- S38: portal home (counts; "completed this month" dated by status-change time in `WORKSPACE_TZ`).
- S39: portal activity from a whitelist of events, starting at first sharing.

## Tests
Unit: permission matrix cells for CLIENT, DTO whitelist snapshots, decision state machine, version numbering. Integration (S31 suite): two workspaces x two clients with Internal and Shared records; every portal function and every staff function probed as a client from another client, another workspace and with guessed ids; registry test that every portal export has a probe and every portal page/route requires a client actor. E2E: one per criterion. RETRO adopted items apply (scoped locators, whole e2e suite before reporting, check every mockup state, exit codes).
