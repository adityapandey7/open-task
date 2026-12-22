---
id: S93
epic: E11
title: Personal data requests and erasure
status: done
ui: true
size: M
depends_on: [S82, S91, S92]
mockup: "docs/epics/E11-launch-readiness/mockups/S93-data-requests.html"
---

## User story
As an Admin, I want to fulfil access and erasure requests, so that we respect people's data rights.

## Acceptance criteria
- **Given** a person's request **When** an Admin runs access **Then** that person's data is exported.
- **Given** erasure **When** confirmed **Then** personal details are removed or anonymised while task history stays consistent.
- **Given** a non-Admin **When** attempting either **Then** it is denied.

## Notes
Retention periods and erasure rules (including stored email text and backups) are open questions.

## Implementation notes (S93 build)
- **E10 email text is pending until E10 merges.** Erasure runs a registry of erasers (`registerEraser` in `src/server/work/data-requests.ts`, plan D1). E10 registers one for stored inbound email text; until then the done page says "Stored inbound email text is added to this list when email capture is switched on". Nothing is registered yet.
- **ConsentRecord is append-only and is never erased or altered by an erasure.** It is the evidence of what the person accepted or withdrew. It holds a user id only, and the access copy includes it.
- **Activity log and comments.** The activity-log trigger (migration `20261221300000_data_requests`) allows an update only inside an erasure transaction (`opentask.erasure = 'on'`), only of `old_value`/`new_value`, and only to `[Removed on request]`; DELETE and TRUNCATE stay refused. Comments have no database trigger; the tenant guard still refuses updates and erasure bypasses it through the identity store in one Serializable transaction.
- **Last Admin versus yourself.** An Admin who asks is always an active Admin, so "last active Admin" can only be the subject when the asker is that sole Admin (or in a race). The last-admin message is checked first, then the self message, so a sole Admin who selects themself sees the last-admin refusal and an Admin in a workspace with other Admins sees the self refusal. Both are shown on the start screen and enforced again inside the erasure transaction.
- **Deviations from the mockup:** copy uses "they/their" and omits "avatar" (the app has no avatars); the "kept" bullet reads "N tasks and M history entries" instead of one summed number; times are UTC; an erasure that is running shows plain busy text rather than steps; the expired access-copy state is added (not in the mockup); the backups sentence has no number (S95).

## Visual QA (2026-12-21)
`visual-qa` opened all 34 built and 30 mockup images: no blockers, nits only. Gaps it could not verify: the `history` capture has one row, so the multi-status list (Preparing, Failed, Done, Expired) is not compared to the mockup; `progress-access` was captured at 0 percent with the badge "In progress" (mockup: 40 percent, "Preparing"); the not-found state keeps the stale typed value and says "Continue to erasure". Report: `docs/epics/E11-launch-readiness/visual-qa-S93.md`. Console errors were not checked.

## Test plan
- Unit: anonymisation across records.
- E2E (Playwright): one test per acceptance criterion.
