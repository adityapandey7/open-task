---
id: S124
epic: E07
title: Notification pipeline and recurring tick
status: done
ui: false
size: M
depends_on: [S07, S41, S45]
mockup: ""
---

## User story
As a developer, I want one notification pipeline and a recurring tick, so that in-app, instant, digest and escalation notifications share the same rules and send once.

## Acceptance criteria
- **Given** an event for a recipient **When** the pipeline runs **Then** it skips the actor's own action, Clients, deactivated people and people who cannot see the task, and otherwise stores one `Notification` row per recipient and event, inside the caller's transaction.
- **Given** the same event twice **When** it is stored **Then** only one row exists (unique once-only key per recipient, event and source).
- **Given** a rolled-back action **When** it ends **Then** no notification exists.
- **Given** the every-minute scheduler **When** a tick runs **Then** it schedules due digest and escalation work once per workspace and minute, and a repeat or concurrent tick creates nothing extra.
- **Given** a client's Manager or none **When** resolving an escalation target **Then** the Manager, else the Admin, is returned (shared with the approval reminder).

## Notes
Enabling story, no UI. Migration M1 (`Notification`, tenant). Tick is a self-re-enqueueing `notify.tick` job; README notes that the existing scheduler drives it. Escalation, digest and WhatsApp content are built in later stories.

## Test plan
- Unit: recipient rules, once-only keys, tick key.
- Integration: transaction rollback, duplicate and two-runner ticks, two-workspace isolation, tenant-guard and portal-scope probes.

## Progress
- 2026-12-12: built. Migration `20261212200000_notifications` (`Notification`, tenant, no JSON; applied with `migrate deploy`, `migrate diff` shows no drift). `src/lib/notification.ts` (recipient rules, once-only keys, tick and daily-work moments), `src/lib/escalation-target.ts` and `src/server/notify/` (`notify`, `resolveEscalationTargets`), `src/server/jobs/notify-tick.ts` (tick, stub digest and escalation handlers, `seedNotifyTicks`), `enqueueJobs` in the runner, route and dev poller seed the ticks, README note, approval reminder now uses the shared Manager-else-Admin rule. Tests: `tests/unit/notification.test.ts`, `tests/integration/notifications.test.ts`, probes in `tests/unit/tenant-guard.test.ts` and `tests/integration/portal-scope.test.ts`. Full `npm run verify` result is in the build report.
