import { describe, expect, it } from "vitest";
import {
  afterFailure,
  backoffMs,
  isClaimable,
  isExhausted,
  LEASE_MS,
  MAX_ATTEMPTS,
  type JobState,
} from "../../src/lib/jobs";
import { isCronAuthorized } from "../../src/server/jobs/cron-auth";
import { pollInterval } from "../../src/server/jobs/poll";
import {
  requestNow,
  requestScope,
  testClockEnabled,
  TEST_CLOCK_HEADER,
} from "../../src/server/jobs/test-clock";

const now = new Date("2026-12-10T10:00:00Z");
const minutes = (n: number) => new Date(now.getTime() + n * 60_000);
const job = (over: Partial<JobState>): JobState => ({
  status: "PENDING",
  attempts: 0,
  runAt: now,
  leaseUntil: null,
  ...over,
});

describe("claim rule", () => {
  it("claims a PENDING job that is due, including exactly now", () => {
    expect(isClaimable(job({ runAt: minutes(-1) }), now)).toBe(true);
    expect(isClaimable(job({ runAt: now }), now)).toBe(true);
  });

  it("does not claim a PENDING job before its time", () => {
    expect(isClaimable(job({ runAt: minutes(1) }), now)).toBe(false);
  });

  it("does not claim a RUNNING job while its lease holds", () => {
    expect(
      isClaimable(job({ status: "RUNNING", leaseUntil: minutes(1) }), now),
    ).toBe(false);
  });

  it("claims a RUNNING job whose lease has expired", () => {
    expect(
      isClaimable(job({ status: "RUNNING", leaseUntil: minutes(-1) }), now),
    ).toBe(true);
    expect(isClaimable(job({ status: "RUNNING", leaseUntil: now }), now)).toBe(
      true,
    );
  });

  it("never claims DONE or FAILED jobs", () => {
    expect(isClaimable(job({ status: "DONE" }), now)).toBe(false);
    expect(isClaimable(job({ status: "FAILED" }), now)).toBe(false);
  });

  it("never claims a job at the attempt cap", () => {
    expect(isClaimable(job({ attempts: MAX_ATTEMPTS }), now)).toBe(false);
    expect(isClaimable(job({ attempts: MAX_ATTEMPTS - 1 }), now)).toBe(true);
  });

  it("flags a lapsed RUNNING job with no attempts left as exhausted", () => {
    const lapsed = job({
      status: "RUNNING",
      attempts: MAX_ATTEMPTS,
      leaseUntil: minutes(-1),
    });
    expect(isExhausted(lapsed, now)).toBe(true);
    expect(isExhausted({ ...lapsed, leaseUntil: minutes(1) }, now)).toBe(false);
    expect(isExhausted({ ...lapsed, attempts: 1 }, now)).toBe(false);
  });

  it("has a five-minute lease and five attempts", () => {
    expect(LEASE_MS).toBe(300_000);
    expect(MAX_ATTEMPTS).toBe(5);
  });
});

describe("retry and backoff", () => {
  it("doubles the wait from one minute", () => {
    expect([1, 2, 3, 4].map(backoffMs)).toEqual([60_000, 120_000, 240_000, 480_000]);
  });

  it("schedules a retry after the backoff until the cap, then FAILED", () => {
    expect(afterFailure(1, now)).toEqual({ status: "PENDING", runAt: minutes(1) });
    expect(afterFailure(3, now)).toEqual({ status: "PENDING", runAt: minutes(4) });
    expect(afterFailure(MAX_ATTEMPTS - 1, now).status).toBe("PENDING");
    expect(afterFailure(MAX_ATTEMPTS, now)).toEqual({ status: "FAILED" });
  });
});

describe("CRON_SECRET check", () => {
  it("accepts only the exact bearer secret", () => {
    expect(isCronAuthorized("Bearer s3cret", "s3cret")).toBe(true);
    expect(isCronAuthorized("Bearer s3cre", "s3cret")).toBe(false);
    expect(isCronAuthorized("Bearer s3cret ", "s3cret")).toBe(false);
    expect(isCronAuthorized("bearer s3cret", "s3cret")).toBe(false);
    expect(isCronAuthorized("s3cret", "s3cret")).toBe(false);
    expect(isCronAuthorized(null, "s3cret")).toBe(false);
  });

  it("refuses everything when no secret is configured", () => {
    expect(isCronAuthorized("Bearer ", undefined)).toBe(false);
    expect(isCronAuthorized("Bearer x", undefined)).toBe(false);
    expect(isCronAuthorized("Bearer x", "")).toBe(false);
  });
});

describe("test clock", () => {
  const headers = (value: string) => new Headers({ [TEST_CLOCK_HEADER]: value });

  it("is honoured only when E2E_TEST_CLOCK=1", () => {
    const given = "2030-01-02T03:04:05Z";
    expect(requestNow(headers(given), { E2E_TEST_CLOCK: "1" }).toISOString()).toBe(
      "2030-01-02T03:04:05.000Z",
    );
    for (const env of [{}, { E2E_TEST_CLOCK: "true" }, { E2E_TEST_CLOCK: "0" }]) {
      expect(testClockEnabled(env)).toBe(false);
      expect(Math.abs(+requestNow(headers(given), env) - Date.now())).toBeLessThan(
        5000,
      );
    }
  });

  it("scopes a run by job-key prefix only under the flag", () => {
    const h = new Headers({ "x-test-job-prefix": "abc" });
    expect(requestScope(h, { E2E_TEST_CLOCK: "1" })).toBe("abc");
    expect(requestScope(h, {})).toBeUndefined();
    expect(requestScope(new Headers(), { E2E_TEST_CLOCK: "1" })).toBeUndefined();
  });

  it("falls back to real time on a missing or invalid header", () => {
    const env = { E2E_TEST_CLOCK: "1" };
    for (const h of [new Headers(), headers("not a date")]) {
      expect(Math.abs(+requestNow(h, env) - Date.now())).toBeLessThan(5000);
    }
  });
});

describe("JOBS_POLL_MS", () => {
  it("is off unless a sensible whole number", () => {
    expect(pollInterval(undefined)).toBeNull();
    expect(pollInterval("")).toBeNull();
    expect(pollInterval("abc")).toBeNull();
    expect(pollInterval("-5000")).toBeNull();
    expect(pollInterval("500")).toBeNull();
    expect(pollInterval("5000")).toBe(5000);
  });
});
