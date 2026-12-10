---
id: S42
epic: E05
title: Approval request by email and WhatsApp
status: done
ui: true
size: S
depends_on: [S07, S35, S40, S41, S43, S45]
mockup: docs/epics/E05-remote-approvals/mockups/S42-approval-request-message.html
---

## User story
As a client, I want to be told when work needs my approval, so that I can act quickly.

## Acceptance criteria
- **Given** "Send to client" **When** saved **Then** each client user of that company gets an email with a link, plus WhatsApp if opted in.
- **Given** the message content **When** inspected **Then** it contains no Internal data and nothing about other clients.

## Progress
- Built: migration `20261212150000_approval_messages`; `sendToClient` mints one link per active client user and queues email, WhatsApp (opted-in only) and the reminder job in its transaction, delivering after commit (`src/server/work/approval-messages.ts`); "Request sent" list with Retry in the Status panel; new dialog wording.
- Tests: unit, integration (`approval-request.test.ts`), e2e (`approval-request.spec.ts`, `send-to-client.spec.ts` updated). Full e2e suite to be run by the caller.

## Notes
The link points to the portal until S44 provides the no-login page. The mockup covers message content.

## Test plan
- Unit: recipients and message content.
- E2E (Playwright): trigger send and assert fake provider records.
