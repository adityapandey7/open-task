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

After that, `npm run local` starts everything on this computer: Docker, the database,
its newest migrations and the app with its timed jobs, on http://localhost:3000.
Other computers cannot reach it. Use `npm run dev` while you change code.

## Creating a workspace locally

No email is really sent, unless you set up Resend
([deploy/README.md](deploy/README.md), part 6). Open http://localhost:3000/sign-up,
submit the form, then print the confirmation link:

```bash
npm run dev:link -- you@example.test
```

An address that already has an account gets an explanatory email and no link.
Sign-up is public; how often it can be asked for is limited (see below).

## Production

[deploy/README.md](deploy/README.md) puts the app on one server with Docker: HTTPS,
the app, its jobs and the database (E11 S94). `node scripts/check-deployment.mjs
<domain>` then checks it from outside. The Deployment workflow builds and starts the
same files on GitHub when they change.

## Signing in locally

Only existing users get a sign-in link. Create a workspace as above, or add a
user from the command line:

```bash
npm run dev:user -- you@example.test "Your Name"   # once
# open http://localhost:3000/sign-in and request a link, then:
npm run dev:link -- you@example.test               # prints the link
```

Auth.js (`next-auth` 5 beta) is used from the server only; its `/api/auth`
routes are deliberately not mounted. Protected pages, server functions and route
handlers call `requireActor()` from `src/server/auth/session.ts`.

Sign-in, sign-up and invitation emails are limited (`src/lib/rate-limits.ts`).
In production set `TRUSTED_PROXY_HOPS` to the number of your own proxies in
front of the app; while it is empty the limit per network address is off. The
security headers of every answer are in `src/lib/security-headers.ts`.

## Scheduled jobs

Reminders, digests and recurrences are rows in the `ScheduledJob` table
(`src/server/jobs`). `runDueJobs` claims each due job with a conditional UPDATE,
runs its handler (`src/server/jobs/handlers.ts`) and retries a failure after
1, 2, 4 and 8 minutes, then marks it FAILED after 5 attempts. A run that dies is
taken over when its 5-minute lease expires. Delivery is at-least-once, so a
handler writes its side effect and a "done" marker in one transaction (or is
idempotent on `job.dedupeKey`). `enqueueJob` is idempotent on `dedupeKey` and
accepts a caller's transaction. Local times use `nextRunAt(zone, rule, from)`
in `src/lib/dates.ts` (the workspace zone is Asia/Kolkata for now).

- **Production trigger.** `deploy/run-jobs.mjs` calls the route once a minute, as
  the `jobs` service of `deploy/compose.yml`. On a host without it, have a
  scheduler do the same:
  `curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://<app>/api/jobs/run`.
  It answers 401 without the exact `CRON_SECRET` (and always when it is unset),
  and 200 with a JSON summary (`claimed`, `done`, `retried`, `failed`, `errors`).
  Calling it more often than needed is harmless.
- **Notifications (E07).** The same every-minute call drives the notification
  tick. Each call makes sure every workspace has its `notify.tick` job for the
  current minute (`seedNotifyTicks`); a tick re-enqueues itself for the next
  minute under the key `notify.tick:<workspace>:<minute>` and, from 08:00
  Asia/Kolkata, schedules that day's digest job for each person and the day's
  escalation check, each under a once-only key, so repeated or concurrent calls
  create nothing extra. If the scheduler stops, nothing is scheduled until it
  runs again. Finished ticks are pruned after a day.
- **Stored files (E02 S108).** Once a day `storage.sweep` deletes files in
  `FILE_STORAGE_DIR` that are over 24 hours old and that no row of this
  database points at. Never let two databases share one storage folder: each
  would delete the other's files. When restoring a backup, restore the database
  and the folder together before the scheduler runs.
- **Development.** Set `JOBS_POLL_MS=5000` in `.env` to run due jobs inside
  `npm run dev` (off by default), or call the route with `curl` as above.
- **Test clock (e2e only).** The e2e server is started with `E2E_TEST_CLOCK=1`
  (set in `e2e/start-server.ts`; never set it elsewhere). Only then does the
  route honour `x-test-now: <ISO time>` as "now" and `x-test-job-prefix: <key
  prefix>` to run just one test's jobs, and the e2e-only handlers
  `e2e.record` / `e2e.flaky` (fails its first `payload.failTimes` attempts) get
  registered. Without the flag both headers are ignored. Later stories that
  need a controllable "now" or a forced failure reuse this (`src/server/jobs/test-clock.ts`).

## Checks

`npm run verify` runs typecheck, lint, Vitest and Playwright, and stops at the
first failure. It needs the database running.

Tests create their own `opentask_test_*` / `opentask_e2e_*` databases on the
server in `DATABASE_URL` and drop them afterwards. What a killed run left behind
is removed when a later run starts, once it is unused and over 24 hours old
(`TEST_DB_SWEEP=off` skips this); `npm run test:sweep` lists it without removing
anything, `npm run test:sweep -- --drop` removes the old ones now.

Playwright builds the app and serves it on port 3100. If that port is taken, set
`E2E_PORT`.
