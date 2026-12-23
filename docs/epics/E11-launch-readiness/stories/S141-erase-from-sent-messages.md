---
id: S141
epic: E11
title: Take an erased person out of the messages that were sent to others
status: done
ui: false
size: S
depends_on: [S93, S98]
mockup: ""
---

## User story
As an Admin, I want an erasure to reach the stored copies of sent messages too, so that what we tell the person who asked is true.

## Acceptance criteria
- **Given** an email or WhatsApp message to somebody else that names the person **When** the person is erased **Then** the stored copy says "Erased person" instead.
- **Given** an email that quotes a comment or note the person wrote **When** the person is erased **Then** the quote is gone.
- **Given** such a message that was not sent yet **When** the person is erased **Then** it is still sent, without their name and words.
- **Given** a finished erasure **When** the whole database is searched for their name, email, phone and comments **Then** only what the dialog says stays as written is found.

## Notes
- Found while writing the facts for S135. The run history of repeating tasks kept the owner's name too.
- Built as an eraser next to the one for received messages (S93, D1): `src/server/work/sent-eraser.ts`, with the text rules in `src/lib/sent-text.ts`.
- The person is found by their name as the messages write it. Somebody with exactly the same name is therefore also taken out of old messages.
- Not covered: a message that people already received, copies at Resend and Meta, and a first name alone. A task title that names the person stays as it is, but not in the stored messages.
- An erasure done before this story keeps the old copies. The app is not live yet, so none are known.
- Only one line of the dialog changes, so there is no new mockup.

## Test plan
- Unit: the real message texts, cleaned (`tests/unit/sent-text.test.ts`).
- Integration: an erasure, then a search through every table (`tests/integration/data-requests.test.ts`).
- E2E (Playwright): the line in the dialog and on the finished erasure (`e2e/data-requests.spec.ts`).

## Checks (2026-12-23)
- `npm run verify` exit 0, together with S139: 4,264 unit and integration tests, 1,930 e2e tests (4 skipped), the performance budget.
- Two earlier runs did not pass. One had `send-to-client.spec.ts` "cannot withdraw" fail: the helper `captureCall` took the first call the page made, which can be the page's own read of the reminder. It now waits for the call that carries a given id; 20 repeats passed. The other stopped at `portal-scope.test.ts`, because the new eraser was not on its list.
- Screenshots opened by the orchestrator: the dialog and the finished erasure, desktop and mobile. The other states of these pages did not change.
