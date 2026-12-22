# E11 plan (S91-S93): launch readiness, the in-app stories

Decision (2026-12-21, recommended options taken under the user's delegation, not reviewed by the user; the user said "continue till you complete the project"). Built on branch `e11-launch-readiness` in a separate worktree, because E10 is being built in the main folder by another chat. S90 depends on S89 (E10), so it waits for E10. S94-S98 need real accounts and are not built.

## Order
S92 (consent gate; every e2e fixture must accept the notice, so it lands first), then S91 (workspace export), then S93 (access and erasure; reuses S91's job and zip). Each UI story gets a mockup first (approved by delegation, recorded in DELEGATED-DECISIONS.md).

## Decisions (recommended options)
- D1: S93 has an `erasers` registry in `src/server/work/data-requests.ts`; E10's stored email text registers into it when E10 merges. S93 is marked done with an explicit note that E10 email text is pending until then. (Built with the merge into `main`, 2026-12-22: `src/server/work/message-eraser.ts`.)
- D2: a maintained MIT streaming zip library (licence and `npm audit` checked at install); fallback is a hand-written store-only zip.
- D3: the export holds names and emails of members but phone numbers only for the requesting Admin.
- D4: a download link lasts 24 hours; one live export per workspace; the download needs a signed-in Admin (no mailed secret).
- D5: the privacy notice is shown to every signed-in role including portal Clients; the no-login approval page links to it but is not blocked.
- D6: the last active Admin cannot be erased, and an Admin cannot erase themselves.
- D7: erasure anonymises identity and the subject's own free text; other people's text that mentions them is left and the screen says so.
- D8: the notice text is a labelled placeholder with a constant version; legal text is the user's to supply.

## S92 Privacy notice and consent records
Migration `20261224100000_consent_records`: global append-only `ConsentRecord` (user, kind PRIVACY_NOTICE or WHATSAPP, version, action, time). `src/lib/privacy-notice.ts` (version, text, `needsNotice`), `src/server/identity/consent-store.ts`. Gate enforced in `requireActor`, `requireViewer` and `requirePortalViewer` (layouts do not re-run), redirecting to `/privacy/accept`. WhatsApp withdrawal writes a record in the same transaction as `whatsappOptOutAt` and skips queued messages. Profile shows the notice version and time. e2e fixtures accept the notice through a helper.

## S91 Export all workspace data
Migration `20261224200000_workspace_exports`: tenant model `WorkspaceExport`. Action `workspaceExport.manage` (Admin). Job `export.workspace` writes one CSV per tenant model plus `data.json`, a README and the deliverable files into a zip kept in storage; `export.expire` removes it. Table list is driven by `MODEL_SCOPES`, with a unit test that fails for a model that is neither exported nor excluded. Download route re-checks Admin, workspace and expiry on every request and answers 404 alike for all denials. Page `/settings/export`.

## S93 Personal data requests and erasure
Migration `20261224300000_data_requests`: tenant model `DataRequest` (audit, no personal data after erasure) and a replaced activity trigger that allows only a redaction of `old_value` or `new_value` inside an erasure transaction. Actions `dataRequest.access` and `dataRequest.erase` (Admin). Access reuses S91's job per person. Erasure runs in one transaction under the workspace lock: anonymise User, deactivate Membership, redact the subject's own comments and descriptions, scrub invitations, outbound email and import cells, skip queued WhatsApp, delete notifications and sessions. Idempotent; the person's email must be typed to confirm. Page `/settings/data-requests`.

## Process
Migrations sort after E10's last one, `20261223120000_deliverable_source` (renamed at the merge). `--repeat-each=3` on new e2e specs, one Playwright runner at a time, Edit tool only, verify judged by exit code.
