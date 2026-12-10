// S38: what the portal Home counts, and the month it counts in.
import { describe, expect, it } from "vitest";
import type { HomeTaskLine, InboxApproval } from "../../src/server/data";
import { portalHome } from "../../src/server/portal/serialise";
import {
  cardCount,
  homeCounts,
  isCapped,
  localDay,
  monthStart,
  monthStartLabel,
  type Countable,
} from "../../src/lib/portal-home";

const at = (iso: string) => new Date(iso);

const task = (
  category: string,
  options: Partial<Countable> = {},
): Countable => ({
  category,
  awaiting: false,
  statusChangedAt: at("2026-12-03T10:00:00Z"),
  ...options,
});

describe("the month in the workspace time zone", () => {
  it("starts at midnight on the 1st in Asia/Kolkata, which is 18:30 UTC the day before", () => {
    expect(monthStart(at("2026-12-09T08:00:00Z")).toISOString()).toBe(
      "2026-11-30T18:30:00.000Z",
    );
    expect(monthStart(at("2026-03-15T00:00:00Z")).toISOString()).toBe(
      "2026-02-28T18:30:00.000Z",
    );
  });

  it("is still the old month for the late hours of its last day in UTC terms", () => {
    // 20:00 UTC on 30 Nov is already 1 Dec 01:30 in India.
    expect(monthStart(at("2026-11-30T20:00:00Z")).toISOString()).toBe(
      "2026-11-30T18:30:00.000Z",
    );
    // 18:29 UTC on 30 Nov is 23:59 on 30 Nov in India: still November.
    expect(monthStart(at("2026-11-30T18:29:00Z")).toISOString()).toBe(
      "2026-10-31T18:30:00.000Z",
    );
  });

  it("is the month itself in a zone without an offset, and across a year end", () => {
    expect(monthStart(at("2027-01-15T12:00:00Z"), "UTC").toISOString()).toBe(
      "2027-01-01T00:00:00.000Z",
    );
    expect(monthStart(at("2027-01-01T01:00:00Z")).toISOString()).toBe(
      "2026-12-31T18:30:00.000Z",
    );
  });

  it("follows a daylight saving zone's offset on the 1st", () => {
    // New York is at UTC-5 on 1 Mar and UTC-4 on 1 Apr 2026.
    expect(
      monthStart(at("2026-03-20T12:00:00Z"), "America/New_York").toISOString(),
    ).toBe("2026-03-01T05:00:00.000Z");
    expect(
      monthStart(at("2026-04-20T12:00:00Z"), "America/New_York").toISOString(),
    ).toBe("2026-04-01T04:00:00.000Z");
  });

  it("is labelled with its first day", () => {
    expect(monthStartLabel(at("2026-12-09T08:00:00Z"))).toBe("1 Dec 2026");
    // 31 Dec 20:00 UTC is already January in India.
    expect(monthStartLabel(at("2026-12-31T20:00:00Z"))).toBe("1 Jan 2027");
  });

  it("names a day by the workspace's calendar, not UTC's", () => {
    expect(localDay(at("2026-12-08T10:00:00Z"))).toBe("Tue 8 Dec");
    expect(localDay(at("2026-12-08T19:00:00Z"))).toBe("Wed 9 Dec");
  });
});

describe("the Home counts", () => {
  const now = at("2026-12-09T08:00:00Z");

  it("counts open work that is not waiting on the client, parked or done", () => {
    const counts = homeCounts(
      [
        task("NOT_STARTED"),
        task("ACTIVE"),
        task("WAITING"),
        task("PARKED"),
        task("ACTIVE", { awaiting: true }),
        task("WAITING", { awaiting: true }),
        task("DONE"),
      ],
      2,
      now,
    );
    expect(counts).toEqual({ inProgress: 3, awaiting: 2, completed: 1 });
  });

  it("counts a Completed task by when its status changed, not by any other date", () => {
    const counts = homeCounts(
      [
        task("DONE", { statusChangedAt: at("2026-12-09T07:59:00Z") }),
        task("DONE", { statusChangedAt: at("2026-11-20T10:00:00Z") }),
        task("DONE", { statusChangedAt: at("2025-12-09T10:00:00Z") }),
      ],
      0,
      now,
    );
    expect(counts.completed).toBe(1);
  });

  it("puts the instant of midnight on the 1st in India inside the new month", () => {
    const first = at("2026-11-30T18:30:00Z");
    const counts = (when: Date) =>
      homeCounts([task("DONE", { statusChangedAt: when })], 0, now).completed;
    expect(counts(first)).toBe(1);
    // One millisecond earlier it was still November in India.
    expect(counts(new Date(first.getTime() - 1))).toBe(0);
    // 18:30 UTC on 30 Nov is a UTC-November time: UTC month counting would be wrong.
    expect(counts(at("2026-11-30T23:00:00Z"))).toBe(1);
  });

  it("does not count a completion that lies in a later month", () => {
    const counts = homeCounts(
      [task("DONE", { statusChangedAt: at("2026-12-31T18:30:00Z") })],
      0,
      now,
    );
    expect(counts.completed).toBe(0);
  });

  it("is all zero when nothing is shared", () => {
    expect(homeCounts([], 0, now)).toEqual({
      inProgress: 0,
      awaiting: 0,
      completed: 0,
    });
  });
});

describe("the Home summary a client is sent", () => {
  const now = at("2026-12-09T08:00:00Z");
  const line = (number: number, sharedAt: string, extra = {}): HomeTaskLine => ({
    number,
    title: `Task ${number}`,
    dueDate: null,
    status: { name: "In progress", category: "ACTIVE", role: null },
    project: null,
    awaiting: false,
    sharedAt: at(sharedAt),
    statusChangedAt: at(sharedAt),
    ...extra,
  });
  const request = (number: number, sentAt: string): InboxApproval =>
    ({
      id: `a-${number}`,
      requestedAt: at(sentAt),
      deliverable: { version: 2 },
      task: { number, title: `Task ${number}`, dueDate: at("2026-12-11") },
      requestedBy: { name: "Secret Staff" },
    }) as unknown as InboxApproval;

  it("is empty of counts and lists when nothing is shared", () => {
    expect(portalHome([], [], now)).toEqual({
      shared: false,
      counts: { inProgress: 0, awaiting: 0, completed: 0 },
      since: "1 Dec 2026",
      requests: [],
      recent: [],
    });
  });

  it("lists the five most recently shared, newest first, and five requests", () => {
    const tasks = [1, 2, 3, 4, 5, 6, 7].map((n) =>
      line(n, `2026-12-0${n}T10:00:00Z`),
    );
    const requests = [1, 2, 3, 4, 5, 6, 7].map((n) =>
      request(n, `2026-12-0${n}T10:00:00Z`),
    );
    const home = portalHome(tasks, requests, now);
    expect(home.recent.map((t) => t.key)).toEqual([
      "T-7",
      "T-6",
      "T-5",
      "T-4",
      "T-3",
    ]);
    expect(home.requests.map((r) => r.key)).toEqual([
      "T-1",
      "T-2",
      "T-3",
      "T-4",
      "T-5",
    ]);
    // The count is of all seven, not of the five shown.
    expect(home.counts.awaiting).toBe(7);
    expect(home.requests[0]).toEqual({
      key: "T-1",
      title: "Task 1",
      version: 2,
      sentOn: "Tue 1 Dec",
      dueDate: "2026-12-11",
    });
  });

  it("names only whitelisted fields", () => {
    const home = portalHome([line(1, "2026-12-01T10:00:00Z")], [], now);
    expect(Object.keys(home.recent[0]).sort()).toEqual([
      "category",
      "key",
      "project",
      "sharedOn",
      "status",
      "title",
    ]);
    expect(JSON.stringify(portalHome([], [request(1, "2026-12-01T10:00:00Z")], now))).not.toContain(
      "Secret Staff",
    );
  });

  it("reads the internal review status as In progress and a pending request as awaiting approval", () => {
    const home = portalHome(
      [
        line(1, "2026-12-01T10:00:00Z", {
          status: { name: "Under review", category: "ACTIVE", role: "REVIEW" },
        }),
        line(2, "2026-12-02T10:00:00Z", {
          awaiting: true,
          status: { name: "Waiting for client", category: "WAITING", role: "CLIENT_REVIEW" },
        }),
      ],
      [],
      now,
    );
    expect(home.recent.map((t) => t.status)).toEqual([
      "Awaiting your approval",
      "In progress",
    ]);
    // The awaiting task is not "in progress".
    expect(home.counts.inProgress).toBe(1);
  });
});

describe("the card number", () => {
  it("shows the number up to 99 and 99+ beyond", () => {
    expect(cardCount(0)).toBe("0");
    expect(cardCount(99)).toBe("99");
    expect(cardCount(100)).toBe("99+");
    expect(cardCount(5000)).toBe("99+");
    expect(isCapped(99)).toBe(false);
    expect(isCapped(100)).toBe(true);
  });
});
