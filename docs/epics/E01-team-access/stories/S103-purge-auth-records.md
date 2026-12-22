---
id: S103
epic: E01
title: Purge used and expired sign-up requests and link tokens
status: done
ui: false
size: S
depends_on: [S45, S101]
mockup: ""
---

## User story
As someone who once asked to sign up, I want my details removed when they are no longer needed, so that the product does not keep them for ever.

## Acceptance criteria
- **Given** a sign-up request or sign-in link that expired over 7 days ago, used or not **When** the daily job runs **Then** it is deleted.
- **Given** a session that has ended, or a request count (S101) a day past its window **When** the job runs **Then** it is deleted.
- **Given** a live link or session, or a link that ended within 7 days **When** the job runs **Then** it stays, and an old link still says "used" or "expired".
- **Given** the scheduler calls every minute **When** a day passes **Then** the job has run once.

## Notes
- `auth.prune` (handler `src/server/auth/prune.ts`, seeded in `src/server/jobs/auth-prune.ts` by the scheduler call) is for the whole installation, not a workspace.
- 7 days is an assumption, not a user decision (`LINK_KEEP_DAYS`).
- Not covered: the email outbox still holds the text of sign-in and sign-up emails, with the address and a dead link (S96). Approval links stay: they are part of an approval's history.

## Test plan
- Integration: each kind at its boundary, once a day, the test clock.
