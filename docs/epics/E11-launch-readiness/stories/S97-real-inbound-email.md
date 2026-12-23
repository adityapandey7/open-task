---
id: S97
epic: E11
title: '[ACCOUNTS] Real inbound email provider'
status: in-progress
ui: false
size: M
depends_on: [S81, S94]
mockup: ""
---

## User story
As a team member, I want real forwarded mail processed, so that Smart Capture works for customers.

## Acceptance criteria
- **Given** a real message to a forwarding address **When** received **Then** it passes through the S81 rules.
- **Given** a webhook with an invalid signature **When** received **Then** it is rejected.
- **Given** a spoofed sender that fails authentication checks **When** received **Then** it is not processed.

## Notes
NEEDS ACCOUNTS: inbound email service and DNS.

## Test plan
- Unit: signature and sender authentication checks with fixtures.
- E2E (Playwright): not applicable. Manual check with a real message.

## Progress (2026-12-23)
Everything that needs no account is built. The story stays `in-progress` until a real email has made a task and a real reply was applied.

Built: `src/server/inbound/resend.ts` (`INBOUND_PROVIDER=resend`). Resend's signed webhook says that a mail came; its text and files are then fetched with a key and go through the S81 rules. The steps for the user are in `deploy/README.md`, part 8.

| Criterion | State |
|---|---|
| A real message passes through the S81 rules | Works in tests with messages shaped as Resend documents them: a new task with a file, duplicates, a sender not allowed, a reply. Not tried with a real one. |
| Invalid signature is rejected | Done: 401, and nothing is fetched or stored. |
| A spoofed sender is not processed | Done: only a mail with `dmarc: "pass"` from Resend's own server is read. For any other only the S81 line is kept (hashed sender, "Not verified"), without subject or text. |

Choices:
- DMARC must pass; a good DKIM signature alone is not enough, because Resend does not tell a domain without a record from a mail with two From lines. A client whose domain has no DMARC record is refused. The place to change is `isFromItsDomain`.
- A failed fetch answers 503 and stores nothing, so that Resend sends the event again (8 tries in about 28 hours).
- The text may be 1 MB; the files 25 MB each and 40 MB together. A file left out is named on the task.
- `htmlToText` was rewritten: strangers can now send HTML, and the old one could be made to run for minutes.

Not known until a real account is used: whether a mailbox that forwards by itself puts our address where we look (`to`, `received_for`, `cc`, `bcc`) and still passes DMARC, and whether files really come from `cdn.resend.app`, the only host we fetch from.
