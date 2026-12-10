---
id: S11
epic: E01
title: Invite and manage team members and guests
status: done
ui: true
size: M
depends_on: [S07, S10]
mockup: "docs/epics/E01-team-access/mockups/S11-invite-team.html"
---

## User story
As an Admin, I want to invite and manage people, so that my team and guests have the right access.

## Acceptance criteria
- **Given** an Admin **When** they invite an email as Manager, Member or Guest **Then** an invite is sent and accepting it gives that role.
- **Given** a non-Admin **When** they try to invite or change roles **Then** it is denied.
- **Given** a deactivated user **When** they next make a request **Then** access is refused and their history remains.
- **Given** the only Admin **When** demotion or deactivation is attempted **Then** it is blocked.

## Notes
Client users are invited in S30.

## Test plan
- Unit: role changes, last-Admin guard, deactivated session.
- E2E (Playwright): one test per acceptance criterion.

## Approval (2026-12-09)
Mockup approved by delegation, not reviewed by the user. Choices: docs/DELEGATED-DECISIONS.md.
