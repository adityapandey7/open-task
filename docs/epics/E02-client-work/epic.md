---
id: E02
slug: client-work
title: Client work
status: in-progress   # ready | in-progress | done
---

## Outcome
The team tracks tasks by client and project. This is the earliest usable slice.

## Scope
- Client companies, projects, tasks (TM-1, TM-2, TM-3), list view (TM-6), activity history (TM-11)
- Task fields: client, project, title, description, owner, watchers, assigned by, status, priority, start date, due date, deliverable (file or link), comments, visibility, tags (custom fields arrive in E08)
- Default statuses, editable per workspace: Not started, In progress, Under review, Waiting for client, Changes requested, Parked, Completed
- Every task has exactly one owner; others are watchers
- Tasks and comments have visibility Internal (default) or Shared
- Activity log of every change with who, when and source
- Tenant-safe file storage (handled by the team itself)

## Out of scope
- Task dependencies and automations (V2)
- Task deletion (no story; see open questions)
- Time logs and workload (V2)

## Stories
- S12 — Client companies and team assignment (UI, M)
- S13 — Projects under a client (UI, S)
- S14 — Activity log service (no UI, S)
- S15 — Create and assign a task (UI, M)
- S16 — Task detail, edit and reassign (UI, M)
- S17 — Task list view (UI, M)
- S18 — Watchers and tags (UI, S)
- S19 — Comments with visibility and mentions (UI, M)
- S20 — Activity history on a task (UI, S)
- S21 — Tenant-safe file storage (no UI, M)
- S22 — Deliverable as file or link (UI, S)
- S23 — Customise workspace statuses (UI, M)
- S24 — "All clients" task split (UI, S)

## Assumptions (defaults chosen during drafting, not user decisions; not yet shown to the user)
- Client and project are optional on a task (internal work).
- Admin creates clients; Admin or the assigned Manager creates projects.
- "Project/service" is one thing.
- Watching a task grants read access.
- Link deliverables are not fetched or previewed by the server.

## Open questions
- Which clients and projects can a Member pick when creating a task? Does "assigned tasks" include watched ones?
- Who may delete a task? No story adds delete, because only create/edit/assign are listed in the requirements.
- File size and type limits, storage location, and whether malware scanning is needed (S21).
- Can a Guest comment or attach files?
- TM-10 is absent from the requirements. Is it V2 or left out by mistake?
