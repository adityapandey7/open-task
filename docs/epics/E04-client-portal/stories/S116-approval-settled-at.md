---
id: S116
epic: E04
title: Add a settled-at time to approvals so replaced and withdrawn requests show real dates
status: done
ui: false
size: S
depends_on: [S35, S36, S37]
mockup: ""
---

## User story
As a client or staff member, I want a request that was withdrawn or replaced to show when that happened, so that the record can be trusted.

## Acceptance criteria
- **Given** a pending approval request **When** it stops being pending for any reason (decided in the portal, by link or by the team, withdrawn, replaced by a newer version) **Then** `approvals.settled_at` holds when, written with the status change; a pending request has null, and the database refuses the two apart.
- **Given** requests settled before this story **When** the migration runs **Then** decided ones get their decision time and withdrawn or replaced ones the best evidence there is, and the migration says which of those are approximate.
- **Given** a withdrawn or replaced request **When** a staff or portal screen that dates it is opened **Then** the real date shows, in the existing wording and layout, with no new elements.

## Notes
- Migration `20261226100000_approval_settled_at`: column, backfill, a trigger that stamps a closing write that leaves the time out, and the check `approvals_settled_recorded`.
- The app writes `settled_at` itself in `approvals.decide` (equal to `decided_at`) and `approvals.withdraw`. The trigger is the net for any other path, as the one that revokes links is.
- No code path in the app replaces a request yet: sending is blocked while one waits, so "replaced" rows come only from data written directly. The column, trigger and screens are ready for it.
- Backfill order for withdrawn and replaced: the History entry of the withdrawal; the last revoked no-login link; the next request on the task; when the newer version was shared; when the request was sent.
- Screens: portal inbox (replaced date and the order of Decided), portal decision panel (withdrawn date, as in the S37 mockup), staff Client approval panel (withdrawn and replaced day).
- Not added, because each would be a new element: the S37 mockup's second line under "Request withdrawn" in the portal's version list, and dates on the "Superseded" tags in the staff and portal version lists.

## Test plan
- Unit: `tests/unit/portal-approvals.test.ts` (withdrawn and replaced dates).
- Integration: `tests/integration/approval-settled-at.test.ts` (every path, the check, the trigger, the migration over old rows); dates on the screens in `portal-scope`, `portal-decision` and `approval-reminder`.
- E2E (Playwright): `portal-approvals`, `portal-decision` and `approval-reminder` specs updated.
