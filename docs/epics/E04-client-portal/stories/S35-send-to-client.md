---
id: S35
epic: E04
title: Send to client for approval
status: done
ui: true
size: M
depends_on: [S23, S31, S34]
mockup: "docs/epics/E04-client-portal/mockups/S35-send-to-client.html"
---

## User story
As an Admin or Manager, I want to send a deliverable to the client, so that they can approve it.

## Acceptance criteria
- **Given** a task with a deliverable **When** an Admin or Manager chooses "Send to client" **Then** task and deliverable become Shared, an approval is pending and status is Waiting for client.
- **Given** Internal comments on the task **When** it is shared **Then** they stay Internal.
- **Given** no deliverable or no client users **When** sending **Then** it is blocked with a reason.
- **Given** a Member or Guest **When** sending **Then** it is denied.

## Notes
Messages to the client are added in S42.

## Test plan
- Unit: state changes and guards.
- E2E (Playwright): one test per acceptance criterion.

## Approval (2026-12-10)
Mockup approved by delegation, not reviewed by the user, with the choices in docs/DELEGATED-DECISIONS.md.

## Outcome (2026-12-10)
Built and verified green (my own run). Deviations: withdraw "changed" says "is no longer waiting" until S37; edit-form refusal keeps the generic summary; no "Shown to" row (S34 badges cover it); an unassigned Manager gets Page not found. Withdraw leaves the status alone if staff already moved it off Waiting for client. States 24 and 25 untested.
