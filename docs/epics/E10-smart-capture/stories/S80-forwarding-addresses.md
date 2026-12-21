---
id: S80
epic: E10
title: Forwarding addresses and allowed senders
status: done
ui: true
size: M
depends_on: [S13]
mockup: "docs/epics/E10-smart-capture/mockups/S80-forwarding-addresses.html"
---

## User story
As an Admin, I want forwarding addresses and an allowed-sender list, so that only chosen mail becomes work.

## Acceptance criteria
- **Given** a workspace or project **When** viewing settings **Then** its unique forwarding address is shown.
- **Given** an Admin **When** adding or removing allowed senders or domains and mapping them to a client **Then** it saves.
- **Given** a non-Admin **When** changing these **Then** it is denied.

## Notes
SC-1.

## Test plan
- Unit: address uniqueness and permissions.
- E2E (Playwright): one test per acceptance criterion.

## Progress
Built (not set to done; not committed):
- Settings > Email capture at `/settings/email-capture` (Admin only; Manager/Member get the no-access page; a client user is sent to the portal as for every staff URL). Settings index lists it for an Admin.
- Forwarding addresses: workspace address (made on the Admin's first visit) and one per project (listed Off with no address; the switch creates it); `capture+<26-char base32 token, 128 bits>@<INBOUND_EMAIL_DOMAIN>`; Copy, Rotate (confirm dialog, new token on the same row, old token unknown at once), on/off (token kept).
- Allowed senders: email or domain, lowercased, validated in the browser and again on the server, duplicate refused, optional client or person mapping, add with progress, inline remove confirmation with Removing and failure states.
- Messages not turned into work: read-only, metadata only, last 30 days, 10 at a time with Show more; the table `InboundMessage` exists (S81 fills it).
- Models `CaptureAddress`, `AllowedSender`, `InboundMessage`, migration `20261220100000_capture_addresses`; added to `MODEL_SCOPES`, the tenant-guard, isolation, database and portal-scope test lists; `findCaptureAddress(token)` in `src/server/identity` for S81.
- Tests: unit (`capture.test.ts`, tenant-guard, permissions), integration (`capture.test.ts`), e2e (`e2e/email-capture.spec.ts`).

Still missing / for later stories: nothing of S80's criteria. S81 must write `InboundMessage` rows and check the token with `findCaptureAddress`; project-level "Email capture" in project settings is not built (the project switch lives on this page).
