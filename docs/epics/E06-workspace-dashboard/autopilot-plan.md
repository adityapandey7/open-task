# E06 autopilot plan (no approval needed)

Purpose: finish E06 and its retro in one unattended run. Every gate is already answered by the standing delegation (memory: overnight-build-delegation) or by a rule below. The run stops only on a hard-stop condition.

## State at writing (2026-12-11)
- Done: S121, S47, S48, S49, S50, S51, S57.
- S52: built, Progress note written, backlog still `mockup-approved`. Needs its own verify and visual QA, then `done`.
- Remaining: S53, S54, S55, S56 (mockups all approved), E06 wrap-up, retro, S122 (draft, optional).
- Nothing committed since `4ee42d2`. Do not commit or push.

## Standing rules
1. One builder at a time. Only one agent runs Playwright or the full Vitest suite.
2. Per story: `implementer` -> `tester` (`npm run verify`, exit code decides) -> `visual-qa` at 1280px and 390px -> close.
3. Fix loop: max 3 per story. After the third failure, mark the story `in-progress` with a Progress note naming the failure, skip to the next story that does not depend on it, and list it in the final report.
4. Record every judgement call in `docs/DELEGATED-DECISIONS.md` (append with the Edit tool).
5. Edit files with the Edit tool; no scripts, `sed -i` or heredoc appends. No formatter over untouched files.
6. A story is `done` only with typecheck, lint, Vitest and Playwright passing and screenshots reviewed. Report skipped states honestly (deviations go in the story's Progress note).
7. New migrations: folder must sort after the last one (`20261212190000_saved_views` is the latest). Create by hand, apply with `migrate deploy`, never `migrate dev --create-only`.
8. Do not touch the dev server on port 3200 except to restart it after a schema change (stop it by its task id only).

## Steps
1. **S52 close.** Run `npm run verify` (background, read exit code). Run `visual-qa` on Views menu, dialogs, "Viewing" strip, My Work filters. Blockers: fix (loop 1-3). Then set S52 `done` in story and BACKLOG.
2. **S53 Share saved views.** Builds on `SavedView.shared` (column exists, never written). Add share toggle (owner only), shared views visible to workspace members who may use that page, "Save a copy" for others' views (`saveCopy`), "Shared" wording. Permission rule: a viewer only sees shared views whose query the viewer's base permissions already narrow; sharing never widens access (the viewer's `listFilter` is ANDed last). Add portal-scope probes and tenant isolation tests. CLIENT never sees views.
3. **S54 Bulk edit.** `src/server/work/bulk.ts` `bulkUpdate` for status, assignee, dates. Per-row permission check, all-or-nothing per row with a result list (updated / skipped with reason), tenant-scoped, cap 100 rows per call, audit/activity entries as single edits do. Probe in portal-scope test.
4. **S55 Kanban.** `view=kanban` on /tasks and /dashboard, columns by status, same server query and filters, per-column paging. Moves reuse the existing status-change action and its permission and approval rules.
5. **S56 Calendar.** `view=calendar` with `month=YYYY-MM`, workspace timezone Asia/Kolkata, week starts Monday, tasks on due date, same filters. Overflow "+N more" links to the filtered list for that day.
6. Each of steps 2-5: set `in-progress`, implement, verify, visual QA, close, update BACKLOG, append DELEGATED-DECISIONS if any decision was made.
7. **S57 re-check.** After S55 and S56, re-run `npm run test:perf` (grouped, kanban and calendar timings must stay under the budgets in `src/lib/perf-budget.ts`). If a budget is exceeded, that is a fix loop on the newest story, not a budget change.
8. **Wrap-up.** Full `npm run verify`. Set epic `done` only if every story except S122 is `done`. Summarise shipped, deviations, test counts, screenshot paths. Add follow-ups as `draft` stories in BACKLOG.
9. **Retro.** Invoke `my-ship-retro E06`. Delegation covers review: adopt items that only touch skills, agents, templates or CLAUDE.md wording and are clearly low-risk; mark the rest `open`. Record each choice in DELEGATED-DECISIONS.
10. **S122** only if time remains and everything above passed. Otherwise leave as draft.

## Hard stops (stop and report, do not continue)
- A fix loop exhausted on S52 (later stories depend on it).
- Any change that would need a real external account or secret.
- Any need to commit, push, or delete user data.
- Verify failing for a reason unrelated to the current story that two reruns do not clear: report it, do not mask it.

## Final report must contain
Per-story result, test counts, anything skipped or weakened, stories left unfinished, files that changed outside E06, and the reminder that nothing is committed.
