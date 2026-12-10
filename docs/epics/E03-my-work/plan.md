# Plan — E03 My Work

Approved by the user on 2026-12-09 (approach A and the defaults below).

## Decision
Approach A: a nullable `Status.role` (`REVIEW`) marks the "send for review" status, so "To review" and "Send for review" never match by name. Rejected: B (`Task.reviewState`, two sources of truth), C (name matching).

## Defaults approved
- Waiting on others = owned tasks in category WAITING only.
- Upcoming = tomorrow through today+7. Today = due today or overdue, not DONE and not PARKED.
- "Today" is the workspace-local date from one constant `WORKSPACE_TZ = "Asia/Kolkata"` in `src/lib/work-day.ts` (no migration; S106 later adds a real time zone).
- "Friday" typed on a Friday means next week's Friday.
- Managers cannot approve tasks they own themselves.
- S27 is split if it grows beyond M.

## Order
S28 (parser, no UI) -> S25 -> S26 -> S27 -> S29. Mockups for S25 and S26 can be prepared while earlier stories are built.

## Per story
- S28: pure `src/lib/quick-add.ts`, `parseQuickAdd(text, { today, clients })` returns fields plus flags; the caller passes only clients the person can access. Reuse `checkTask`.
- S25: `src/lib/work-day.ts`; extend `TaskFilter` (due range, categories); `getMyWork` in `src/server/work/my-work.ts`; Home renders it.
- S26: add `assignedById` to `TaskFilter`; To review is Admin/Manager only, via `Status.role = REVIEW` and assigned clients.
- S27: migration for `Status.role` (backfill by name in the migration only); `setStatus` reusing the task write path and lock order; `decideReview` with `approval.decide`; extract an inner comment insert so the note is written in the same transaction; guard removal of the last REVIEW status in S23 settings.
- S29: quick-add box calls `previewQuickAdd`, saves through `createTask`.

## Tests
Unit: parser phrase table, work-day boundaries (IST rollover 18:30 UTC), permission matrix. Integration: My Work per role, isolation, renamed statuses, `setStatus` conflicts, atomic `decideReview`. E2E: one per criterion for S25-S27, S29. Judge `npm run verify` by its own exit code.
