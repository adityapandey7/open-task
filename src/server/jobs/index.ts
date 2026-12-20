// Scheduled jobs. ScheduledJob is a system table, so this uses the unscoped
// client (like the email outbox) and callers decide who may enqueue or run.
//
// A job is claimed by one conditional UPDATE (due PENDING, or RUNNING with an
// expired lease), so concurrent runners cannot both take it. The lease means a
// crashed run is picked up later. Delivery is at-least-once: a handler must make
// its side effect and a "done" marker in one transaction, or be idempotent on
// `job.dedupeKey`, so that a retry cannot send twice.
import type {
  Prisma,
  PrismaClient,
  ScheduledJob,
} from "../../generated/prisma/client";
import {
  afterFailure,
  LEASE_MS,
  MAX_ATTEMPTS,
} from "../../lib/jobs";
import { defaultDbClient } from "../db";

export type { ScheduledJob };

export interface JobContext {
  now: Date;
  db: PrismaClient;
}

export type JobHandler = (job: ScheduledJob, context: JobContext) => Promise<void>;
export type JobHandlers = Record<string, JobHandler>;

export interface EnqueueJob {
  kind: string;
  /** Unique across all jobs; enqueueing the same key twice creates one job. */
  dedupeKey: string;
  runAt: Date;
  payload?: Prisma.InputJsonValue;
  workspaceId?: string;
}

/** A client or an interactive transaction (`db.$transaction(async (tx) => ...)`). */
export type JobStore = Pick<PrismaClient, "scheduledJob">;

/**
 * Adds a job unless one with the same dedupeKey exists. Pass a transaction to
 * enqueue atomically with the caller's own writes; a duplicate does not abort it.
 * Returns the stored job and whether this call created it.
 */
export async function enqueueJob(
  job: EnqueueJob,
  store: JobStore = defaultDbClient(),
): Promise<{ job: ScheduledJob; created: boolean }> {
  const { kind, dedupeKey, runAt, payload = {}, workspaceId } = job;
  if (!kind || !dedupeKey || !(runAt instanceof Date) || Number.isNaN(+runAt)) {
    throw new Error("A job needs a kind, a dedupeKey and a valid runAt.");
  }
  // ON CONFLICT DO NOTHING: a clash does not poison a surrounding transaction.
  const { count } = await store.scheduledJob.createMany({
    data: [{ kind, dedupeKey, runAt, payload, workspaceId }],
    skipDuplicates: true,
  });
  const stored = await store.scheduledJob.findUniqueOrThrow({
    where: { dedupeKey },
  });
  return { job: stored, created: count === 1 };
}

/**
 * Adds many jobs in one statement, skipping any whose dedupeKey exists. Returns
 * how many were created. For work that is scheduled again and again (the
 * notification tick), where one query per job would be wasteful.
 */
export async function enqueueJobs(
  jobs: EnqueueJob[],
  store: JobStore = defaultDbClient(),
): Promise<number> {
  if (jobs.length === 0) return 0;
  for (const { kind, dedupeKey, runAt } of jobs) {
    if (!kind || !dedupeKey || !(runAt instanceof Date) || Number.isNaN(+runAt)) {
      throw new Error("A job needs a kind, a dedupeKey and a valid runAt.");
    }
  }
  const { count } = await store.scheduledJob.createMany({
    data: jobs.map(({ kind, dedupeKey, runAt, payload = {}, workspaceId }) => ({
      kind,
      dedupeKey,
      runAt,
      payload,
      workspaceId,
    })),
    skipDuplicates: true,
  });
  return count;
}

/** Where one job stands: for a screen that says when its next try is. */
export interface JobProgress {
  status: ScheduledJob["status"];
  attempts: number;
  runAt: Date;
}

/**
 * The progress of the job with this key in this workspace; null if there is
 * none. Never its payload or its error text.
 */
export async function jobProgress(
  workspaceId: string,
  dedupeKey: string,
  db: PrismaClient = defaultDbClient(),
): Promise<JobProgress | null> {
  if (typeof workspaceId !== "string" || workspaceId === "" || typeof dedupeKey !== "string" || dedupeKey === "") {
    return null;
  }
  return db.scheduledJob.findFirst({
    where: { workspaceId, dedupeKey },
    select: { status: true, attempts: true, runAt: true },
  });
}

/**
 * Whether a job of this kind in this workspace, with a key starting with
 * `keyPrefix`, is still going to run: waiting (with attempts left) or running
 * (with attempts left, or a lease that has not run out). A chain of jobs that
 * make each other (the import run) is alive while any of its jobs is.
 */
export async function hasLiveJob(
  workspaceId: string,
  kind: string,
  keyPrefix: string,
  now: Date,
  db: PrismaClient = defaultDbClient(),
): Promise<boolean> {
  if (!workspaceId || !kind || !keyPrefix) return false;
  const job = await db.scheduledJob.findFirst({
    where: {
      workspaceId,
      kind,
      dedupeKey: { startsWith: keyPrefix },
      OR: [
        { status: "PENDING", attempts: { lt: MAX_ATTEMPTS } },
        {
          status: "RUNNING",
          OR: [{ attempts: { lt: MAX_ATTEMPTS } }, { leaseUntil: { gt: now } }],
        },
      ],
    },
    select: { id: true },
  });
  return job !== null;
}

export interface RunSummary {
  claimed: number;
  done: number;
  retried: number;
  failed: number;
  /** Problems the runner itself met (never thrown). */
  errors: string[];
}

export interface RunOptions {
  /** The clock: a date, or a function read for every job (injectable in tests). */
  now?: Date | (() => Date);
  handlers: JobHandlers;
  db?: PrismaClient;
  /** Most jobs to claim in one call. */
  limit?: number;
  leaseMs?: number;
  /**
   * Only run jobs whose dedupeKey starts with this. Used by e2e (through the
   * test clock's scope header) so parallel tests do not run each other's jobs.
   */
  dedupePrefix?: string;
}

const MAX_ERROR_LENGTH = 1000;
const BATCH = 20;

function describeFailure(error: unknown): string {
  let text: string;
  try {
    text = String(error instanceof Error ? error.message : error);
  } catch {
    text = "Unknown job error";
  }
  return text.replaceAll("\0", "").slice(0, MAX_ERROR_LENGTH).toWellFormed();
}

const claimable = (
  now: Date,
  dedupePrefix?: string,
): Prisma.ScheduledJobWhereInput => ({
  ...(dedupePrefix ? { dedupeKey: { startsWith: dedupePrefix } } : {}),
  attempts: { lt: MAX_ATTEMPTS },
  OR: [
    { status: "PENDING", runAt: { lte: now } },
    { status: "RUNNING", leaseUntil: { lte: now } },
  ],
});

/**
 * Runs the jobs that are due at `now`, one at a time. Never throws: a handler
 * failure schedules a retry (backoff, then FAILED after MAX_ATTEMPTS) and
 * runner trouble is reported in the summary.
 */
export async function runDueJobs(options: RunOptions): Promise<RunSummary> {
  const summary: RunSummary = {
    claimed: 0,
    done: 0,
    retried: 0,
    failed: 0,
    errors: [],
  };
  try {
    const { handlers, limit = 50, leaseMs = LEASE_MS, dedupePrefix } = options;
    const db = options.db ?? defaultDbClient();
    const clock = options.now ?? (() => new Date());
    const read = () => (typeof clock === "function" ? clock() : clock);

    // A job that lost its lease with no attempts left will never run again.
    const swept = await db.scheduledJob.updateMany({
      where: {
        ...(dedupePrefix ? { dedupeKey: { startsWith: dedupePrefix } } : {}),
        status: "RUNNING",
        attempts: { gte: MAX_ATTEMPTS },
        leaseUntil: { lte: read() },
      },
      data: {
        status: "FAILED",
        leaseUntil: null,
        lastError: "Lease expired after the last attempt.",
      },
    });
    summary.failed += swept.count;

    while (summary.claimed < limit) {
      const candidates = await db.scheduledJob.findMany({
        where: claimable(read(), dedupePrefix),
        orderBy: [{ runAt: "asc" }, { createdAt: "asc" }],
        take: Math.min(BATCH, limit - summary.claimed),
        select: { id: true },
      });
      if (candidates.length === 0) break;

      let progressed = false;
      for (const { id } of candidates) {
        if (summary.claimed >= limit) break;
        const now = read();
        // One conditional UPDATE: only one concurrent runner can win the row.
        const [job] = await db.scheduledJob.updateManyAndReturn({
          where: { id, ...claimable(now, dedupePrefix) },
          data: {
            status: "RUNNING",
            attempts: { increment: 1 },
            leaseUntil: new Date(now.getTime() + leaseMs),
          },
        });
        if (!job) continue;
        progressed = true;
        summary.claimed += 1;
        try {
          await finish(db, job, now, handlers, summary);
        } catch (error) {
          // The row stays RUNNING; its lease will expire and it is retried.
          summary.errors.push(`${job.id}: ${describeFailure(error)}`);
        }
      }
      if (!progressed) break;
    }
  } catch (error) {
    summary.errors.push(describeFailure(error));
  }
  return summary;
}

async function finish(
  db: PrismaClient,
  job: ScheduledJob,
  now: Date,
  handlers: JobHandlers,
  summary: RunSummary,
) {
  let failure: string | null = null;
  try {
    const handler = Object.hasOwn(handlers, job.kind) ? handlers[job.kind] : null;
    if (!handler) throw new Error(`No handler for job kind "${job.kind}".`);
    await handler(job, { now, db });
  } catch (error) {
    failure = describeFailure(error);
  }
  // Outside the try: if this write fails the row stays RUNNING and is taken
  // over after its lease, rather than being marked on a guess. Fenced on
  // `attempts` so a run that lost its lease cannot overwrite the newer one.
  const mine = { id: job.id, status: "RUNNING", attempts: job.attempts } as const;
  if (failure === null) {
    const { count } = await db.scheduledJob.updateMany({
      where: mine,
      data: { status: "DONE", leaseUntil: null, lastError: null },
    });
    if (count === 1) summary.done += 1;
    return;
  }
  const next = afterFailure(job.attempts, now);
  const { count } = await db.scheduledJob.updateMany({
    where: mine,
    data: { ...next, leaseUntil: null, lastError: failure },
  });
  if (count === 1) {
    if (next.status === "FAILED") summary.failed += 1;
    else summary.retried += 1;
  }
}
