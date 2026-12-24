---
id: S146
epic: E11
title: Ask for the deletion of a workspace, wait 14 days, and cancel it
status: done
ui: true
size: M
depends_on: [S145, S91]
mockup: "docs/epics/E11-launch-readiness/mockups/S146-delete-workspace.html"
---

## User story
As an Admin, I want to ask for the deletion of our workspace and be able to stop it for a while, so that our data is really gone when we leave, but never by mistake or because of one person.

## Acceptance criteria
- **Given** Settings **When** an Admin opens Delete workspace **Then** the page says what is deleted, what stays, and when, and offers the export first.
- **Given** the dialog **When** the name of the workspace is not typed exactly **Then** nothing can be asked for.
- **Given** an Admin who confirms **When** it is saved **Then** the deletion has a date 14 days later, nothing is deleted yet, and every Admin gets an email.
- **Given** a workspace that waits for its deletion **When** a team member works in it **Then** everything works as before and every page says the date.
- **Given** the waiting time **When** any Admin cancels **Then** nothing is deleted, the notice goes away, and every Admin gets an email.
- **Given** one day before the date **When** the reminder is due **Then** every Admin gets one email.
- **Given** the date **When** it comes **Then** everyone is signed out, the workspace is deleted (S145), and every Admin gets a last email.
- **Given** anyone who is not an Admin **When** they open the page or call its actions **Then** they are refused.

## Notes
- The user approved the mockup on 2026-12-24 ("Approve and build"), with these choices in it: 14 days; one Admin is enough to ask and one to cancel; the workspace stays usable while it waits; client users are not told by the app, and the page tells the Admin to do it.
- The addresses for the last email are read before the deletion, and that email is the only one kept, for 7 days like sign-in emails.

## Test plan
- Unit: the date, the check of the typed name, the texts of the emails.
- Integration: who may, two Admins at once, cancel against the job, one reminder only.
- E2E (Playwright): each criterion that can be seen, and the states of the mockup.

## Progress (2026-12-24)
- Built in `src/app/(app)/settings/delete-workspace/`, with the notice in `src/app/(app)/_components/deletion-notice.tsx`.
- Tests: `tests/unit/workspace-deletion.test.ts`, `tests/integration/workspace-deletion.test.ts`, `e2e/delete-workspace.spec.ts`.
- Different from the mockup: see "E11 S145 and S146" in `docs/DELEGATED-DECISIONS.md`.

## Checks (2026-12-24)
- `npm run verify` exit 0 (numbers in S145).

## Screenshots (2026-12-24)
- Opened by the orchestrator beside the mockup. Desktop: settings, the page, the dialog as it opens, wrong name, saving, waiting, cancelled, not cancelled, notice for an Admin, denied, loading, error. Mobile: the page, the dialog saving and not saved, waiting, notice for others, loading.
- After the first look these were corrected: the colour of the date and of the dialog's text, some gaps, the order of the dialog's buttons on a phone, the grey button while it saves.
- Not opened: the other size of the states above. The emails have no screenshot; their texts are compared in the unit test.
