---
name: capture-requirements
description: Convert a product idea or need into epics and user stories (markdown in docs/epics/) with acceptance criteria, after interviewing the user and getting approval of the breakdown. No code is written.
argument-hint: <your idea or need>
---

Idea: $ARGUMENTS

Follow these steps. No application code in this skill.

1. **Context**: Read `CLAUDE.md`, `docs/BACKLOG.md`, and existing `docs/epics/*/epic.md` so you extend rather than duplicate. If `$ARGUMENTS` is empty, ask the user for the idea.
2. **Interview** (AskUserQuestion, max ~3 rounds, 1–4 questions each): target users, core goal/success measure, must-have vs nice-to-have, constraints (auth, data, integrations, deadlines), explicit non-goals. Skip anything already answered; use sensible defaults for the rest and state them.
3. **Draft**: Delegate to the `requirements-analyst` agent with the idea, interview answers, and existing backlog. It returns a summary table (epic, story, title, ui, size, depends_on) and open questions, and flags any story that depends on a story in another epic (what it can ship without it). If no app exists yet, include `E00-foundation`.
4. **Approval gate**: Show the table and key acceptance criteria to the user. Ask via AskUserQuestion: approve / change (scope, split, merge, reorder). Iterate until approved.
5. **Write**: On approval, create `docs/epics/E##-slug/epic.md` and `stories/S##-slug.md` from `.claude/skills/_shared/` templates (status `ready`), and update `docs/BACKLOG.md`.
6. **Report**: List files created and suggest the next command, e.g. `/my-ship-epic E00` or `/my-ship S01`.
