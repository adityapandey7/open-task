---
name: my-ship
description: Build one small task or story end to end — plan, implement, test, and (if UI is touched) visually verify. Use for a single story id or a short description.
argument-hint: <story id e.g. E01/S02, or a short description> | retro <epic id>
---

Target: $ARGUMENTS

0. **Retro subcommand**: If the first word of `$ARGUMENTS` is `retro` (e.g. `/my-ship retro E01`), do not build anything. Invoke the `my-ship-retro` skill (Skill tool) with the remaining text as the epic id, then stop.

1. **Load**: If `$ARGUMENTS` is a story id, read its file under `docs/epics/`. Otherwise create a quick story file (same template, `epic: adhoc` → `docs/epics/adhoc/stories/`) from the description and add to `docs/BACKLOG.md`. Read `CLAUDE.md`.
2. **Scope check**: If the story is `ui: true` and has no approved mockup, or it is bigger than ~5 files / size L, stop and tell the user to run `/my-ship-epic` (which has the mockup gate), or offer to run the mockup step now: use `mockup-designer`, show paths, and wait for explicit approval per `.claude/skills/_shared/mockup-guidelines.md`.
3. **Plan**: `planner` agent returns ≤ 10 bullets. Show them; proceed unless it flagged a decision or risk, in which case ask the user.
4. **Implement**: Set status `in-progress`. `implementer` agent builds code + tests against the acceptance criteria (and mockup if UI).
5. **Verify**: `tester` agent runs `.claude/skills/_shared/verify-checklist.md`. For UI changes, `visual-qa` agent also compares screenshots to the mockup.
6. **Fix loop**: On failure, send findings back to `implementer`, re-verify. Max 3 loops, then stop and report to the user.
7. **Close**: A story about a flaky test cannot be `done` on "N clean runs" alone: it needs a root cause, or a written decision to accept the flake, in the story file; if the flake returns, add a `Recurrence` note there. A story's `Progress` section is written once: if one exists (another session wrote it), edit it instead of adding a second. A `ui: true` story is not `done` until `visual-qa` has run, or the story file lists the screenshots the orchestrator opened itself and why any others were not. If a first full verify failed and a later one passed, record the failed tests and their repeat result in the story file. Edit docs with the Edit tool only, including these notes (no `sed -i`, no `cat >>`). Only if everything passed (`npm run verify` exit code, not a piped one), set status `done` and update `docs/BACKLOG.md`. Report what changed, commands run with results, and any deviations. Offer a commit message; do not commit unless the user says so.
