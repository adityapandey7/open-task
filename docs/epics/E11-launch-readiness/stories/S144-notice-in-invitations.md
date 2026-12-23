---
id: S144
epic: E11
title: Link the privacy notice in invitation emails
status: done
ui: false
size: S
depends_on: [S92, S11]
mockup: ""
---

## User story
As a person who is invited, I want the invitation to say where I can read how my data is used, so that I know it before I join, because someone else entered my email address.

## Acceptance criteria
- **Given** a team or a client invitation **When** the email is sent **Then** it has a link to the privacy notice, after the link to join.
- **Given** an invitation that is sent again **When** the email arrives **Then** it has the link too.
- **Given** a person who is not signed in **When** they open that link **Then** they can read the notice, with nothing to accept.

## Notes
- Found while writing the facts for S135.
- The link has no token and says nothing about who opens it.
- The email that tells someone their address is already in use gets no link: that person has an account, and must accept the notice to use it.
- The notice itself is still placeholder text until S135, and says so.
- No screen changes. Everyone must still accept the notice after joining (S92).

## Checks (2026-12-24)
- `npm run verify` exit 0 on the second run: 4,315 unit and integration tests, 1,958 e2e tests (4 skipped), the performance budget.
- After the fix below, the test files that write to the shared database passed together 5 times out of 5.

## Failed full check (2026-12-24)
- The first `npm run verify` stopped at Vitest: 4,314 passed, 1 failed, "rejects upsert and relation writes before they reach the database" in `tests/integration/isolation.test.ts`. The later steps did not run.
- Root cause, not in this story's code: the test compared every membership in the database before and after, and six test files share that database. `tests/integration/whatsapp.test.ts` added a membership in between; the extra row was a MEMBER in a workspace that is not the test's own.
- Fix: the four comparisons of that kind in the file now read only the two workspaces that every tried write is aimed at. The rule was already in `docs/RETRO.md` (E05 #2); a fifth place in the file had been fixed before.

## Test plan
- Integration: the whole text of a team invitation, of a client invitation and of one sent again; none in the "already in use" email (`tests/integration/team.test.ts`, `tests/integration/client-users.test.ts`).
- E2E (Playwright): an invited person opens the link from the email without signing in (`e2e/invite-team.spec.ts`).
