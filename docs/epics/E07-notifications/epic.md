---
id: E07
slug: notifications
title: Notifications
status: done   # ready | in-progress | done
---

## Outcome
People are told what matters on their chosen channel.

## Scope
- NT-1 in-app, email, WhatsApp
- NT-2 daily digest (due today, overdue, waiting on them) as the default instead of per-change alerts
- NT-3 instant only for assigned to me, mentioned, approval decision
- NT-4 per-user settings per event and channel
- NT-5 escalation: overdue to owner, then manager after N days

## Out of scope
- Mobile push (needs V2 apps)
- NT-6 client approval reminders (S46 in E05)
- Real providers (E11)
- Editing the escalation interval (no story)

## Stories
- S124 — Notification pipeline and recurring tick (no UI, M)
- S58 — In-app notifications (UI, M)
- S59 — Notification preferences (UI, M)
- S60 — Instant email and WhatsApp alerts (UI, M)
- S61 — Daily digest (UI, M)
- S62 — Overdue escalation (UI, S)

## Assumptions (defaults chosen during drafting, not user decisions)
- No mobile push in MVP (shown to the user).
- Escalation to the manager after 2 days (shown to the user). No story lets an Admin change it.
- Workspace time zone is Asia/Kolkata (shown to the user).
- Escalation "manager" means the client's assigned Manager, else the Admin (not yet shown to the user).
- Escalations are scheduled messages, outside NT-3's instant list (not yet shown to the user).

## Open questions
- Digest send time, quiet hours, and whether weekends count for escalation.

## Defaults chosen 2026-12-12 (user, in chat)
Digest at 08:00 Asia/Kolkata every day; no quiet hours; escalation counts calendar days (N = 2); Clients get no E07 events.
