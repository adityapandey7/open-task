# Plan — E05 Remote approvals

Status: approved by the user on 2026-12-10 (approach A, link expiry 14 days with forwarding risk accepted, one reminder, assumptions confirmed).

## Decision
Approach A: new tables for approval-link tokens, scheduled jobs and a WhatsApp outbox, mirroring the existing email adapter and outbox. Rejected: B (columns only, scan-on-request reminders; every later epic would rebuild the runner) and C (link opens a short portal session; a leaked link would expose the whole company's portal).

## Decisions chosen by the user (2026-12-10)
- Approval link lasts 14 days, until decided, withdrawn, superseded or revoked. The user accepts the forwarding risk: whoever holds the link can decide as that client user; the decision is recorded under the recipient's name and marked "by link".
- One reminder, 2 days (48 hours) after the request, then stop. The 2 days is a constant in `src/lib`, not a setting.
- Assumptions confirmed: "account manager" = the client's assigned Managers (active), else the Admin(s); requests and reminders are transactional messages outside E07's instant notifications; approvals decided by link count toward the "70% approvals in portal" target (stated in the epic file).

## Design (recommended by the planner; the user chose approach A, these follow from it)
- **Token** (S43): new `ApprovalLinkToken` row per (approval, recipient membership, message): `tokenHash`, `approvalId`, `membershipId`, `workspaceId`, `expiresAt`, `usedAt`, `revokedAt`, `createdAt`. Token is 32 random bytes in hex, stored as SHA-256(token + `APPROVAL_LINK_SECRET`, falling back to `AUTH_SECRET`). Token goes in the URL path, never a query string.
- **Scope**: a token resolves to {workspace, approval, membership} only. It never creates a session or cookie. The decision page reads through a new whitelisted portal-style read that takes the token and returns one deliverable and minimal task fields; registered in `src/server/portal/registry.ts` with probes.
- **Use rule**: reusable until decided or revoked; not single-use on view (mail scanners and previews). GET changes nothing; a server action POST decides. Validity is re-checked at view and decide time: approval PENDING, not superseded or withdrawn, recipient not deactivated, not expired, not revoked. `usedAt` is set on decision. Revoke all tokens for an approval on decide, withdraw and supersede. After a decision a valid token shows a read-only "Already decided" page. Unknown, expired and revoked tokens get an identical response.
- **Deciding**: calls `settleApproval` with a synthetic CLIENT `WorkActor` built from the membership; `decidedVia: "TOKEN"` (parameterise the hard-coded `"PORTAL"` in `src/server/data/index.ts`); first decision wins through the existing state machine.
- **Forwarding mitigations**: page says "You are deciding as <name> (<company>)"; `Referrer-Policy: no-referrer`, `noindex`; staff Client approval panel shows "by link". Known risk (S96): the outbox stores link tokens in plain text in the email body; mitigated by revoking at decision and the 14-day limit; an outbox purge is a follow-up.
- **Phone and consent** (S40): nullable columns on `User`: `phone` (E.164), `whatsappOptInAt`, `whatsappOptOutAt`; DB check that opt-in needs a phone. One pure function `mayWhatsApp(user)`; the gate lives inside the sender. Only the person edits their own consent (no Admin sets another user's). Validator in `src/lib` beside `email-address` (India 10-digit defaults to +91, any E.164). Phone is never in a client-facing DTO other than the person's own (add to the S31 whitelist tests). A "My profile" surface is needed for staff (no page for the person themselves exists); the portal gets a matching spot. One mockup sheet with both frames.
- **WhatsApp adapter** (S41): `src/server/whatsapp/` mirroring email: `WhatsAppProvider.send({to, template, params})`, `FakeWhatsAppProvider` (`sent[]`, `failWith`, `recover`), `createWhatsAppProvider(WHATSAPP_PROVIDER ?? "fake")`, `OutboundWhatsApp` outbox with the same conditional-UPDATE claim and `retryWhatsApp`. Template-based from day one (`approval_request`, `approval_reminder`) so S98 is a provider swap. `sendWhatsApp` takes a user/membership id, resolves the number itself and applies the consent gate; it returns "skipped-no-consent" and writes no outbox row.
- **Job runner** (S45): `ScheduledJob` table (`kind`, unique `dedupeKey`, `payload`, `runAt`, `status` PENDING/RUNNING/DONE/FAILED, `attempts`, `leaseUntil`, `lastError`, nullable `workspaceId`). `runDueJobs({ now, handlers, db })` claims by conditional UPDATE (PENDING and due, or RUNNING with expired lease), injectable clock, retry with backoff to 5 attempts then FAILED, never throws to its caller. Handlers write their side effects and a marker in one transaction so a crash between send and mark-done cannot resend. Invoked by `POST /api/jobs/run` with a `CRON_SECRET` bearer header (production trigger documented in README and `.env.example`, not built); optional dev loop via `JOBS_POLL_MS` in `instrumentation.ts`, off by default. A tested `nextRunAt(zone, rule, from)` helper in `src/lib/dates` gives S45's workspace time zone criterion its evidence.
- **Test clock** (also RETRO E04 #5 direction): production-build e2e needs a controllable "now" for the runner and for forcing failures; use one mechanism honoured only when an e2e flag is set, decided in S45 and reused in S46.
- **Request message** (S42): `sendToClient` enqueues the outbox rows and the reminder job in its transaction, and delivery happens after commit (a rolled-back send must not email the client). Token minting happens in that single place. Client messages carry no internal data.
- **Reminder** (S46): handler re-checks at run time that the approval is PENDING, the task is still shared with that client, and the recipient is active; mints a fresh token per recipient; emails every active client user of the company (plus WhatsApp if opted in); alerts the account managers by email only (no token in that alert) and logs it in the task activity.

## Order
S45 → S43 → S40 → S41 → S42 → S44 → S46.
`depends_on` changes to make in the story files: S41 adds S40 (consent gate); S42 adds S43 and S45 (it carries a real link and enqueues the reminder).

## Per story (short)
- S45: `ScheduledJob` migration, runner, route, `nextRunAt`, test-clock mechanism, README and env notes. Unit and integration tests for claim, lease expiry, retry cap, idempotent re-run, no duplicate under concurrent runners.
- S43: `ApprovalLinkToken` migration, mint/resolve/revoke, hashing, `decidedVia` parameterised, revoke hooks in `settleApproval`, withdraw and supersede; unit and integration tests including deactivated recipient, expired, revoked, other approval, other workspace.
- S40: user columns and check, validator, consent gate, self-service edit on a staff "My profile" and a portal spot (mockup first); DTO whitelist tests.
- S41: adapter, fake provider, outbox, consent-gated sender, contract tests including failed and retry.
- S42: send email and (opted-in) WhatsApp from `sendToClient` after commit, with token links; no internal data; staff sees what was sent.
- S44: no-login decision page at `/approve/<token>`: GET has no side effects (unit test on the loader plus an e2e that GETs twice then decides once), identical invalid-link responses, "Already decided" page, deactivated recipient refused.
- S46: reminder handler and manager alert as above; stops on decide, withdraw, supersede, deactivation.

## Tests
Unit: token hashing and rules, consent gate, phone validator, runner claim/lease/retry, `nextRunAt`. Integration: runner against the real database with a fake clock (no duplicate reminders under retry or concurrent runners), token scope across two workspaces and two clients, phone never leaves the owner's own DTO. E2E: one per acceptance criterion; use the test clock instead of waiting; whole suite run before reporting. RETRO adopted items apply (scoped locators, whole e2e suite, every mockup state checked, exit codes, Edit tool only, flaky stories need a root cause).

## Not in this epic
Real email and WhatsApp providers (S96–S98), editing the reminder interval, repeated reminders, a decision-confirmation email to the recipient, an outbox purge, WhatsApp for staff alerts.
