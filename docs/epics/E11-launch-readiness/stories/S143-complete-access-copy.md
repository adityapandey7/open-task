---
id: S143
epic: E11
title: Put everything about a person in their access copy
status: done
ui: false
size: S
depends_on: [S93, S142]
mockup: ""
---

## User story
As an Admin, I want a person's access copy to hold everything the workspace stores about them, so that what the page promises ("a zip with everything the workspace holds about them") is true.

## Acceptance criteria
- **Given** a person who was sent emails and WhatsApp messages from the workspace **When** an access copy is made **Then** it holds them, with their text.
- **Given** such a message with a personal link (an approval or an invitation) **When** it is in a copy **Then** the link is taken out, because whoever has it can act as the person.
- **Given** a person's settings, saved views, followed tasks, assigned clients, repeating tasks, sender rules and sign-ins **When** a copy is made **Then** it lists them.
- **Given** a copy **When** it is opened **Then** no other person's messages and nothing of another workspace is in it.
- **Given** a new table or column that names a person **When** the tests run **Then** they fail until it is in the copy or on the list of what is left out, with the reason.

## Notes
- Found while writing the facts for S135.
- Left out on purpose, and said in the README: sign-in emails (they belong to no workspace and are deleted after a week), the text of comments by others, the addresses of people they invited, and uploaded files.
- Built in `src/server/identity/access-copy-store.ts`; `withoutPersonalLinks` in `src/lib/data-requests.ts` takes the links out. The list of columns that name a person is `COPY_OF` in `tests/integration/data-requests.test.ts`.
- No screen changes: the pages already say "everything".

## Test plan
- Unit: taking links out of a text and out of WhatsApp values.
- Integration: a copy of a person with one of each; the check of all columns that name a person.
- E2E (Playwright): the downloaded zip has the new files (`e2e/data-requests.spec.ts`).

## Checks (2026-12-24)
- `npm run verify` exit 0 on the first run: 4,315 unit and integration tests, 1,956 e2e tests (4 skipped), the performance budget.
- The column check finds columns by their usual endings (`user_id`, `membership_id`, `by_id`, `owner_id`, `author_id`, `recipient_id`, `actor_id`); one with another name is not noticed.
