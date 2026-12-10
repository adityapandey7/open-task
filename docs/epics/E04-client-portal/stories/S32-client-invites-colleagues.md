---
id: S32
epic: E04
title: Client users invite colleagues
status: done
ui: true
size: S
depends_on: [S30]
mockup: "docs/epics/E04-client-portal/mockups/S32-client-invites-colleagues.html"
---

## User story
As a client user, I want to invite colleagues, so that my team can review work too.

## Acceptance criteria
- **Given** a permitted client user **When** inviting a colleague **Then** the new user joins the same company.
- **Given** a client **When** trying to set another company or an internal role **Then** it is rejected.

## Notes
Whether every client user is "permitted" or only a client admin is an open question.

## Test plan
- Unit: forced company and role values are rejected.
- E2E (Playwright): one test per acceptance criterion.

## Progress
- Server: `src/server/portal/people.ts` (`getPortalPeople`, `invitePortalColleague`, `resendPortalInvitation`, `cancelPortalInvitation`), built on S30 `inviteClientUser` and the S11 invite patterns. Company and role come from the actor's own membership; any input field other than `email` is refused.
- Pages: `/portal/people` (`src/app/(portal)/portal/people/`), "Your team" header link and drawer link in the portal shell; every active client user may invite.
- Registry (`src/server/portal/registry.ts`) lists the four new exports with probes, including a forged company/role invite probe.
- Tests: `tests/unit/portal-people.test.ts`, `tests/integration/portal-people.test.ts`, registry/scope probes, `e2e/portal-people.spec.ts` (one test per criterion plus the mockup states).
- Verify (2026-12-10): `npx tsc --noEmit` exit 0; `npm run lint` exit 0; `npx vitest run` exit 0 (53 files, 1163 tests); `npx playwright test` exit 0 (535 passed, 1 skipped, 5.5m).
- Status left as in-progress for the caller to update.

## Approval (2026-12-10)
Mockup approved by delegation, not reviewed by the user, with the choices in docs/DELEGATED-DECISIONS.md.
