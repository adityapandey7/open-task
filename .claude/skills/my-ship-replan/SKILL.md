---
name: my-ship-replan
description: Change the plan mid-flight — add, remove, split, reorder, or rescope stories or the approach of an epic, with impact analysis and user approval before anything is edited. Use when requirements or the approach change after planning has started.
argument-hint: <epic id> <what should change>
---

Change request: $ARGUMENTS

No application code in this skill; it edits docs only.

1. **Load**: Read `CLAUDE.md`, `docs/BACKLOG.md`, the epic's `epic.md`, `plan.md`, and every story file. If the epic id is missing, ask which epic. If the change is unclear, ask via AskUserQuestion (max 1–2 rounds).
2. **Impact analysis** (delegate to `planner` if the repo is large): for each story, decide unaffected / modify / remove / new, and check:
   - `done` stories whose behavior changes → never rewrite history; add a new rework story instead.
   - `in-progress` stories → say what to keep, what to discard.
   - UI stories with `mockup-approved` whose UI changes → reset to `mockup-pending` (needs a new mockup and fresh user approval); note the old mockup is superseded.
   - `depends_on` and ordering changes; architecture/data/API decisions in `plan.md` that no longer hold; code or tests already written that become obsolete.
3. **Proposal**: Show the user a before/after table (story, change, status change, size) plus risks and cost (rework amount). Ask via AskUserQuestion: approve / adjust / cancel.
4. **Apply** (only after approval):
   - Update `epic.md` (scope, out-of-scope, story list), affected story files (criteria, `ui`, `size`, `depends_on`, `status`), and `docs/BACKLOG.md`.
   - Append to `plan.md` a `## Change log` entry: date, request, decision, stories added/changed/removed, reason. Update the plan body only where it is now wrong.
   - Removed stories: set `status: dropped` with a one-line reason; do not delete files.
5. **Report**: what changed, which stories need a new mockup, and the next command (e.g. `/my-ship-epic E01` to resume). If the change reveals a workflow gap, add a one-line `open` item to `docs/RETRO.md`.
