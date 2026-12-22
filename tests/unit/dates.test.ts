// S106: instants are worded on the workspace's clock (Asia/Kolkata, UTC+5:30, so
// a local day begins at 18:30 UTC); calendar days are worded as stored.
import { describe, expect, it } from "vitest";
import {
  day,
  fullDay,
  fullWeekdayDay,
  isSameLocalDay,
  localDay,
  localFullDay,
  localFullWeekdayDay,
  localTime,
  localWeekdayDay,
  moment,
  momentWithZone,
  utcMoment,
  weekdayDay,
  zoneName,
} from "../../src/lib/dates";

const at = (iso: string) => new Date(iso);
/** The last second of 8 Dec and the first of 9 Dec, in India. */
const BEFORE = at("2026-12-08T18:29:59Z");
const AFTER = at("2026-12-08T18:30:00Z");

describe("an instant, on the workspace's clock", () => {
  it("changes day at local midnight, not at midnight UTC", () => {
    expect([localDay(BEFORE), localDay(AFTER)]).toEqual(["8 Dec", "9 Dec"]);
    expect([localWeekdayDay(BEFORE), localWeekdayDay(AFTER)]).toEqual(["Tue 8 Dec", "Wed 9 Dec"]);
    expect([localFullDay(BEFORE), localFullDay(AFTER)]).toEqual(["8 Dec 2026", "9 Dec 2026"]);
    expect([localFullWeekdayDay(BEFORE), localFullWeekdayDay(AFTER)]).toEqual([
      "Tue 8 Dec 2026",
      "Wed 9 Dec 2026",
    ]);
    expect([localTime(BEFORE), localTime(AFTER)]).toEqual(["23:59", "00:00"]);
    expect([moment(BEFORE), moment(AFTER)]).toEqual(["8 Dec 2026, 23:59", "9 Dec 2026, 00:00"]);
    // Midnight UTC is 05:30, an ordinary time of the same local day.
    expect(moment(at("2026-12-08T23:59:59Z"))).toBe("9 Dec 2026, 05:29");
    expect(moment(at("2026-12-09T00:00:00Z"))).toBe("9 Dec 2026, 05:30");
  });

  it("reads as the mockups do", () => {
    expect(moment(at("2026-12-09T09:58:00Z"))).toBe("9 Dec 2026, 15:28");
    expect(moment(at("2026-12-09T03:35:00Z"))).toBe("9 Dec 2026, 09:05");
  });

  it("turns the month and the year at local midnight", () => {
    expect(moment(at("2026-11-30T18:29:59Z"))).toBe("30 Nov 2026, 23:59");
    expect(moment(at("2026-11-30T18:30:00Z"))).toBe("1 Dec 2026, 00:00");
    expect(localFullWeekdayDay(at("2026-12-31T18:29:59Z"))).toBe("Thu 31 Dec 2026");
    expect(localFullWeekdayDay(at("2026-12-31T18:30:00Z"))).toBe("Fri 1 Jan 2027");
    expect(moment(at("2028-02-28T18:30:00Z"))).toBe("29 Feb 2028, 00:00");
    expect(moment(at("2027-02-28T18:30:00Z"))).toBe("1 Mar 2027, 00:00");
  });

  it("names the zone only where it leaves the app", () => {
    expect(zoneName(AFTER)).toBe("IST");
    expect(momentWithZone(at("2026-12-09T09:58:00Z"))).toBe("9 Dec 2026, 15:28 IST");
    expect(momentWithZone(AFTER)).toBe("9 Dec 2026, 00:00 IST");
    expect(moment(AFTER)).not.toMatch(/[A-Z]{3}$/);
  });

  it("refuses a date it cannot read instead of printing nonsense", () => {
    expect(() => moment(at("nonsense"))).toThrow(RangeError);
    expect(() => localDay(at("nonsense"))).toThrow(RangeError);
  });
});

describe("the same local day", () => {
  it("holds from local midnight to local midnight", () => {
    const now = at("2026-12-09T08:00:00Z");
    expect(isSameLocalDay(AFTER, now)).toBe(true);
    expect(isSameLocalDay(at("2026-12-09T18:29:59Z"), now)).toBe(true);
    // The same date in UTC, but yesterday and tomorrow here.
    expect(isSameLocalDay(BEFORE, AFTER)).toBe(false);
    expect(isSameLocalDay(at("2026-12-09T18:30:00Z"), now)).toBe(false);
    // Two dates in UTC, but one day here.
    expect(isSameLocalDay(at("2026-12-08T20:30:00Z"), at("2026-12-09T01:00:00Z"))).toBe(true);
  });
});

describe("a calendar day", () => {
  it("is worded as stored, never shifted", () => {
    const due = at("2026-12-15T00:00:00Z");
    expect(day(due)).toBe("15 Dec");
    expect(weekdayDay(due)).toBe("Tue 15 Dec");
    expect(fullDay(due)).toBe("15 Dec 2026");
    expect(fullWeekdayDay(due)).toBe("Tue 15 Dec 2026");
  });

  it("does not turn early at a month or a year end", () => {
    expect(fullWeekdayDay(at("2026-11-30T00:00:00Z"))).toBe("Mon 30 Nov 2026");
    expect(fullWeekdayDay(at("2026-12-31T00:00:00Z"))).toBe("Thu 31 Dec 2026");
    expect(fullWeekdayDay(at("2027-01-01T00:00:00Z"))).toBe("Fri 1 Jan 2027");
  });

  it("stays the same day read as an instant, for a zone ahead of UTC", () => {
    // Why a mixed-up due date would go unnoticed here: the time gives it away.
    expect(moment(at("2026-12-15T00:00:00Z"))).toBe("15 Dec 2026, 05:30");
  });
});

describe("the time in an exported file's readme", () => {
  it("stays in UTC and says so", () => {
    expect(utcMoment(at("2026-12-08T20:30:00Z"))).toBe("8 Dec 2026, 20:30 UTC");
  });
});
