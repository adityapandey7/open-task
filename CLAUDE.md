# Project workflow guide

Web app built end to end with these skills: `/capture-requirements` → `/my-ship` (one story) or `/my-ship-epic` (a whole epic). `/my-ship-epic` automatically runs the retro at its end; it can also be run on demand with `/my-ship retro <EPIC_ID>` (or `/my-ship-retro <EPIC_ID>`). To change an epic's plan mid-flight, use `/my-ship-replan <EPIC_ID> <change>`; it analyzes impact, asks for approval, then updates epic/stories/plan (done stories are never rewritten — rework becomes new stories; changed UI resets to `mockup-pending`).

## Stack
Next.js (App Router) + TypeScript, Vitest (unit/integration), Playwright (e2e + visual checks).
Scaffolded by epic `E00-foundation`.

## Commands
- Setup: `npm ci`, copy `.env.example` to `.env`, `npm run db:up`, `npm run db:migrate`, `npx playwright install chromium`
- Database: `npm run db:up` / `npm run db:down` (Docker Postgres on `127.0.0.1:5434`)
- Dev: `npm run dev`
- Use the app on this computer only (starts Docker, the database, migrations, the app and its timed jobs): `npm run local`
- Typecheck: `npx tsc --noEmit`
- Lint: `npm run lint`
- Unit + integration: `npx vitest run` (one project: `--project unit` or `--project integration`; integration needs the database)
- E2E: `npx playwright test` (needs the database; serves a production build on port 3100, override with `E2E_PORT`)
- Performance budget (server timing tests run serially, then the Playwright `perf` project at 5,000 tasks): `npm run test:perf`. The timing tests are not part of a plain `npx vitest run`.
- Verify all (typecheck, lint, Vitest, Playwright, performance budget; stops at first failure): `npm run verify`
- New migration: `npx prisma migrate dev --name <name>`, then `npx prisma generate`. The new folder must sort after the last one in `prisma/migrations/`; `migrate dev` names it with today's date, so rename it before applying if it would sort earlier.
- Screenshots: `e2e/__screenshots__/` and `test-results/`
- Parallel epic in a git worktree (so two verify runs never share a folder): `git worktree add -b <branch> ../<folder> main`, copy `.env`, make `node_modules` a junction to the main folder's, copy `src/generated`, and set `NEXT_TURBOPACK_ROOT` to the folder that holds both (the parent of the two) before `npm run verify` or any build. Never edit `next.config.ts` for this. `npm run verify` refuses to start while another verify, Playwright or `next build` process is running (override: `VERIFY_GUARD=off`).

## Artifacts (markdown in repo)
- `docs/BACKLOG.md` — index of epics/stories and status
- `docs/epics/E##-slug/epic.md`, `plan.md`, `stories/S##-slug.md`, `mockups/S##-slug.html`
- `docs/epics/E##-slug/retro.md` — per-epic retro; `docs/RETRO.md` — running improvement log (reviewed at the start of each epic)
- Templates: `.claude/skills/_shared/`

Story status: `draft → ready → mockup-pending → mockup-approved → in-progress → done` (or `dropped`)
Story frontmatter: `id, epic, title, status, ui (true|false), size (S|M|L), depends_on, mockup`

## Rules
- Never implement a `ui: true` story before its mockup is approved by the user (status `mockup-approved`).
- Never mark a story `done` with failing typecheck, lint, or tests. For UI stories, Playwright e2e + screenshot review must also pass.
- Fix loops: max 3 iterations, then stop and report to the user.
- Report outcomes faithfully: failures, skipped steps, deviations.
- Edit files with the Edit tool, not one-off scripts, and do not run a formatter over files you did not otherwise change.
- Do not commit or push unless the user asks; `/my-ship*` may propose a commit message and ask.
- Keep stories small (S/M). Split anything larger during capture.
