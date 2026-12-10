---
id: E05
slug: remote-approvals
title: Remote approvals
status: done
---

## Outcome
Clients approve from a link and are reminded.

## Scope
- Client gets email and WhatsApp with a link when work is sent for approval
- CP-3: approve without login via secure magic link
- NT-6: no response in N days sends a reminder to the client and an alert to the account manager
- WhatsApp behind an adapter with a fake provider (user decision: fake providers first)
- Phone numbers and WhatsApp opt-in; scheduled job runner

## Out of scope
- Real email and WhatsApp providers (S96-S98 in E11, accounts needed)
- Editing the reminder interval (no story)
- Screenshot markup (V2)

## Stories
- S40 — Phone numbers and WhatsApp opt-in (UI, S)
- S41 — WhatsApp adapter with fake provider (no UI, S)
- S42 — Approval request by email and WhatsApp (UI, S)
- S43 — Secure approval link tokens (no UI, M)
- S44 — Approve from a link without login (UI, S)
- S45 — Scheduled job runner (no UI, S)
- S46 — Approval reminder and account manager alert (UI, S)

## Assumptions (defaults chosen during drafting, not user decisions)
- Approval reminder after 2 days (shown to the user). No story lets an Admin change it.
- Workspace time zone is Asia/Kolkata (shown to the user).
- "Account manager" means the client's assigned Manager, else the Admin (not yet shown to the user).
- Approval requests and reminders are transactional or scheduled messages, outside NT-3's instant list (not yet shown to the user).

## Open questions
- Decided 2026-12-10: link expiry 14 days; forwarding risk accepted by the user.
- Decided 2026-12-10: approvals decided by link count toward the "70% approvals in portal" target.
- WhatsApp template and opt-in rules must be checked against the chosen provider before S98.
