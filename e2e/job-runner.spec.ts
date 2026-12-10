// S45: the scheduled job runner, through POST /api/jobs/run on the production
// build. "Now" is set with the test clock (x-test-now), so nothing waits.
//
// No UI. A call runs every due job in the shared E2E database, so each test
// gives its jobs a unique dedupeKey prefix and sends it as x-test-job-prefix
// (part of the test clock, honoured only under the e2e flag); parallel workers
// and --repeat-each then cannot run each other's jobs.
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { query } from "./auth-db";
import { nextRunAt } from "../src/lib/dates";

const secret = () => process.env.E2E_CRON_SECRET!;
const auth = () => ({ authorization: `Bearer ${secret()}` });
const route = "/api/jobs/run";

interface Row {
  status: string;
  attempts: number;
  last_error: string | null;
}

async function enqueue(kind: string, runAt: Date, payload: object = {}) {
  const dedupeKey = `e2e-${randomUUID()}`;
  await query(
    `INSERT INTO scheduled_jobs (id, kind, dedupe_key, payload, run_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, now())`,
    [randomUUID(), kind, dedupeKey, JSON.stringify(payload), runAt],
  );
  return dedupeKey;
}

const job = async (dedupeKey: string) =>
  (
    await query<Row>(
      "SELECT status, attempts, last_error FROM scheduled_jobs WHERE dedupe_key = $1",
      [dedupeKey],
    )
  )[0];

/** How many times the e2e handler recorded this job's side effect. */
const effects = async (dedupeKey: string) =>
  (
    await query<{ value: string }>("SELECT value FROM app_meta WHERE key = $1", [
      `e2e-job:${dedupeKey}`,
    ])
  ).map((row) => row.value);

/** Calls the route as of `now`, running only the jobs whose key starts with `key`. */
const runner =
  (request: import("@playwright/test").APIRequestContext, key: string) =>
  (now: Date) =>
    request.post(route, {
      headers: {
        ...auth(),
        "x-test-now": now.toISOString(),
        "x-test-job-prefix": key,
      },
    });

test.describe("a scheduled job runs once when its time arrives", () => {
  test("at the workspace-local time, and not again on later calls", async ({
    request,
  }) => {
    // 09:00 in the workspace time zone (Asia/Kolkata) on the first day after
    // an arbitrary far-future instant.
    const from = new Date("2041-06-01T00:00:00Z");
    const due = nextRunAt("Asia/Kolkata", { every: "day", time: "09:00" }, from);
    expect(due.toISOString()).toBe("2041-06-01T03:30:00.000Z");
    const key = await enqueue("e2e.record", due);
    const run = runner(request, key);

    const early = await run(new Date(due.getTime() - 1000));
    expect(early.status()).toBe(200);
    expect(await early.json()).toMatchObject({ claimed: 0 });
    expect((await job(key)).status).toBe("PENDING");
    expect(await effects(key)).toEqual([]);

    const onTime = await run(due);
    expect(onTime.status()).toBe(200);
    expect(await onTime.json()).toMatchObject({ claimed: 1, done: 1 });
    expect(await job(key)).toMatchObject({ status: "DONE", attempts: 1 });
    expect(await effects(key)).toEqual(["1"]);

    // Calling again, now or much later, does not run it a second time.
    await run(due);
    await run(new Date(due.getTime() + 30 * 86_400_000));
    expect(await job(key)).toMatchObject({ status: "DONE", attempts: 1 });
    expect(await effects(key)).toEqual(["1"]);
  });
});

test.describe("a failed or re-run job does not repeat its side effect", () => {
  test("a failed job is retried after its backoff and the effect happens once", async ({
    request,
  }) => {
    const due = new Date("2042-01-10T04:00:00Z");
    const key = await enqueue("e2e.flaky", due, { failTimes: 1 });

    const run = runner(request, key);

    const first = await run(due);
    expect(await first.json()).toMatchObject({ claimed: 1, retried: 1, done: 0 });
    expect(await job(key)).toMatchObject({
      status: "PENDING",
      attempts: 1,
      last_error: "Planned failure on attempt 1.",
    });
    expect(await effects(key)).toEqual([]);

    // Inside the one-minute backoff nothing runs.
    await run(new Date(due.getTime() + 30_000));
    expect((await job(key)).attempts).toBe(1);

    await run(new Date(due.getTime() + 60_000));
    expect(await job(key)).toMatchObject({ status: "DONE", attempts: 2 });
    expect(await effects(key)).toEqual(["1"]);

    // Re-running the finished job changes nothing.
    await run(new Date(due.getTime() + 3_600_000));
    expect(await job(key)).toMatchObject({ status: "DONE", attempts: 2 });
    expect(await effects(key)).toEqual(["1"]);
  });

  test("the same job enqueued twice is one job and runs once", async ({
    request,
  }) => {
    const due = new Date("2043-03-03T03:00:00Z");
    const key = `e2e-${randomUUID()}`;
    for (let i = 0; i < 2; i += 1) {
      await query(
        `INSERT INTO scheduled_jobs (id, kind, dedupe_key, payload, run_at, updated_at)
         VALUES ($1, 'e2e.record', $2, '{}', $3, now()) ON CONFLICT (dedupe_key) DO NOTHING`,
        [randomUUID(), key, due],
      );
    }
    const count = await query<{ n: string }>(
      "SELECT count(*) AS n FROM scheduled_jobs WHERE dedupe_key = $1",
      [key],
    );
    expect(count[0].n).toBe("1");

    const run = runner(request, key);
    await run(due);
    await run(due);

    expect(await effects(key)).toEqual(["1"]);
  });

  test("a job that keeps failing ends FAILED after five attempts", async ({
    request,
  }) => {
    let now = new Date("2044-05-05T05:00:00Z");
    const key = await enqueue("e2e.flaky", now, { failTimes: 99 });

    const run = runner(request, key);

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await run(now);
      expect((await job(key)).attempts).toBe(attempt);
      now = new Date(now.getTime() + 2 ** attempt * 60_000);
    }

    expect(await job(key)).toMatchObject({ status: "FAILED", attempts: 5 });
    await run(new Date(now.getTime() + 86_400_000));
    expect((await job(key)).attempts).toBe(5);
    expect(await effects(key)).toEqual([]);
  });
});

test.describe("the route needs the cron secret", () => {
  test("refuses a missing, wrong or malformed secret and runs nothing", async ({
    request,
  }) => {
    const due = new Date("2045-07-07T07:00:00Z");
    const key = await enqueue("e2e.record", due);
    const headers: Record<string, string> = {
      "x-test-now": due.toISOString(),
      "x-test-job-prefix": key,
    };

    const attempts: Record<string, string>[] = [
      {},
      { authorization: "Bearer wrong-secret" },
      { authorization: `Bearer ${secret()}x` },
      { authorization: secret() },
      { authorization: `Basic ${secret()}` },
      { authorization: "Bearer " },
    ];
    for (const extra of attempts) {
      const response = await request.post(route, { headers: { ...headers, ...extra } });
      expect(response.status(), JSON.stringify(extra)).toBe(401);
      expect(await response.json()).toEqual({ error: "Unauthorized" });
    }
    expect(await job(key)).toMatchObject({ status: "PENDING", attempts: 0 });

    // The right secret then runs it.
    const ok = await request.post(route, { headers: { ...headers, ...auth() } });
    expect(ok.status()).toBe(200);
    expect((await job(key)).status).toBe("DONE");
  });

  test("is POST only", async ({ request }) => {
    const response = await request.get(route, { headers: auth() });
    expect(response.status()).toBeGreaterThanOrEqual(400);
    expect(response.status()).toBeLessThan(500);
  });
});
