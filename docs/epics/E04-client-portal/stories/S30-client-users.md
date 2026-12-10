---
id: S30
epic: E04
title: Invite client users and client sign-in
status: done
ui: true
size: M
depends_on: [S11, S12]
mockup: "docs/epics/E04-client-portal/mockups/S30-invite-client-users.html"
---

## User story
As an Admin or Manager, I want to invite client users, so that clients can see their own work.

## Acceptance criteria
- **Given** an Admin or assigned Manager **When** inviting a client user **Then** that user belongs to exactly that client company.
- **Given** two users of one company **When** each signs in **Then** both see the same shared items.
- **Given** a Member, Guest or unassigned Manager **When** inviting **Then** it is denied.
- **Given** a signed-in client **When** opening a workspace URL **Then** it is denied.
- **Given** an Admin or assigned Manager **When** deactivating or reactivating a client user **Then** access stops or returns at once, and nobody else may.

## Notes
CP-1, CP-9. Deactivate and reactivate client users is added here by the user's decision of 2026-12-09 (answering the open question). If this grows beyond M, split it into its own story.

## Test plan
- Unit: company binding and invite permissions.
- E2E (Playwright): one test per acceptance criterion.

## Approval (2026-12-09)
Mockup approved by delegation, not reviewed by the user (checked by the assistant at crop level for some states only), with the choices in docs/DELEGATED-DECISIONS.md.
