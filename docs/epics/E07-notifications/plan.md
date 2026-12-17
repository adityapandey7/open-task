# E07 plan: Notifications

Decision (2026-12-12, chosen by the user in chat): approach A, the recommended defaults, and an enabling story S124 first. Change with `/my-ship-replan E07 <change>`.

## Approaches considered
- **A (chosen): event table written at the action, one pipeline.** A tenant `Notification` table (workspace, recipient membership, event kind, task id, actor id, `dedupeKey`, `createdAt`, `readAt`) is the in-app inbox and the source for sends. Each action (assign, mention, approval decision) inserts rows inside its own transaction, so a rolled-back action notifies nobody. One module `src/server/notify/` does recipients → own-action and Client suppression → preferences → channel fan-out (outbox email and WhatsApp rows queued in the same transaction, delivered after the commit, as S46 does). Digest and escalation reuse the same fan-out from scheduled jobs with deterministic dedupe keys.
- B: derive from `ActivityEntry` at read time. Rejected: no recipient or mention link for every case, read state needs a table anyway, digest and escalation still need once-only records, visibility recomputed per row.
- C: separate pipeline per story. Rejected: repeats preferences and dedupe four times.

## Story order
1. **S124** (new, no UI, M): notification pipeline, recurring tick, migration M1 (`Notification`), WhatsApp template slots, shared "client's Manager else Admin" helper lifted from `approval-reminder.ts`.
2. **S58** In-app notifications (depends S124): hooks for assign, mention, approval decision; bell and `/notifications`; access re-check on open.
3. **S59** Notification preferences: migration M2 (`NotificationPreference`), pure resolver, settings under `/profile`.
4. **S60** Instant email and WhatsApp alerts: new templates, subject `[#T-245]`, per preference and opt-in.
5. **S61** Daily digest (uses the tick from S124).
6. **S62** Overdue escalation (S, gets S61 as a dependency; split into owner alert and manager stage plus reset only if it passes M). Migration M3 only if a per-task state table is needed instead of `Notification.dedupeKey`.
Mockups for UI stories (S58–S62) designed ahead in the background; each approved before its build.

## Architecture and data decisions
- **Migrations** sort after `20261212190000_saved_views`; hand-create and apply with `migrate deploy`. M1 `Notification` (tenant, in `MODEL_SCOPES`, append-only except `readAt`). M2 `NotificationPreference` (tenant, sparse overrides keyed workspace, membership, event, channel; defaults in code in `src/lib/notification-prefs.ts`; no JSON column). Phone and WhatsApp opt-in stay on `User`; preference says "I want WhatsApp for this event", delivery still checks consent.
- **Hooks:** assignment in `tasks.ts` (create, update), `split.ts`, `bulk.ts`, `quick-add.ts`; mention in `insertComment`; approval decision once in the shared `decide` (covers staff, portal, link), notice to the task owner.
- **Timing:** a self-re-enqueueing `notify.tick` job per workspace (dedupe key per minute), working with the existing every-minute scheduler and the `x-test-now` clock. A tick creates one `digest` job per person per day and one escalation job per task per stage. README gets a note that the scheduler drives digests.
- **Access:** notifications are for the signed-in user only (no policy action, like My Work). Opening one re-runs the task visibility check; if it fails, no title, client or key shows (also in the list row). Digest and instant content are built through the same permitted-task filter the recipient would get. Deactivated recipients are skipped, and consent and deactivation are re-checked at delivery.
- **Portal:** Clients get no in-app inbox, instant events or digest in MVP (they keep E05 approval emails). The portal registry exposes none; a probe test is added; notify calls for a CLIENT recipient are rejected.
- **Own actions:** actor equals recipient is suppressed in the shared core, so every channel inherits it.
- **Once-only:** `Notification.dedupeKey` unique per recipient, event and source (`assign:<task>:<assignee>:<version>`, `mention:<comment>:<recipient>`, `decision:<approval>`; insert ON CONFLICT DO NOTHING). Digest `digest:<membership>:<IST date>`; empty day creates nothing. Escalation `escalate:owner|mgr:<task>:<dueDate>` (a re-dated task is a new cycle); jobs re-read the task and do nothing if Done, Parked or no longer overdue. Delivery follows S46 (claim, queue and write in one transaction, deliver after commit, log once per outcome).

## Defaults for open questions (chosen by the user)
- Digest 08:00 Asia/Kolkata every day including weekends; no quiet hours in MVP; escalation counts calendar days (N = 2); overdue means due before workspace-local today (same as My Work).
- Clients get no E07 events. Mentions stay staff-only; no portal mention work.
- Real providers and WhatsApp template approval are E11; only fakes in E07, so no story needs an outside account.

## Test strategy
- **Unit:** event-to-recipient mapping, own-action and Client suppression, preference resolution (digest on, only the three NT-3 events instant), subject format via `taskKey`, IST digest boundaries (23:59 vs 00:01, 07:59 vs 08:00), escalation timing and reset on re-date.
- **Integration (own-workspace assertions, 12+ hex random data):** hooks inside the action transaction (rollback creates nothing); duplicate tick or job run sends once, including two runners; two-workspace isolation; access-lost opens show nothing; deactivated recipient skipped; consent withdrawn after queuing gives SKIPPED; tenant-guard and portal-scope probes for new exports.
- **E2E (production build, `--repeat-each=3`, desktop and mobile):** one test per criterion; fake-provider records read from `outbound_emails` and `outbound_whatsapp` via the e2e DB helper; jobs driven by `POST /api/jobs/run` with `x-test-now` and the job prefix; a negative test that other changes (title, status, plain comment) send nothing.
- **Screenshots:** per state, cropped under about 4,000 px, each opened and checked. Test locators target the exact element.
- **Performance:** none new; the S57 budgets must still pass in the wrap-up verify.

## Open items (shown to the user)
- Real-provider templates and weekend/quiet-hours rules are post-MVP.
- New criterion to add to S58: what happens to unread items when a user is deactivated or loses access (skipped at delivery; shown without details).
