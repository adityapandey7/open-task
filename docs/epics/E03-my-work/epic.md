---
id: E03
slug: my-work
title: My Work
status: ready   # ready | in-progress | done
---

## Outcome
Each person sees and updates their own work in one place.

## Scope
- MW-1: every team member lands on My Work: Today (due today + overdue), Upcoming (7 days), Waiting on others, To review (managers), Assigned by me
- MW-2 / AI-2: natural language quick add, for example "Acme homepage review Friday high"; rules only, no AI/LLM (user decision); unclear input is left for a person
- MW-3: one-tap status change and "Send for review"

## Out of scope
- "Suggested updates" section (depends on the V2 suggestions inbox)
- AI or LLM parsing
- Personal filters and saved views (MW-4 is delivered by S52 in E06)
- Manager toggle to the workspace dashboard (S47 in E06)

## Stories
- S25 — My Work: Today and Upcoming (UI, M)
- S26 — My Work: Waiting, To review, Assigned by me (UI, M)
- S27 — One-tap status, send for review, manager decision (UI, M)
- S28 — Rules-based quick-add parser (no UI, M)
- S29 — Quick-add box with preview (UI, S)

## Assumptions (defaults chosen during drafting, not user decisions; not yet shown to the user unless noted)
- Workspace time zone is Asia/Kolkata (shown to the user); weeks start Monday.
- Internal review approval (S27) moves the task to Completed by default. The user's Completed decision was about client approval.

## Open questions
- Should internal approval complete a task when client sign-off is still to come?
