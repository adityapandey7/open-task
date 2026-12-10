import { describe, expect, it } from "vitest";
import { nextRunAt } from "../../src/lib/dates";

const at = (iso: string) => new Date(iso);
const IST = "Asia/Kolkata";
const NY = "America/New_York";

describe("nextRunAt in Asia/Kolkata (no DST, UTC+5:30)", () => {
  it("runs later the same local day", () => {
    // 08:30 IST on Thu 10 Dec -> 09:00 IST the same day.
    expect(
      nextRunAt(IST, { every: "day", time: "09:00" }, at("2026-12-10T03:00:00Z")),
    ).toEqual(at("2026-12-10T03:30:00Z"));
  });

  it("is strictly after `from`", () => {
    expect(
      nextRunAt(IST, { every: "day", time: "09:00" }, at("2026-12-10T03:30:00Z")),
    ).toEqual(at("2026-12-11T03:30:00Z"));
  });

  it("uses the local date, not the UTC date", () => {
    // 00:30 IST on 11 Dec is still 10 Dec in UTC.
    expect(
      nextRunAt(IST, { every: "day", time: "09:00" }, at("2026-12-10T19:00:00Z")),
    ).toEqual(at("2026-12-11T03:30:00Z"));
    // 23:30 IST on 10 Dec: midnight local is 18:30Z the day before.
    expect(
      nextRunAt(IST, { every: "day", time: "00:00" }, at("2026-12-10T18:00:00Z")),
    ).toEqual(at("2026-12-10T18:30:00Z"));
  });

  it("defaults to the workspace time zone", () => {
    expect(
      nextRunAt(undefined, { every: "day", time: "09:00" }, at("2026-12-10T03:00:00Z")),
    ).toEqual(at("2026-12-10T03:30:00Z"));
  });

  it("finds the next weekday", () => {
    // From Thu 10 Dec to Mon 14 Dec, 10:00 IST.
    expect(
      nextRunAt(
        IST,
        { every: "week", weekday: 1, time: "10:00" },
        at("2026-12-10T03:00:00Z"),
      ),
    ).toEqual(at("2026-12-14T04:30:00Z"));
    // Already past this Monday's time: a week later.
    expect(
      nextRunAt(
        IST,
        { every: "week", weekday: 1, time: "10:00" },
        at("2026-12-14T04:30:00Z"),
      ),
    ).toEqual(at("2026-12-21T04:30:00Z"));
  });
});

describe("nextRunAt in a zone with DST (America/New_York)", () => {
  it("keeps the wall-clock time across spring forward", () => {
    const rule = { every: "day", time: "09:00" } as const;
    // Sat 7 Mar 09:00 EST = 14:00Z; the next day is EDT, 09:00 = 13:00Z.
    const first = nextRunAt(NY, rule, at("2026-03-07T13:00:00Z"));
    expect(first).toEqual(at("2026-03-07T14:00:00Z"));
    expect(nextRunAt(NY, rule, first)).toEqual(at("2026-03-08T13:00:00Z"));
  });

  it("keeps the wall-clock time across fall back", () => {
    const rule = { every: "day", time: "09:00" } as const;
    // Sat 31 Oct 09:00 EDT = 13:00Z; Sun 1 Nov 09:00 EST = 14:00Z.
    expect(nextRunAt(NY, rule, at("2026-10-31T13:00:00Z"))).toEqual(
      at("2026-11-01T14:00:00Z"),
    );
  });

  it("runs a time that does not exist (the gap) an hour later", () => {
    // 02:30 on 8 Mar 2026 does not exist in New York.
    expect(
      nextRunAt(NY, { every: "day", time: "02:30" }, at("2026-03-08T00:00:00Z")),
    ).toEqual(at("2026-03-08T07:30:00Z"));
  });

  it("runs a repeated time (the overlap) once, the first time", () => {
    const rule = { every: "day", time: "01:30" } as const;
    const first = nextRunAt(NY, rule, at("2026-11-01T04:00:00Z"));
    expect(first).toEqual(at("2026-11-01T05:30:00Z"));
    // The second 01:30 (EST, 06:30Z) is not a run time: the next is the next day.
    expect(nextRunAt(NY, rule, first)).toEqual(at("2026-11-02T06:30:00Z"));
  });
});

describe("nextRunAt input checks", () => {
  it.each(["9:00", "24:00", "09:60", "", "nine"])("rejects time %j", (time) => {
    expect(() =>
      nextRunAt(IST, { every: "day", time }, at("2026-12-10T00:00:00Z")),
    ).toThrow(/Invalid time/);
  });

  it("rejects a bad weekday and an invalid date", () => {
    expect(() =>
      nextRunAt(IST, { every: "week", weekday: 7, time: "09:00" }, new Date()),
    ).toThrow(/weekday/);
    expect(() =>
      nextRunAt(IST, { every: "day", time: "09:00" }, new Date("nope")),
    ).toThrow(/Invalid start date/);
  });
});
