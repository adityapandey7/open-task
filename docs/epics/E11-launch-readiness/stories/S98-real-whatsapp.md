---
id: S98
epic: E11
title: '[ACCOUNTS] Real WhatsApp provider'
status: in-progress
ui: false
size: M
depends_on: [S42, S88, S89, S94]
mockup: ""
---

## User story
As a user, I want real WhatsApp messages and replies, so that reminders work on my phone.

## Acceptance criteria
- **Given** approved templates **When** a reminder or approval is sent **Then** it is delivered through the adapter.
- **Given** a real inbound reply with a valid signature **When** received **Then** S88/S89 rules apply; an invalid signature is rejected.

## Notes
NEEDS ACCOUNTS: WhatsApp Business account, number, message templates. Check the chosen provider's template and opt-in rules first.

## Test plan
- Unit: signature verification and payload mapping with fixtures.
- E2E (Playwright): not applicable. Manual check on a real number.

## Progress (2026-12-23)
Everything that needs no account is built. The story stays `in-progress` until a real message has arrived and a real reply was applied.

Built, with `WHATSAPP_PROVIDER=meta` (Meta's own WhatsApp Cloud API): `src/server/whatsapp/meta.ts` (sending), `src/server/whatsapp/templates.ts` (the nine texts to have approved) and `src/server/inbound/whatsapp-meta.ts` (Meta's signed webhook). No migration. The steps for the user are in `deploy/README.md`, part 9.

| Criterion | State |
|---|---|
| A reminder or approval goes through the adapter with an approved template | Works in tests against a stand-in for Meta. Not sent for real; Meta has not seen the nine texts. |
| A signed reply follows S88 and S89, an invalid signature is rejected | Works in tests through the real route: a quoted "Done", a photo, duplicates, several at once, an unknown number. Without a valid signature: 401, nothing stored. |

Choices:
- Meta has no key against sending twice. When it is unclear whether a message went out, it is not sent again: it stays `SENDING` until Meta reports, and Retry on an approval does nothing until then.
- A message that Meta reports as failed becomes `FAILED` with the reason, as for email (S96).
- Meta's message id contains the phone number, so only a hash of it is stored.
- Texts that differ from the approved mockups, because of Meta's rules or because they were no longer true: "Replies to this message are not read." is gone (untrue since S88); an approval request starts with "Approval request from ..."; the team's messages do not start with the workspace name; names and titles are cut at 100 characters.

Not known until a real account is used:
- Whether Meta approves all nine as "utility". "Marketing" costs about seven times more.
- Whether a typed reply says which message it quotes; Meta documents this for button replies only. If not, people must write the task ID.
- People who use a WhatsApp username may arrive without a number. Their messages are ignored.
