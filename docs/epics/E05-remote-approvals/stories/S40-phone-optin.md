---
id: S40
epic: E05
title: Phone numbers and WhatsApp opt-in
status: done
ui: true
size: S
depends_on: [S11, S30]
mockup: docs/epics/E05-remote-approvals/mockups/S40-phone-optin.html
---

## User story
As a user, I want to add my number and opt in, so that I get WhatsApp messages only if I agree.

## Acceptance criteria
- **Given** any user **When** saving a valid phone number and opting in **Then** the consent time is recorded.
- **Given** no opt-in or after opt-out **When** a WhatsApp send is requested **Then** none is sent.

## Notes
India first; accept international numbers in standard format.

## Test plan
- Unit: number validation and consent gate.
- E2E (Playwright): one test per UI-observable criterion.

## Progress
- 2026-12-10: built. Migration `20261212130000_user_phone_whatsapp` (columns `phone`, `whatsapp_opt_in_at`, `whatsapp_opt_out_at`; E.164 check; "on needs a phone" check). `src/lib/phone.ts` (validator, formatter), `src/lib/whatsapp-consent.ts` (`mayWhatsApp`), `src/server/identity/profile-store.ts` and `src/server/auth/profile.ts` (own-profile read and save; consent times set on the server). Shared page parts in `src/app/_components/profile/`; pages `/profile` (staff) and `/portal/profile`; "My profile" link in both headers and menus. Tests: `tests/unit/phone.test.ts`, `tests/unit/whatsapp-consent.test.ts`, `tests/integration/profile.test.ts`, the S40 block in `tests/integration/portal-scope.test.ts`, `e2e/profile.spec.ts`.
- Not yet: the sender that applies `mayWhatsApp` (S41).
