---
id: E08
slug: richer-planning
title: Richer planning
status: ready   # ready | in-progress | done
---

## Outcome
Teams plan repeating and detailed work.

## Scope
- TM-4 recurring tasks (daily, weekly, monthly, custom)
- TM-5 subtasks and checklists
- TM-9 Simple mode by default; Advanced mode unlocks custom fields
- Custom field and recurring/one-time filters

## Out of scope
- Dependencies and automations (V2, even though TM-9 mentions them)

## Stories
- S63 — Checklists (UI, S)
- S64 — Subtasks (UI, M)
- S65 — Recurrence engine (no UI, M)
- S66 — Set up recurring tasks and filter them (UI, M)
- S67 — Simple and Advanced mode (UI, S)
- S68 — Define custom fields (UI, M)
- S69 — Fill and filter custom fields (UI, M)

## Assumptions (defaults chosen during drafting, not user decisions; not yet shown to the user unless noted)
- "Custom" recurrence means every N days, weeks or months, or chosen weekdays.
- Workspace time zone is Asia/Kolkata (shown to the user); weeks start Monday.
- Advanced mode is a workspace setting changed by an Admin.
- Custom field types are text, number, date and dropdown.

## Open questions
- None beyond the assumptions above.
