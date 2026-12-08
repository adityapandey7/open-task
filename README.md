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

Before signing in, set `AUTH_SECRET` in `.env` (the command to generate one is in
`.env.example`). Keep `AUTH_URL` equal to the address you open the app on.

## Signing in locally

Only existing users get a sign-in link, and no email is really sent.

```bash
npm run dev:user -- you@example.test "Your Name"   # once
# open http://localhost:3000/sign-in and request a link, then:
npm run dev:link -- you@example.test               # prints the link
```

Auth.js (`next-auth` 5 beta) is used from the server only; its `/api/auth`
routes are deliberately not mounted. Protected pages, server functions and route
handlers call `requireActor()` from `src/server/auth/session.ts`.

## Checks

`npm run verify` runs typecheck, lint, Vitest and Playwright, and stops at the
first failure. It needs the database running.

Tests create their own `opentask_test_*` / `opentask_e2e_*` databases on the
server in `DATABASE_URL` and drop them afterwards.

Playwright builds the app and serves it on port 3100. If that port is taken, set
`E2E_PORT`.
