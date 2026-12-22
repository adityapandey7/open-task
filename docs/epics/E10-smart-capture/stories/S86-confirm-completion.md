---
id: S86
epic: E10
title: Confirm reported completion
status: done
ui: true
size: M
depends_on: [S26, S85]
mockup: ""
---

## User story
As a Manager or task owner, I want to confirm reported completions, so that nothing closes without a person approving it.

## Acceptance criteria
- **Given** an emailed "Done" **When** processed **Then** the task stays open with a "Reported done - confirm" banner and appears in the confirmer's My Work.
- **Given** a permitted person clicks Confirm in the app **When** saved **Then** it completes and logs both reporter and confirmer.
- **Given** Dismiss **When** clicked **Then** the flag clears and status is unchanged.
- **Given** a Client **When** confirming **Then** it is denied.

## Notes
User decision: a "Done" reported by email or WhatsApp waits for a person to confirm in the app. Permitted confirmers (Admin, the client's Manager, or the task owner) are an assumption; whether an owner may confirm their own report is open. WhatsApp reports use the same flow (S88).

## Test plan
- Unit: flag lifecycle and permissions.
- E2E (Playwright): one test per acceptance criterion.

## Progress
- Built: confirm and dismiss (server-enforced: Admin or the client's Manager, never the reporter), History entries (`reportDecision`), "Report cleared" on any other completion, conflict/saving/error/stale/reporter states, "Awaiting confirmation" chip, My Work "To confirm" (Admin and Manager), two in-app notification events. Migration `20261222100000_report_decision` adds the two enum values.
- Deviations: notifications are in-app only (no email or WhatsApp, no preference); the decision and the status change are two History entries; the banner's "View reply" is a See History link; the list chip counts the viewer's own reports, My Work excludes them; removing a status that replaces it with a Done status (data `moveStatus`) does not clear the flag.
- Tests: `tests/unit/report-confirm.test.ts`, `tests/integration/report-confirm.test.ts`, `e2e/confirm-completion.spec.ts`.
