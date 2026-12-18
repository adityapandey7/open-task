# E09 plan: Onboarding and data

Decision (2026-12-17, recommended options taken under the user's delegation, not reviewed by the user; the user said "you can start e09 also"): approach A. Change with `/my-ship-replan E09 <change>`. E09 is built after E08 (S70 needs S63 and S68).

## Approaches considered
- **A (chosen):** templates as typed TS data in `src/lib/templates/*.ts` with a `version`, applied in one workspace transaction; import persists `ImportBatch` and `ImportRow` (workspace-scoped) and runs in chunks of 200 rows through an `import.run` job; export is a streaming GET route handler. One migration, three small libraries; idempotent, resumable, auditable.
- B: templates in database tables. Rejected: two templates, no editor story, extra models and migrations.
- C: stateless import in one request. Rejected: no idempotent re-run or saved error report, and 5,000 rows in one request risks timeouts.

## Decisions on the planner's open questions (recommended options)
1. Template contents below are accepted (S72, S73 unblocked). An "SOP checklist" is a checklist on a starter task (S63 checklists belong to a task).
2. Imported tasks send no notifications (a batch path with the same checks as `createTask`, source `IMPORT`, no per-task assigned alerts).
3. Export has no custom-field columns in v1.
4. Export and import are Admin and Manager only (a Manager's import rows are limited to assigned clients; export uses the shared permitted-task filter, so a Manager sees only assigned clients).
5. The success-target measurement ("first project in under 10 minutes", approval rates) gets no story; dropped for the MVP.

## Story order and depends_on fixes
1. **S70** Template engine (no UI): add S67 and S14. `applyTemplate(actor, id, {clientName})`, Admin only, under the workspace lock; merge by name case-insensitively and never overwrite; adds only missing statuses and fails clearly if the total would pass 20; reuses an existing client or project and reports kept/created; fields from S68 and starter tasks from S63; if any field is created, `Workspace.advancedMode` turns on and the result says `advancedModeTurnedOn`; idempotent; all or nothing.
2. **S71** Pick a template during setup (UI): add S12 and S10. Shows the Advanced-mode notice only when the mode actually changed.
3. **S72** Marketing agency template, then **S73** Design/Development agency template.
4. **S74** Upload CSV or Excel (UI): replace S17 with S10 and the role policy. Own upload route like the deliverable route: 5 MB, 5,000 rows, 50 columns, first sheet only, `.csv` and `.xlsx` only, cap uncompressed size (zip bomb), never evaluate formulas, store parsed text only (sha256 of the file; the original is not kept).
5. **S75** Map columns and preview (UI): add S12, S13, S23, S11. Server-side against the real clients, people and statuses; flags unknown clients, people, statuses and bad dates per row.
6. **S76** Run import with error report (UI): add S15. Batch UPLOADED, MAPPED, RUNNING, DONE under a row lock; `@@unique([batchId, rowNumber])` so a re-run skips rows that have a `taskId`; a repeated file hash warns, does not block; error report downloadable as CSV with formula cells escaped.
7. **S77** Import from Google Sheets (UI): depends on S75 (not S76). Strict regex for the sheet id; we build the fetch URL ourselves (`.../export?format=csv`), `redirect: "manual"`, timeout and streamed size cap; a redirect to sign-in means "not shared"; behind an adapter faked in tests. No account or secret needed.
8. **S78** Export view to CSV and Excel, then **S79** PDF. `GET /api/export?<view query>&format=csv|xlsx|pdf`, keyset-paged `exportRows` (1,000 per page), cap 5,000 rows with a notice. Columns: Key, Title, Client, Project, Status, Owner, Priority, Start, Due, Approval, Tags, Visibility.

## Template contents (accepted)
Each template adds at most 4 statuses (7 + 4 of 20), 2 projects under the named client and 2 starter tasks with SOP checklists (Internal, first status, owned by the Admin, no due date).

**Marketing agency:** statuses Briefing (Not started), Awaiting assets (Waiting), Scheduled (Active), Published (Done); projects Monthly social media, Campaign launch; fields Channel (dropdown: Instagram, LinkedIn, Facebook, YouTube, Email, Blog), Content type (dropdown: Post, Reel, Story, Article, Ad, Newsletter), Campaign (text), Publish date (date); SOP "Publish a post": copy approved; assets attached; hashtags and links checked; client approval received; scheduled; results noted after 7 days; SOP "Monthly report": pull analytics; write highlights; add next-month plan; review; send to client.

**Design/Development agency:** statuses Backlog (Not started), In QA (Active), Blocked (Waiting), Released (Done); projects Website build, Brand and design system; fields Work type (dropdown: Design, Frontend, Backend, Content, Bug), Estimate in hours (number), Environment (dropdown: Staging, Production), Release date (date); SOP "Design handoff": final files exported; specs and fonts noted; components named; client signed off; shared with developers; SOP "Release checklist": tests pass; staging checked on phone and desktop; backup taken; deployed; smoke test; client told.

## Data and architecture
- One migration (`ImportBatch`, `ImportRow`), dated at or after E08's last folder. `ChangeSource.IMPORT` already exists. New models go in `MODEL_SCOPES` and the schema, tenant-guard, isolation, database and portal-scope test lists; a Client sees no import or export route (probe).
- Libraries: hand-written `src/lib/tabular.ts` for CSV (UTF-8 BOM, CRLF, RFC 4180 quoting, a leading `'` on text cells starting with `= + - @ TAB CR`); `read-excel-file` and `write-excel-file` for XLSX (not the npm `xlsx` package: stale with advisories); `pdfkit` (MIT) for PDF in `serverExternalPackages`, with one bundled OFL Unicode font. Check each licence at install and run `npm audit`.
- Perf: add `export: 500` ms to `SERVER_BUDGET_MS` (measured at 5,000 tasks, not raised to pass); the import job must not hold the notify tick; the numbering lock is held per chunk only.
- Projects require a client, so S71 with a client name creates the client first.

## Test strategy
- Unit: template validity (each template against the rules), tabular parse and write, CSV-injection escaping, column mapping, sheet-id parsing.
- Integration (own-workspace assertions, 12+ hex random data): apply is idempotent and all-or-nothing (injected failure after the statuses), status cap, Advanced mode flag, import re-run skips done rows, Manager limits, two-workspace isolation, export uses the permitted filter (Client and other workspace get nothing).
- E2E (production build, `--repeat-each=3`, desktop and mobile): one per criterion; import with fixture files; export downloads read back and checked (XLSX unzipped, no `<f>` element); tests use a test template, not the launch ones, so content edits do not break them.
- Mockups for UI stories (S71–S79) built in the background and approved by delegation, recorded in `docs/DELEGATED-DECISIONS.md`.
