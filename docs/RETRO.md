# Improvement log

Running list of open improvements gathered from epic retros. Reviewed at the start of each epic (`/my-ship-epic` step 0). Details per epic in `docs/epics/E##-slug/retro.md`.

| Epic | # | Improvement | Target | Status |
|------|---|-------------|--------|--------|
| E00 | 1 | When capturing stories, flag criteria that need something outside the machine (a push, an account), as S04 criterion 2 did, so the story can be split or the dependency settled early. | agent (requirements-analyst) | open |
| E00 | 2 | Define what "continue without my approval" covers: which gates are skipped, and that mockup approval, commit and push still need an explicit yes. | skill (my-ship-epic) | open |
| E00 | 3 | Allow one implementer run for a small enabling epic whose stories are sequential and have no UI. | skill (my-ship-epic) | open |
| E00 | 4 | Ask the tester to exercise command-line entry points, not only exported functions; the verify script could report success without running anything. | agent (tester) | open |
| E00 | 5 | Name `npm run verify` in the verify checklist so the manual steps and CI stay the same. | template (verify-checklist) | open |
| E00 | 6 | Edit source files with the Edit tool, not inline scripts; an escaped newline broke a test file once. | CLAUDE.md | open |
