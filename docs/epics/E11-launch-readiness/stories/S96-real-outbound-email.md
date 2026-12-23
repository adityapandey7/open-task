---
id: S96
epic: E11
title: '[ACCOUNTS] Real outbound email provider'
status: in-progress
ui: false
size: S
depends_on: [S07]
mockup: ""
---

## User story
As a user, I want real email delivery, so that sign-in links and notifications reach me.

## Acceptance criteria
- **Given** real credentials **When** sign-in or notification mail is sent **Then** it arrives through the same adapter.
- **Given** a bounce or provider error **When** it occurs **Then** it is recorded.

## Notes
NEEDS ACCOUNTS: email provider and sending domain. Order kept as drafted.

## Test plan
- Unit: adapter contract and error handling with a stubbed provider.
- E2E (Playwright): not applicable. Manual delivery check with real credentials.

## Progress (2026-12-23)
Everything that needs no account is built. The story stays `in-progress` until a real email has arrived and a real bounce was recorded.

Built:
- `src/server/email/resend.ts`: sends through Resend's HTTP API behind the same adapter, with a key so that a second try is never a second email. A short failure is tried once more. Error texts are stored without addresses.
- `POST /api/email-events`: Resend's signed webhook. A bounced, failed or suppressed email becomes `FAILED` with the reason; the new column `outbound_emails.bounces` makes a send after a bounce a new email and an old notice harmless.
- Sign-in and sign-up emails are deleted from the outbox after 7 days, by the daily job of S103.
- Until S97, notifications ask for no reply while email is real. Tests can never send real email, whatever `.env` says.
- Settings in `.env.example` and `deploy/compose.yml`; the steps are in `deploy/README.md`, part 6.

Still to do, with the user's own account: part 6 of the guide, then its two checks (a sign-in link that arrives, and `bounced@resend.dev`).

Not known until then: whether Resend keeps our own `Message-ID` header. Its documentation does not say. S97 needs it only as a second way to match a reply; the first is the reply address.

## Prerequisite (2026-12-09)
S101 (rate limits on sign-in and sign-up email requests) must be done before real email is switched on.
