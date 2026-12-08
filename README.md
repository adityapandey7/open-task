# Open Task

## Setup

Needs Node (see `.nvmrc`) and Docker.

```bash
npm ci
cp .env.example .env
npm run db:up        # Postgres on 127.0.0.1:5434
npm run db:migrate
npx playwright install chromium
npm run dev
```

## Checks

`npm run verify` runs typecheck, lint, Vitest and Playwright, and stops at the
first failure. It needs the database running.

Tests create their own `opentask_test_*` / `opentask_e2e_*` databases on the
server in `DATABASE_URL` and drop them afterwards.

Playwright builds the app and serves it on port 3100. If that port is taken, set
`E2E_PORT`.
