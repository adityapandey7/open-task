---
id: S88
epic: E10
title: WhatsApp reply-to-update
status: done
ui: true
size: M
depends_on: [S86, S87]
mockup: ""
---

## User story
As a staff member, I want to reply on WhatsApp to update a task, so that updating takes seconds.

## Acceptance criteria
- **Given** a reply to a single-task reminder from the registered number **When** "Done" is sent **Then** the S86 confirmation is raised and the task stays open.
- **Given** "Need 2 more days" from the owner **When** processed **Then** the due date moves immediately and is logged with source "WhatsApp".
- **Given** an unknown number **When** it messages **Then** nothing is read into any task.
- **Given** the task cannot be determined **When** processed **Then** the sender is asked for the task ID.

## Notes
SC-3. User decisions: "Done" waits for a person to confirm in the app; a new due date from the owner applies immediately and is logged. Parsing uses S84.

## Test plan
- Unit: number mapping, task resolution, intents.
- E2E (Playwright): one test per UI-observable criterion with the fake provider.

## Progress
- Built with S87. `POST /api/inbound/whatsapp` (bearer `INBOUND_SECRET`, 5 MB cap, 400 over the cap as for email), adapter `src/server/inbound/whatsapp-provider.ts` (fake, `WHATSAPP_PROVIDER`), pipeline `src/server/inbound/whatsapp.ts` reusing `applyReply`. The number is derived on read from the staff profile (`mayReadReplies`: opted in AND `whatsapp_replies_reviewed_at` set by Save under the new text). Report source stored on the task (`reported_done_via`).
- Deviation: a number that belongs to nobody at all stores nothing (no workspace to attach the metadata to), so "Number not registered" in S80 appears only for a known user who is not registered (client user, deactivated, WhatsApp off, text not yet reviewed). No reply either way.
- The once-an-hour ask counts `task_id_request` rows per user and is not atomic under concurrent messages.
- Not built: the "In reply to reminder for T-xxx" line in the message panel; "View message" inside the banner (it keeps "See History"); the optional confirmation reply (not planned).
- Tests: `tests/unit/whatsapp-reply.test.ts`, `tests/integration/whatsapp-inbound.test.ts`, `e2e/whatsapp-reply.spec.ts`; existing unit/integration/e2e expectations updated (notification-prefs, whatsapp-provider, capture, portal-scope registry).
