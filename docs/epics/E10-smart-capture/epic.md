---
id: E10
slug: smart-capture
title: Smart Capture
status: in-progress   # ready | in-progress | done
---

## Outcome
Email and WhatsApp create and update tasks.

## Scope
- SC-1 forwarding address per workspace and per project creates tasks from emails
- SC-2 reply to a notification email updates the task ("Done", "Need 2 more days")
- SC-3 WhatsApp reminders and reply-to-update (staff reply "Done" or send a photo)
- Matching: task ID in subject like [#T-245], then email thread, then sender mapped to client
- Closing, deleting or reassigning a task always needs a person's approval
- Each change shows its source with a link to the original
- Only selected senders are read; email text is stored only for matched tasks
- Rules-only parsing, no AI/LLM; unclear input is left for a person (user decision)
- Built against fake providers behind adapters (user decision)

### User decisions
- A "Done" reported by email or WhatsApp waits for a person to confirm in the app (S86).
- A new due date from the task owner applies immediately and is logged (S85, S88).

## Out of scope
- AI content matching
- V2 suggestions inbox
- Real providers (S97, S98 in E11)

## Stories
- S80 — Forwarding addresses and allowed senders (UI, M)
- S81 — Inbound email pipeline with fake provider (no UI, M)
- S82 — Create task from forwarded email (UI, M)
- S83 — Match inbound email to a task (no UI, S)
- S84 — Rules-based reply parser (no UI, S)
- S85 — Reply to a notification email to update (UI, M)
- S86 — Confirm reported completion (UI, M)
- S87 — WhatsApp task reminders (UI, S)
- S88 — WhatsApp reply-to-update (UI, M)
- S89 — WhatsApp photo reply (UI, S)

## Assumptions (defaults chosen during drafting, not user decisions; not yet shown to the user)
- Who can confirm a reported "Done": the Admin, the client's Manager, or the task owner in the app.
- Sender-to-client mapping only sets or suggests the client; it never updates an existing task.
- Unmatched mail keeps metadata only.
- Only single-task messages accept replies (or replies containing the task ID), because a digest covers many tasks.
- Email-created tasks are owned by the project's client Manager, else the Admin.

## Open questions (resolved in plan.md by recommendation on 2026-12-20, not reviewed by the user)
- Should a task owner be allowed to confirm their own reported "Done"? No, not when they reported it; an Admin or the client's Manager confirms.
- Should the sender of unmatched mail get a bounce reply? No. Unmatched metadata is listed for the Admin.
