---
id: S85
epic: E10
title: Reply to a notification email to update
status: done
ui: true
size: M
depends_on: [S60, S83, S84]
mockup: ""
---

## User story
As a task owner, I want to reply to a notification to update a task, so that I do not need to open the app.

## Acceptance criteria
- **Given** the owner replies "Need 2 more days" **When** processed **Then** the due date moves immediately, is logged, and shows the email source with a link.
- **Given** unclear text **When** matched **Then** it is added as an Internal comment and nothing else changes.
- **Given** a sender without edit rights or a client **When** replying **Then** no field changes.
- **Given** a reply asking to reassign or delete **When** processed **Then** neither happens.

## Notes
SC-2. User decision: a new due date from the owner applies immediately and is logged. A reported "Done" is handled by S86 and never closes the task by itself.

## Test plan
- Unit: permission checks per sender and intent.
- E2E (Playwright): one test per acceptance criterion with the fake inbound provider.

## Progress
Built (not committed). Migration `20261221200000_email_reply`: tasks.reported_done_at/by, activity_entries.source_message_id, outbound_emails headers/message_id/task_id.
- Notification emails to staff (assigned, decided, overdue to owner) carry `X-OpenTask-Notification`, a signed `Reply-To` (`reply+<n>.<workspace>.<hmac>@domain`, no table), a Message-ID stored bare on `outbound_emails` (thread match for SENT rows) and the reply hint. Digest is marked only. Clients get none.
- Ingest: a reply via the Reply-To address (sender = login email of an active member) or via the capture address (S83 match) goes through `src/server/inbound/reply.ts`: due +N calendar days (owner/edit rights, source EMAIL), Done raises Reported done (never closes), anything else an Internal comment, no-rights/closed change nothing (History note for owner/Admin, S80 row with Task column, no mail). Files stored under upload rules. Reply text pruned after 30 days.
- UI: History Email mark, View reply panel (open/loading/error/removed), Due date "Was ... Changed by email", Reported done banner/badge/list badge, in-task note, S80 Task column. No Confirm/Dismiss (S86).
- Deviations: token carries workspace id and number (not `T-305.<token>`); "See History" links open the History tab, panel is opened with View reply; no attachments list in the panel; no portal "Due date changed" line (portal shows the new date only); repeat Done records the reply but writes no second History entry.
