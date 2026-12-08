---
id: S08
epic: E01
title: Sign in and sign out
status: mockup-approved
ui: true
size: M
depends_on: [S02, S05, S07]
mockup: "docs/epics/E01-team-access/mockups/S08-sign-in.html"
---

## User story
As a registered user, I want to sign in and out, so that my work is protected.

## Acceptance criteria
- **Given** a registered user **When** they use a valid sign-in link **Then** they get a session.
- **Given** an expired or used link **When** opened **Then** access is refused with a way to request a new one.
- **Given** a signed-in user **When** they sign out **Then** protected pages require sign-in.

## Notes
Auth.js (user decision). Email sign-in link is an assumption shown to the user.

## Test plan
- Unit: token expiry and single use.
- E2E (Playwright): one test per acceptance criterion, reading the link from the fake email provider.

## User decisions (2026-12-08)
- Mockup approved.
- Only known (existing or invited) users get a sign-in link. The on-screen response is the same for any address.
