# E00 Foundation — plan

Decided 2026-12-08 by Claude after the user said "continue without my approval". The user has not reviewed these choices.

## Approach
Chosen: **A**. Scaffold with `create-next-app` in a scratch folder and copy selected files in; Docker Compose Postgres on `127.0.0.1:5434`; a throwaway database per test run.
Rejected: Testcontainers (extra dependency, slower); PGlite (differs from real Postgres).

## Decisions
- CI: GitHub Actions.
- Screenshots are gitignored and uploaded as CI artifacts.
- No styling library yet; decide before the first mockup (S08).
- Ports 5432 and 5433 belong to other software and are not touched.
- Newest package versions that satisfy each other's peer ranges; no `--force` or `--legacy-peer-deps`.
- Story order: S01, S02, S03, S04.
- Deviation from the workflow: one implementer run covers all four small, sequential stories, followed by one independent test run.

## Design
- **S01:** TypeScript strict, App Router, `src/`, npm, ESLint (`eslint .`), `.gitignore`, `.gitattributes` (LF), `.nvmrc`.
- **S02:** Vitest projects `unit` and `integration`; Playwright Chromium at 1280x800 and 390x844; production build on port 3100; screenshots in `e2e/__screenshots__/`.
- **S03:** `docker-compose.yml` (`name: open-task`, `postgres:18`), Prisma with one infrastructure table, a single client factory in `src/server/db.ts`, per-run `opentask_test_*` database, and a guard that refuses to drop or truncate any other database. E2E uses its own `opentask_e2e_*` database, created before the web server starts.
- **S04:** `npm run verify` (`scripts/verify.mjs`) runs typecheck, lint, Vitest, Playwright and stops at the first failure; `.github/workflows/ci.yml` runs it. Update the Commands section of `CLAUDE.md`.

## Test strategy
Each acceptance criterion is checked directly. S01 and S04 are checked from a clean copy of the files. S04's "CI marks the build failed" cannot be observed until the code is pushed.

## Before E01
Confirm the state of Auth.js (the planner recalls v5 staying in beta and the project moving under Better Auth; unverified).

## Outcome (2026-12-08)
- S01-S03 done. S04 in-progress until the workflow has run on GitHub.
- One bug found by the tester and fixed: `verify.mjs` exited 0 without running anything when invoked through a junction.
- Follow-ups: stale test/e2e databases are never swept; `npm audit` reports 3 high findings via the `prisma` CLI; concurrent Playwright runs in one checkout fail; `next.config.ts` keeps `cacheComponents` and `partialPrefetching` on and turns off Next's agent upgrade reminders (including security ones).
