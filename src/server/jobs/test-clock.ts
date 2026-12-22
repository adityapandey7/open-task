// The one test-clock mechanism for production-build e2e (S45; S46 reuses it).
//
// When the server is started with E2E_TEST_CLOCK=1, a request may carry an
// `x-test-now` header (ISO 8601) and the runner uses that as "now". Without the
// flag the header is ignored, so a real deployment cannot be steered by it. The
// same flag registers the e2e-only job handlers (see handlers.ts) that let a
// test force a failure. e2e/start-server.ts sets the flag; nothing else should.

export const TEST_CLOCK_HEADER = "x-test-now";

type Env = Record<string, string | undefined>;

export const testClockEnabled = (env: Env = process.env) =>
  env.E2E_TEST_CLOCK === "1";

export const TEST_SCOPE_HEADER = "x-test-job-prefix";

/**
 * Under the flag, `x-test-job-prefix` limits a run to jobs whose dedupeKey
 * starts with it, so tests running in parallel (and `--repeat-each`) do not
 * run each other's jobs. Ignored without the flag.
 */
export function requestScope(
  headers: Headers,
  env: Env = process.env,
): string | undefined {
  return testClockEnabled(env) ? headers.get(TEST_SCOPE_HEADER) || undefined : undefined;
}

/** Under the flag, the approval page fails to read for this token (S44). */
export const FORCED_READ_FAILURE_TOKEN = "e2e-force-read-failure";

/** Throws, under the flag only, to let a test see a failed read (RETRO E04 #5). */
export function failReadForTest(token: unknown, env: Env = process.env): void {
  if (testClockEnabled(env) && token === FORCED_READ_FAILURE_TOKEN) {
    throw new Error("A read was made to fail by the e2e flag.");
  }
}

export const TEST_NOTICE_VERSION_HEADER = "x-test-notice-version";

/**
 * The privacy notice version in force for a request (E11 S92). Under the flag,
 * `x-test-notice-version` raises it, so a test can see the "new version" page
 * without the code holding a second version. Ignored without the flag, and never
 * below the real version.
 */
export function requestNoticeVersion(
  headers: Headers,
  real: number,
  env: Env = process.env,
): number {
  if (!testClockEnabled(env)) return real;
  const given = Number(headers.get(TEST_NOTICE_VERSION_HEADER));
  return Number.isInteger(given) && given > real ? given : real;
}

/** "Now" for a request: the header under the flag, otherwise the real time. */
export function requestNow(headers: Headers, env: Env = process.env): Date {
  if (testClockEnabled(env)) {
    const given = headers.get(TEST_CLOCK_HEADER);
    if (given) {
      const date = new Date(given);
      if (!Number.isNaN(+date)) return date;
    }
  }
  return new Date();
}
