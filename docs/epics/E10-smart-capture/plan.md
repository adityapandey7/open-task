# E10 Smart capture: plan

Decision (2026-12-20): approach A for every choice below. Chosen by the planner under the standing delegation (recommended options), not reviewed by the user. The planner did not read S80, S82 to S85, S87 and S89 in full; the story order below follows their `depends_on`.

## Approaches considered
- **Pipeline and fake adapter.** A (chosen): new `src/server/inbound/` with an `InboundEmailProvider` adapter like `src/server/email/provider.ts` (`INBOUND_PROVIDER`, default `fake`). One route `POST /api/inbound/email` checks a shared secret (`INBOUND_SECRET`, constant-time compare as in `src/server/jobs/cron-auth.ts`) and calls `ingest()`; a message row is written first so a crash can be resumed. B (rejected): store the raw payload and process in a job; disallowed senders' bodies would reach the database. C (rejected): a polled in-memory mailbox; cannot be fed from a production-build e2e.
- **Matching and parsing.** A (chosen): pure functions (`extractTaskRef`, `parseReply`, `resolveMatch`) over data already loaded, order: task ID in subject, then thread, then sender mapped to client. B (rejected): one regex pipeline in `ingest()`.
- **Recording changes.** A (chosen): reuse `ActivityEntry` and `ChangeSource.EMAIL`/`WHATSAPP`, add nullable `sourceMessageId` (the link to the original). B (rejected): a separate table that duplicates the feed.
- **WhatsApp.** A (chosen): one channel-agnostic `InboundMessage {channel, externalId, from, text, threadRef, attachments}`; WhatsApp adds an adapter and `POST /api/inbound/whatsapp`, everything after normalising is shared.

## Decisions on the epic's open questions
1. A reporter cannot confirm their own "Done". The confirmer is an Admin or the client's Manager (an Admin when there is no Manager). This replaces the epic assumption "or the task owner"; the server enforces it, the screen explains it. S86's criteria are checked against this when its mockup is made.
2. No bounce reply to unmatched email senders (backscatter, address probing). The Admin sees unmatched metadata (sender, time, reason) on the S80 screen. For WhatsApp only, an allowed number with an unclear task gets one "send the task ID" reply (S88); an unknown number gets nothing.

## Story order (by depends_on)
S80 forwarding addresses and allowed senders (UI) → S81 inbound pipeline, fake provider (no UI) → S84 reply parser (no UI; independent of S81) → S82 task from forwarded email (UI) → S83 match to a task (no UI) → S85 reply to a notification (UI) → S86 confirm reported completion (UI) → S87 WhatsApp reminders (UI) → S88 WhatsApp reply (UI) → S89 WhatsApp photo (UI).

## Data, API, architecture
- One migration per story that needs one, each folder sorting after the last. New models go in `MODEL_SCOPES`, the schema and the tenant-guard, isolation, database and portal-scope test lists; a Client sees none of the routes.
- `CaptureAddress` (workspace, optional project, unique 128-bit random token, active; rotating disables the old token). A task reply token is a signed HMAC value, no row.
- `AllowedSender` (workspace, kind EMAIL|DOMAIN|PHONE, lowercased value, optional client or person; unique per workspace, kind, value).
- `InboundMessage` (workspace, channel, external id, unique dedupe key, received at, hashed sender, outcome CREATED|UPDATED|REPORTED|UNMATCHED|REJECTED_SENDER|REJECTED_ADDRESS|DUPLICATE, reason, optional task). Subject and body text are stored only when the message is matched to a task.
- `ActivityEntry.sourceMessageId` (nullable; append-only behaviour must not change, checked by a database test). `Task.reportedDoneAt/By` for S86.
- Dedupe key: `sha256(channel + provider message id)`, else the `Message-ID` header, else a hash of sender, subject, date and body. The unique insert is the lock; P2002 returns 200.
- Routes answer 200 with an empty body for any valid-shaped request, 400 for a bad shape; bearer `INBOUND_SECRET`; body at most 1 MB (email) and 5 MB (WhatsApp media).
- `ingest()` order: dedupe insert, address token (unknown stores nothing), sender allow-list (rejected: metadata only, body dropped unread), match, parse, apply through the same task services the app uses, with `source` set.
- Rights: email can create a task, move a due date (only when the sender is the task owner or staff with edit rights) or raise "Reported done". It can never close, delete or reassign; the parser has no such intent. A sender mapped only to a client never updates an existing task.
- Retention: unmatched and rejected messages keep metadata only, pruned after 30 days by an `inbound.prune` job (assumed value). Deleting a task removes its message text.
- No auto reply to mail marked `Auto-Submitted`, `Precedence: bulk` or with an empty return path; our own notification mail forwarded back is ignored.

## Security
Random, rotatable tokens never logged in full. Allow-list is exact email or domain, case-insensitive; the adapter passes `authenticated` (SPF/DKIM) and false means REJECTED_SENDER (assumed; the fake sets it per test). Rate limits per workspace (60 messages per hour) and per sender (20 per hour), assumed values; excess is recorded with its reason, not processed. No AI, no fetching links, HTML stripped to text, attachments only for matched tasks under the existing upload rules. Never log phone numbers.

## Test strategy
- Unit: `extractTaskRef`, `parseReply` (quoted text stripped, "Done" only as the whole first line, "Need 2 more days", unclear input is UNKNOWN), match order, token and HMAC checks, dedupe key, rate limiter.
- Integration (assertions scoped to the test's own rows, 12+ hex random data): each S81 criterion, duplicate delivery twice and concurrently, email never closes, deletes or reassigns, client-only sender cannot update a task, two-workspace isolation, retention, rotated token stops working, `ActivityEntry` append-only still holds.
- E2E (production build, `--repeat-each=3`, both projects): a helper posts fake provider JSON with the bearer secret to `/api/inbound/*`; the test then reloads the UI and asserts the result. Each test sets up its own allowed sender.
- Mockups for UI stories (S80, S82, S85 to S89) are made by `mockup-designer` and approved by delegation, recorded in `docs/DELEGATED-DECISIONS.md`.

## Risks
- Resolving open question 1 changes an epic assumption (confirmer).
- The authenticated flag and the rate-limit numbers are assumptions, cheap to change before S81.
- Real providers differ on webhook shape and signatures; the adapter boundary keeps that in E11 (S97, S98).

## Resume here (written 2026-12-21 07:40)
- Done and verified (`npm run verify`, exit 0): S80, S81, S84. Nothing is committed.
- Next: S82 (UI). It needs its mockup first (`mockup-designer`, approved by delegation if the delegation still stands, else by the user), then the build. S83 depends on S82, so it follows; S85 to S89 after that.
- Carry-overs: S85 must add the `X-OpenTask-Notification` header to our notification mail; `ingest()` has a marked seam (after the row is recorded, when the verdict is readable) where S82 and S83 hook in; S83 and S85 reuse `parseReply` from `src/lib/reply-parser.ts`.
- Run verify with `E2E_PORT=3217` when other sessions share the database, and check first that no other runner is live in this folder.
- After S89: E10 wrap-up (full suite) and `/my-ship-retro E10`.
