---
name: my-ship-retro
description: Run a retrospective for an epic — capture what went well, what didn't, and concrete improvements to the workflow, and log them in docs/RETRO.md. Runs automatically at the end of /my-ship-epic; can also be run on its own for any finished or in-progress epic.
argument-hint: [epic id e.g. E01]
---

Epic: $ARGUMENTS

Read `CLAUDE.md`, `docs/BACKLOG.md`, `docs/RETRO.md`. If no epic id is given, ask the user which epic (default: the most recently updated one).

1. **Gather evidence** from the epic folder and this session: story statuses, fix loops used, mockup revisions, failed or flaky tests, deviations from `plan.md`, corrections the user made, slow or unclear steps, gaps in skills/agents/templates/CLAUDE.md.
2. **Write** `docs/epics/E##-slug/retro.md` from `.claude/skills/_shared/retro.template.md`: what went well, what didn't, and concrete improvements. Each improvement names a target (CLAUDE.md, a skill, an agent, a template, code, or tests). Run the retro even if the epic went smoothly; say so plainly rather than inventing problems.
3. **Log**: append each improvement to `docs/RETRO.md` as `open`.
4. **Review with the user**: show the retro. Via AskUserQuestion let them add, edit, drop, or adopt-now each item.
5. **Apply** only the improvements the user approved: edit the target file, mark the item `adopted` in both retro.md and `docs/RETRO.md`; mark rejected ones `dropped`. Never edit skills, agents, or CLAUDE.md for unapproved items.
6. **Report**: retro path, count of items open/adopted/dropped, files changed.
