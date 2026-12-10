---
id: S45
epic: E05
title: Scheduled job runner
status: done
ui: false
size: S
depends_on: [S03]
mockup: ""
---

## User story
As a developer, I want reliable scheduled jobs, so that reminders, digests and recurrences run on time.

## Acceptance criteria
- **Given** a scheduled job **When** its time arrives (workspace time zone) **Then** it runs once.
- **Given** a failed or re-run job **When** retried **Then** it does not send duplicates.

## Notes
Assumed time zone Asia/Kolkata.

## Progress
- Built: `ScheduledJob` model and migration `20261212110000_job_runner`; `src/lib/jobs.ts` (claim/backoff rules); `src/server/jobs` (`enqueueJob`, `runDueJobs`, handlers registry, CRON_SECRET check, dev poll loop); `POST /api/jobs/run`; `src/instrumentation.ts` (`JOBS_POLL_MS`, off by default); `nextRunAt` in `src/lib/dates.ts`; README and `.env.example` notes.
- Test clock (one mechanism, reused by S46): `E2E_TEST_CLOCK=1` (set only in `e2e/start-server.ts`) makes the route honour `x-test-now` and `x-test-job-prefix` and registers the e2e-only handlers `e2e.record` / `e2e.flaky`; see `src/server/jobs/test-clock.ts`.
- ESLint: `src/server/jobs` added beside email/data as an allowed database importer; boundary tests extended.
- Tests: unit (`jobs`, `next-run-at`, `lint-boundary`), integration (`jobs`), e2e (`job-runner.spec.ts`).

## Test plan
- Unit: controllable clock, idempotency.
- E2E (Playwright): not applicable.
