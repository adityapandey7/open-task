import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import { MAX_ATTEMPTS, backoffMs } from "../../src/lib/jobs";
import { createDbClient } from "../../src/server/db";
import {
  enqueueJob,
  runDueJobs,
  type JobHandler,
} from "../../src/server/jobs";

const db = createDbClient(inject("databaseUrl"));
afterAll(() => db.$disconnect());
beforeEach(async () => {
  await db.scheduledJob.deleteMany();
  await db.appMeta.deleteMany({ where: { key: { startsWith: "job-test:" } } });
});

const T0 = new Date("2026-12-10T10:00:00Z");
const after = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
const stored = (dedupeKey: string) =>
  db.scheduledJob.findUniqueOrThrow({ where: { dedupeKey } });
const add = (dedupeKey: string, runAt = T0, kind = "test.job") =>
  enqueueJob({ kind, dedupeKey, runAt }, db);

describe("runDueJobs", () => {
  it("runs a job once when its time arrives, not before", async () => {
    const calls: string[] = [];
    const handlers = { "test.job": async (j: { dedupeKey: string }) => void calls.push(j.dedupeKey) };
    await add("a", after(10));

    const early = await runDueJobs({ now: after(9), handlers, db });
    expect(early.claimed).toBe(0);
    expect(calls).toEqual([]);

    const due = await runDueJobs({ now: after(10), handlers, db });
    expect(due).toMatchObject({ claimed: 1, done: 1, errors: [] });
    const again = await runDueJobs({ now: after(60), handlers, db });
    expect(again.claimed).toBe(0);

    expect(calls).toEqual(["a"]);
    expect(await stored("a")).toMatchObject({
      status: "DONE",
      attempts: 1,
      leaseUntil: null,
      lastError: null,
    });
  });

  it("reads an injectable clock function", async () => {
    let clock = after(0);
    const calls: number[] = [];
    await add("a", after(5));
    const options = {
      now: () => clock,
      handlers: { "test.job": async () => void calls.push(1) },
      db,
    };
    await runDueJobs(options);
    expect(calls).toHaveLength(0);
    clock = after(5);
    await runDueJobs(options);
    expect(calls).toHaveLength(1);
  });

  it("takes over a crashed run once its lease has expired, not before", async () => {
    const calls: number[] = [];
    const handlers = { "test.job": async (j: { attempts: number }) => void calls.push(j.attempts) };
    await add("a");
    // A runner claimed it at T0 for five minutes and then died.
    const [crashed] = await db.scheduledJob.updateManyAndReturn({
      where: { dedupeKey: "a" },
      data: { status: "RUNNING", attempts: 1, leaseUntil: after(5) },
    });
    expect(crashed.status).toBe("RUNNING");

    expect((await runDueJobs({ now: after(4), handlers, db })).claimed).toBe(0);
    const taken = await runDueJobs({ now: after(5), handlers, db });

    expect(taken).toMatchObject({ claimed: 1, done: 1 });
    expect(calls).toEqual([2]);
    expect(await stored("a")).toMatchObject({ status: "DONE", attempts: 2 });
  });

  it("does not run the side effect twice when an idempotent handler is retried", async () => {
    const sent: string[] = [];
    // Side effect, then a marker; the first attempt dies after the marker is
    // written, as a crash between "sent" and "mark done" would.
    const handler: JobHandler = async (job, { db: tx }) => {
      const key = `job-test:${job.dedupeKey}`;
      if (!(await tx.appMeta.findUnique({ where: { key } }))) {
        await tx.$transaction(async (inner) => {
          await inner.appMeta.create({ data: { key, value: "sent" } });
          sent.push(job.dedupeKey);
        });
      }
      if (job.attempts === 1) throw new Error("crashed after sending");
    };
    await add("reminder-1");

    const first = await runDueJobs({ now: T0, handlers: { "test.job": handler }, db });
    expect(first).toMatchObject({ claimed: 1, retried: 1 });
    expect(await stored("reminder-1")).toMatchObject({
      status: "PENDING",
      lastError: "crashed after sending",
      runAt: after(1),
    });

    // Not yet: the backoff has not passed.
    expect((await runDueJobs({ now: T0, handlers: { "test.job": handler }, db })).claimed).toBe(0);
    const second = await runDueJobs({ now: after(1), handlers: { "test.job": handler }, db });

    expect(second).toMatchObject({ claimed: 1, done: 1 });
    expect(sent).toEqual(["reminder-1"]);
    expect(await stored("reminder-1")).toMatchObject({ status: "DONE", attempts: 2 });
  });

  it("never lets two concurrent runners run one job", async () => {
    const counts = new Map<string, number>();
    const handler: JobHandler = async (job) => {
      counts.set(job.dedupeKey, (counts.get(job.dedupeKey) ?? 0) + 1);
      await new Promise((resolve) => setTimeout(resolve, 20));
    };
    const keys = Array.from({ length: 12 }, (_, i) => `job-${i}`);
    for (const key of keys) await add(key);

    const runs = await Promise.all(
      [1, 2, 3].map(() =>
        runDueJobs({ now: T0, handlers: { "test.job": handler }, db }),
      ),
    );

    expect(runs.reduce((sum, r) => sum + r.claimed, 0)).toBe(keys.length);
    expect(runs.flatMap((r) => r.errors)).toEqual([]);
    expect([...counts.entries()].filter(([, n]) => n !== 1)).toEqual([]);
    expect(counts.size).toBe(keys.length);
    expect(await db.scheduledJob.count({ where: { status: "DONE" } })).toBe(keys.length);
  });

  it("lets only the winner of a lost lease record the outcome", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const seen: number[] = [];
    const handler: JobHandler = async (job) => {
      seen.push(job.attempts);
      if (job.attempts === 1) {
        await gate;
        throw new Error("slow runner finally failed");
      }
    };
    await add("a");

    const slow = runDueJobs({ now: T0, handlers: { "test.job": handler }, db });
    await expect.poll(() => seen.length).toBe(1);
    // Past the lease, a second runner takes the job and finishes it.
    await runDueJobs({ now: after(6), handlers: { "test.job": handler }, db });
    release();
    await slow;

    expect(seen).toEqual([1, 2]);
    expect(await stored("a")).toMatchObject({ status: "DONE", attempts: 2, lastError: null });
  });

  it("retries with growing backoff and is FAILED after the attempt cap", async () => {
    let calls = 0;
    const handlers = {
      "test.job": async () => {
        calls += 1;
        throw new Error("provider down");
      },
    };
    await add("a");

    let clock = T0;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      const summary = await runDueJobs({ now: clock, handlers, db });
      expect(summary.claimed).toBe(1);
      const row = await stored("a");
      expect(row.attempts).toBe(attempt);
      if (attempt < MAX_ATTEMPTS) {
        expect(row.status).toBe("PENDING");
        expect(row.runAt).toEqual(new Date(clock.getTime() + backoffMs(attempt)));
        clock = row.runAt;
      } else {
        expect(row).toMatchObject({
          status: "FAILED",
          lastError: "provider down",
          leaseUntil: null,
        });
        expect(summary.failed).toBe(1);
      }
    }

    const later = await runDueJobs({ now: after(24 * 60), handlers, db });
    expect(later.claimed).toBe(0);
    expect(calls).toBe(MAX_ATTEMPTS);
  });

  it("fails a job whose last attempt lost its lease instead of running it again", async () => {
    let calls = 0;
    await add("a");
    await db.scheduledJob.updateMany({
      where: { dedupeKey: "a" },
      data: { status: "RUNNING", attempts: MAX_ATTEMPTS, leaseUntil: after(5) },
    });

    const summary = await runDueJobs({
      now: after(6),
      handlers: { "test.job": async () => void (calls += 1) },
      db,
    });

    expect(calls).toBe(0);
    expect(summary).toMatchObject({ claimed: 0, failed: 1 });
    expect(await stored("a")).toMatchObject({ status: "FAILED" });
  });

  it("treats a kind with no handler as a failure, and an inherited name too", async () => {
    await add("a", T0, "nobody.handles.this");
    await add("b", T0, "constructor");

    const summary = await runDueJobs({ now: T0, handlers: {}, db });

    expect(summary).toMatchObject({ claimed: 2, retried: 2 });
    expect((await stored("a")).lastError).toMatch(/No handler/);
    expect((await stored("b")).lastError).toMatch(/No handler/);
  });

  it("runs the other jobs when one fails", async () => {
    await add("bad", after(-2));
    await add("good", after(-1));
    const handlers = {
      "test.job": async (job: { dedupeKey: string }) => {
        if (job.dedupeKey === "bad") throw new Error("nope");
      },
    };
    const summary = await runDueJobs({ now: T0, handlers, db });
    expect(summary).toMatchObject({ claimed: 2, done: 1, retried: 1 });
  });

  it("runs only jobs under the dedupe prefix when one is given", async () => {
    await add("mine-1");
    await add("theirs-1");
    const ran: string[] = [];
    const handlers = {
      "test.job": async (j: { dedupeKey: string }) => void ran.push(j.dedupeKey),
    };

    await runDueJobs({ now: T0, handlers, db, dedupePrefix: "mine-" });

    expect(ran).toEqual(["mine-1"]);
    expect((await stored("theirs-1")).status).toBe("PENDING");
  });

  it("honours the limit", async () => {
    for (const key of ["a", "b", "c"]) await add(key);
    const summary = await runDueJobs({
      now: T0,
      handlers: { "test.job": async () => {} },
      db,
      limit: 2,
    });
    expect(summary.claimed).toBe(2);
  });

  it("does not throw when the database fails; it reports", async () => {
    const broken = {
      scheduledJob: {
        updateMany: () => Promise.reject(new Error("database is down")),
      },
    } as unknown as typeof db;

    const summary = await runDueJobs({ now: T0, handlers: {}, db: broken });

    expect(summary.errors).toEqual(["database is down"]);
  });

  it("leaves a job RUNNING (to be taken over) if recording the outcome fails", async () => {
    await add("a");
    const flaky = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop !== "scheduledJob") return Reflect.get(target, prop, receiver);
        return new Proxy(target.scheduledJob, {
          get(model, method) {
            if (method === "updateMany") {
              return (args: { data: { status?: string } }) =>
                args.data.status === "DONE"
                  ? Promise.reject(new Error("write failed"))
                  : model.updateMany(args as never);
            }
            const value = Reflect.get(model, method);
            return typeof value === "function" ? value.bind(model) : value;
          },
        });
      },
    });

    const summary = await runDueJobs({
      now: T0,
      handlers: { "test.job": async () => {} },
      db: flaky,
    });

    expect(summary.errors[0]).toMatch(/write failed/);
    expect(await stored("a")).toMatchObject({ status: "RUNNING", attempts: 1 });
  });
});

describe("enqueueJob", () => {
  it("is idempotent on dedupeKey", async () => {
    const first = await enqueueJob(
      { kind: "test.job", dedupeKey: "k", runAt: T0, payload: { n: 1 } },
      db,
    );
    const second = await enqueueJob(
      { kind: "other", dedupeKey: "k", runAt: after(99), payload: { n: 2 } },
      db,
    );

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.job.id).toBe(first.job.id);
    expect(second.job).toMatchObject({ kind: "test.job", payload: { n: 1 } });
    expect(await db.scheduledJob.count()).toBe(1);
  });

  it("creates one job when many enqueue the same key at once", async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        enqueueJob({ kind: "test.job", dedupeKey: "same", runAt: T0 }, db),
      ),
    );
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(await db.scheduledJob.count()).toBe(1);
  });

  it("does not run a DONE job again when its key is enqueued again", async () => {
    let calls = 0;
    const handlers = { "test.job": async () => void (calls += 1) };
    await add("a");
    await runDueJobs({ now: T0, handlers, db });
    await add("a");
    await runDueJobs({ now: after(10), handlers, db });
    expect(calls).toBe(1);
  });

  it("joins the caller's transaction: rolled back with it, and a duplicate does not abort it", async () => {
    await add("existing");
    await expect(
      db.$transaction(async (tx) => {
        const fresh = await enqueueJob(
          { kind: "test.job", dedupeKey: "in-tx", runAt: T0, workspaceId: "ws" },
          tx,
        );
        const dup = await enqueueJob(
          { kind: "test.job", dedupeKey: "existing", runAt: T0 },
          tx,
        );
        expect([fresh.created, dup.created]).toEqual([true, false]);
        throw new Error("roll back");
      }),
    ).rejects.toThrow("roll back");
    expect(await db.scheduledJob.findMany({ select: { dedupeKey: true } })).toEqual([
      { dedupeKey: "existing" },
    ]);

    await db.$transaction((tx) =>
      enqueueJob({ kind: "test.job", dedupeKey: "kept", runAt: T0, workspaceId: "ws" }, tx),
    );
    expect(await stored("kept")).toMatchObject({ workspaceId: "ws", status: "PENDING" });
  });

  it("rejects a job without a key, kind or valid time", async () => {
    await expect(add("", T0)).rejects.toThrow(/dedupeKey/);
    await expect(add("x", new Date("nope"))).rejects.toThrow(/runAt/);
    await expect(
      enqueueJob({ kind: "", dedupeKey: "x", runAt: T0 }, db),
    ).rejects.toThrow(/kind/);
  });
});
