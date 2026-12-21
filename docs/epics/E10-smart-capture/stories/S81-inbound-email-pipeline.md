---
id: S81
epic: E10
title: Inbound email pipeline with fake provider
status: done
ui: false
size: M
depends_on: [S07, S80]
mockup: ""
---

## User story
As an agency, I want incoming mail filtered safely, so that only selected senders are read.

## Acceptance criteria
- **Given** mail from a sender not allowed **When** received **Then** the body and attachments are discarded unread by the app.
- **Given** an unknown address **When** received **Then** nothing is stored.
- **Given** the same message twice **When** received **Then** it is processed once.
- **Given** an unmatched message **When** logged **Then** only metadata and reason are kept.

## Notes
Email text is stored only for matched tasks. A bounce reply to unmatched senders is an open question.

## Test plan
- Unit: pipeline tests with fake provider messages.
- E2E (Playwright): only the route's HTTP contract (`e2e/inbound-email.spec.ts`); no UI.

## Progress
Built (not set to done; not committed):
- `src/lib/inbound.ts` (pure: `InboundMessage`, `dedupeKey`, `hashSender`, `rateLimit` 60/h workspace and 20/h sender, `ignoreReason`, `tokenFromAddress`, `htmlToText`), `src/server/inbound/{provider,ingest,prune,auth}.ts`, route `POST /api/inbound/email`, `inbound.prune` job (handler in `jobs/handlers.ts`, enqueued once a day per workspace by the notify tick), data methods `inboundMessages.record/countProcessed/prune` and `allowedSenders.match`.
- Order in `ingest()`: address token (unknown or malformed: nothing stored), verdict (address off, unauthenticated, not on the allow-list, rate limits, auto/bulk/empty-return-path/own mail), then one insert under the unique dedupe key (P2002: duplicate, nothing else). Message text stays in memory; nothing is stored beyond metadata. Seam for S82/S83 is the marked comment in `ingest()`.
- `INBOUND_PROVIDER`, `INBOUND_SECRET` in `.env.example` and `e2e/start-server.ts`; `e2e/helpers/inbound.ts`.
- Tests: `tests/unit/inbound.test.ts`, `tests/integration/inbound.test.ts`, `e2e/inbound-email.spec.ts`.

Deviations: the dedupe key includes the workspace id (a global key would let one tenant block another's identical provider id); the verdict is decided before the insert (the row needs the workspace, so the plan's "insert first" is the single insert that carries the verdict); a DUPLICATE row is never written (the unique key leaves no room), the enum value stays unused; auto and own mail is stored as UNMATCHED with reason `auto_mail`, `own_mail` or `empty`; our notifications do not yet carry the `X-OpenTask-Notification` header the check looks for (S85 adds it); eslint config lets `src/server/inbound` import the db client and identity.
