---
id: S83
epic: E10
title: Match inbound email to a task
status: done
ui: false
size: S
depends_on: [S82]
mockup: ""
---

## User story
As a team member, I want replies matched to the right task, so that updates land where they belong.

## Acceptance criteria
- **Given** [#T-245] in the subject **When** matching **Then** that task is chosen.
- **Given** no ID but a known thread **When** matching **Then** the thread's task is chosen.
- **Given** neither **When** matching **Then** no existing task is updated; the sender mapping only suggests the client.
- **Given** a task ID from another workspace or one the sender may not access **When** matching **Then** it does not match.

## Notes
No AI content matching.

## Test plan
- Unit: one test per matching step and refusal.
- E2E (Playwright): not applicable.

## Progress
- Pure `extractTaskRef`, `threadIds`, `resolveMatch` in `src/lib/email-match.ts`; server side `src/server/inbound/match.ts` loads the candidates and decides reach with the app's own `findVisibleTask`, as the person the allowed sender is mapped to (active, not CLIENT/GUEST). A sender mapped only to a client or a domain has no person, so it never reaches an existing task.
- `ingest()` matches a read message before S82's create: a match is recorded as outcome UPDATED, reason `matched`, with the task, subject and text stored (attachment count only; files are not stored yet) and nothing on the task changes (S85 applies updates and sets REPORTED). A refused or missing match falls through to S82 (new Internal task, client from the sender mapping as a hint only).
- Thread lookup: the newest message of the workspace that has a task and whose stored provider/Message-ID matches an id in In-Reply-To/References. Mail we send (S85) is not recorded yet, so S85 must record its notification Message-IDs against the task for threads to match.
- New list wording: `match_failed` ("Matched a task but could not be filed on it"). Tests: `tests/unit/email-match.test.ts`, `tests/integration/email-match.test.ts`, capture and tenant-guard unit lists.
