// The rules of the job runner, without the database. src/server/jobs expresses
// the same claim rule as a conditional UPDATE; keep the two in step.

export const MAX_ATTEMPTS = 5;
/** How long a claimed job may run before another runner may take it over. */
export const LEASE_MS = 5 * 60_000;
const BASE_BACKOFF_MS = 60_000;

export type JobStatus = "PENDING" | "RUNNING" | "DONE" | "FAILED";

export interface JobState {
  status: JobStatus;
  attempts: number;
  runAt: Date;
  leaseUntil: Date | null;
}

/** Wait after the given (1-based) failed attempt: 1, 2, 4, 8 minutes. */
export const backoffMs = (attempts: number) =>
  BASE_BACKOFF_MS * 2 ** Math.max(0, attempts - 1);

/** A due PENDING job, or a RUNNING one whose lease has run out; never past the cap. */
export function isClaimable(job: JobState, now: Date): boolean {
  if (job.attempts >= MAX_ATTEMPTS) return false;
  if (job.status === "PENDING") return job.runAt <= now;
  if (job.status === "RUNNING") {
    return job.leaseUntil !== null && job.leaseUntil <= now;
  }
  return false;
}

/** A RUNNING job that lost its lease with no attempts left. */
export function isExhausted(job: JobState, now: Date): boolean {
  return (
    job.status === "RUNNING" &&
    job.attempts >= MAX_ATTEMPTS &&
    job.leaseUntil !== null &&
    job.leaseUntil <= now
  );
}

/** What happens to a job whose `attempts`-th attempt failed at `now`. */
export function afterFailure(
  attempts: number,
  now: Date,
): { status: "PENDING"; runAt: Date } | { status: "FAILED" } {
  return attempts >= MAX_ATTEMPTS
    ? { status: "FAILED" }
    : { status: "PENDING", runAt: new Date(now.getTime() + backoffMs(attempts)) };
}
