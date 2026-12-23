---
id: S142
epic: E11
title: Correct a person's name or email address after they joined
status: done
ui: true
size: M
depends_on: [S40, S11, S93, S141]
mockup: "docs/epics/E11-launch-readiness/mockups/S142-correct-name-and-email.html"
---

## User story
As someone with an account, I want to correct my name and my email address, so that what is stored about me is right and I can still sign in when my address changes.

## Acceptance criteria
- **Given** My profile, as staff or as a client user **When** I change my name **Then** it is saved at once and shown everywhere my name is shown.
- **Given** My profile **When** I enter a new email address **Then** a link goes to the new address, a warning goes to the old one, and nothing changes until the link is used.
- **Given** that link **When** I open it and confirm, on any device **Then** I sign in with the new address, the old one no longer works, and I am signed out everywhere.
- **Given** a link that is older than 24 hours, was used, was replaced by a newer one or was cancelled **When** it is opened **Then** nothing changes and the page says why.
- **Given** the People page **When** an Admin changes the name or email address of an active team member **Then** the same rules apply; anyone else is refused.
- **Given** a new address that has an account in another workspace **When** it is entered **Then** the answer is the same as for a free address, and only the email to that address says that it cannot be used.
- **Given** a person who changed their name or address **When** they are erased **Then** the old ones are erased too, wherever they were stored.

## Notes
- **Why the old name and address are stored:** messages, invitations and received email hold them, and an erasure finds a person by them (S141). They are kept in one table, shown to nobody in the app, included in the person's access copy, and deleted by the erasure.
- A former address can belong to somebody else later. An erasure must then leave that person's messages alone.
- Messages that still wait go to the new address once it is confirmed. A pending invitation of the same workspace to the new address is deleted.
- The warning to the old address does not name the new one: that mailbox may be somebody else's.
- Asking is limited: 5 in an hour for each person and for each address.
- Client users correct their own details. An Admin cannot do it for them; they can deactivate and invite again.
- The mockup was shown to the user on 2026-12-24 and approved by delegation ("don't wait for my OK, build S142 after the mockup"), not reviewed.
- Built in `src/server/auth/details.ts` and `src/server/identity/details-store.ts`, the pages in `src/app/_components/profile/`, `src/app/(app)/people/details-dialog.tsx` and `src/app/confirm-email/`. Two new tables: `email_changes` (removed a week after the link ended) and `former_details`.
- If the email with the link did not go, "Send again" also sends the warning to the old address again: it may not have gone either.
- Not included: a deactivated person's details, and undoing a change with a link in the warning. An Admin can change the address back.

## Test plan
- Unit: the texts of the emails, the checks of the two fields (`tests/unit/email-change.test.ts`), former names in sent messages (`tests/unit/sent-text.test.ts`).
- Integration: asking, confirming, races, limits, who may, no hint about other workspaces (`tests/integration/details.test.ts`); erasure and access copy with former details (`tests/integration/data-requests.test.ts`).
- E2E (Playwright): one test for each criterion that can be seen, and the states of the mockup (`e2e/correct-details.spec.ts`).

## Checks (2026-12-24)
- `npm run verify` exit 0 on the first run: 4,310 unit and integration tests, 1,956 e2e tests (4 skipped), the performance budget.

## Screenshots (2026-12-24)
- Opened by the orchestrator, and as in the mockup: My profile as it opens (portal), waiting, not sent, both dialogs and Saving; the confirm page ready, failed, changed, expired, used and in use; the People page, its dialog, and both with an address that waits. Most at both sizes, one surface each.
- Not opened: the same states of the other surface (staff or portal), which use the same component. No picture was taken of a cancelled link; its text is checked by the test.
