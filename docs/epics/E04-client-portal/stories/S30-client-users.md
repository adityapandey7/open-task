---
id: S30
epic: E04
title: Invite client users and client sign-in
status: ready
ui: true
size: M
depends_on: [S11, S12]
mockup: ""
---

## User story
As an Admin or Manager, I want to invite client users, so that clients can see their own work.

## Acceptance criteria
- **Given** an Admin or assigned Manager **When** inviting a client user **Then** that user belongs to exactly that client company.
- **Given** two users of one company **When** each signs in **Then** both see the same shared items.
- **Given** a Member, Guest or unassigned Manager **When** inviting **Then** it is denied.
- **Given** a signed-in client **When** opening a workspace URL **Then** it is denied.

## Notes
CP-1, CP-9. Removing client users has no story (open question).

## Test plan
- Unit: company binding and invite permissions.
- E2E (Playwright): one test per acceptance criterion.
