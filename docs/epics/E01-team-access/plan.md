# E01 Team access — plan

Decided 2026-12-08 by Claude while working without approval gates. The user has not reviewed these choices.

## Approach
Chosen: **B**. An explicit data layer `forWorkspace(ctx)` with narrow methods, composite foreign keys and a fail-closed guard that asserts and throws, never rewrites.
Rejected: Prisma extension that injects `workspaceId` (misses nested writes and raw SQL); Postgres row-level security (departs from application-layer enforcement; can be added later).

## Order
S05, S06, S07, then S08, S09, S10, S11. UI stories (S08-S11) each wait for the user's mockup approval.

## S05 data scope
- Models: `Workspace`, global `User` (lowercase unique email), `Membership` (role, `deactivatedAt`, one per user). Enum `Role`: ADMIN, MANAGER, MEMBER, CLIENT, GUEST.
- Every tenant model has `workspaceId` and `@@unique([workspaceId, id])`; tenant relations use composite keys with `onDelete: Restrict`.
- Writes take scalar fields only: no nested `connect`/`create`, no `upsert`, no raw SQL, no caller-supplied `include`/`where`.
- `get`/`update`/`delete` throw the same `NotFoundError` for foreign and missing ids.
- ESLint bans importing the database client outside `src/server/{data,identity,email}`.
- `src/server/identity/` is the only unscoped lookup path.
- Reusable two-workspace isolation helper in `tests/support/`.

## S06 role policy
- Pure module: `scopeFor(role, action)`, `can(actor, action, facts)`, `assertCan`. Unknown or missing means denied.
- Manager "Yes" is limited to assigned clients; "own/assigned" means task owner, not watcher; Guest sees no internal comments; client task requests are denied (V2).

## S07 email adapter
- `OutboundEmail` outbox table; row written before delivery; failures recorded, not thrown; retry claims the row so it cannot double-send.
- Fake provider makes no network calls. `EMAIL_PROVIDER` defaults to `fake`.

## S08-S11 key decisions
- `next-auth@5.0.0-beta.32` (v5 is still beta; Auth.js was the user's choice) with `@auth/prisma-adapter`, database sessions, custom email provider, 15-minute links.
- `requireActor()` on every page, action and route; authorization does not rely on `proxy.ts`.
- Session reads under `<Suspense>`; no `"use cache"` on tenant data; no database queries at build time.
- Deactivation keeps the membership and deletes sessions; last-Admin guard in a serializable transaction.

## User decisions on sign-in (2026-12-08)
- S08 mockup approved; it sets the visual language.
- Sign-in links are sent to known users only. New workspaces use a separate sign-up route (S09). This replaces the open question about any email requesting a link.

## Test strategy
Policy and navigation as unit tests; isolation, outbox, tokens and last-Admin as integration tests; one Playwright test per UI criterion. `npm run verify` after each story.

## Open for the user
Application-layer isolation without RLS; one workspace per user; Guest abilities; styling library (all before S08).

## Risks
Auth.js beta; adapter compatibility with Prisma 7; the outbox stores sign-in links in plain text (S96 must redact or purge); mail scanners may consume single-use links.
