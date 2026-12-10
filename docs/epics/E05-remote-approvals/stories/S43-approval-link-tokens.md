---
id: S43
epic: E05
title: Secure approval link tokens
status: done
ui: false
size: M
depends_on: [S37]
mockup: ""
---

## User story
As an agency, I want approval links that are tightly scoped, so that approving without login stays safe.

## Acceptance criteria
- **Given** a token **When** used before expiry **Then** it grants only that approval to that recipient.
- **Given** an expired, tampered, revoked or superseded token **When** used **Then** it is refused.
- **Given** a decision already made with it **When** reused **Then** no second decision is recorded.
- **Given** a deactivated recipient **When** used **Then** it is refused.

## Notes
CP-3. Expiry period is an open question. No story lets anyone deactivate a client user yet (open question), so set that state directly in tests.

## Test plan
- Unit: one test per refusal case and scope.
- E2E (Playwright): not applicable.

## Progress
Built (2026-12-10):
- `ApprovalLinkToken` model (tenant, composite keys) and migration `20261212120000_approval_link_tokens`: hex-only hash check, and a trigger that revokes every link of an approval when it leaves PENDING (decide, withdraw, supersede, any future path), at the decision's own `decided_at`.
- `src/lib/approval-link.ts`: token shape, 14-day expiry, `approvalLinkState` (valid / decided / invalid).
- `src/server/identity/approval-link-store.ts`: `findApprovalLink(hash)`, the only unscoped lookup.
- Data layer: `approvalLinks` (create, hold, scope, revoke, markUsed); `approvals.decide` takes `via` (default PORTAL).
- `src/server/auth/approval-links.ts`: `approvalLinkSecret`, `hashApprovalLinkToken`, `mintApprovalLink` (inside a caller's transaction, for S42), `revokeApprovalLinks`, `resolveApprovalLink` (no side effects), `decideByApprovalLink` (synthetic CLIENT actor, re-checked under locks, `settleApproval(..., "TOKEN")`, marks the link used).
- `settleApproval` takes an optional `via`.
- `APPROVAL_LINK_SECRET` in `.env.example`.
- Tests: `tests/unit/approval-link.test.ts`, `tests/integration/approval-links.test.ts`; model lists updated in `database.test.ts` and `isolation.test.ts`.

Still missing: nothing in scope. The page (`/approve/<token>`), its portal-style read and registry entry are S44; minting on send is S42.
