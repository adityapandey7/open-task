---
id: S41
epic: E05
title: WhatsApp adapter with fake provider
status: done
ui: false
size: S
depends_on: [S03, S40]
mockup: ""
---

## User story
As a developer, I want WhatsApp behind an adapter with a fake provider, so that features can be built without real accounts.

## Acceptance criteria
- **Given** the fake provider **When** a message is sent **Then** it is recorded and nothing leaves the machine.
- **Given** a simulated delivery failure **When** sending **Then** it is recorded and retryable.

## Notes
The real provider is S98.

## Test plan
- Unit: adapter contract tests.
- E2E (Playwright): not applicable.

## Progress
- Implemented `src/server/whatsapp/` (provider, fake, `sendWhatsApp`, `retryWhatsApp`), migration `20261212140000_whatsapp_outbox`, ESLint allow-list and boundary tests, `WHATSAPP_PROVIDER` in `.env.example`.
- The outbox row holds no phone number; consent and number are re-read at delivery (opt-out or removed number gives status SKIPPED, nothing sent).
- Tests: `tests/unit/whatsapp-provider.test.ts`, `tests/integration/whatsapp.test.ts`.
