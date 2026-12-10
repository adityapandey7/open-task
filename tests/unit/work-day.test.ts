import { describe, expect, it } from "vitest";
import { weekdayDay } from "../../src/lib/dates";
import {
  addDays,
  daysBetween,
  localToday,
  WORKSPACE_TZ,
} from "../../src/lib/work-day";

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe("localToday", () => {
  it("uses one workspace time zone", () => {
    expect(WORKSPACE_TZ).toBe("Asia/Kolkata");
  });

  it("is still the same day just before the IST rollover (18:29 UTC)", () => {
    expect(localToday(new Date("2026-12-09T18:29:59Z"))).toEqual(
      day("2026-12-09"),
    );
  });

  it("is the next day from the IST rollover (18:30 UTC)", () => {
    expect(localToday(new Date("2026-12-09T18:30:00Z"))).toEqual(
      day("2026-12-10"),
    );
  });

  it("is the same day as UTC in the middle of the IST day", () => {
    expect(localToday(new Date("2026-12-09T00:00:00Z"))).toEqual(
      day("2026-12-09"),
    );
    expect(localToday(new Date("2026-12-09T05:29:59Z"))).toEqual(
      day("2026-12-09"),
    );
  });

  it("rolls over a month and a year", () => {
    expect(localToday(new Date("2026-12-31T18:30:00Z"))).toEqual(
      day("2027-01-01"),
    );
    expect(localToday(new Date("2027-02-28T20:00:00Z"))).toEqual(
      day("2027-03-01"),
    );
  });
});

describe("day arithmetic", () => {
  it("adds days across a month end", () => {
    expect(addDays(day("2026-12-30"), 7)).toEqual(day("2027-01-06"));
  });

  it("counts whole days", () => {
    expect(daysBetween(day("2026-12-07"), day("2026-12-09"))).toBe(2);
    expect(daysBetween(day("2026-12-09"), day("2026-12-09"))).toBe(0);
  });

  it("names a day with its weekday", () => {
    expect(weekdayDay(day("2026-12-09"))).toBe("Wed 9 Dec");
    expect(weekdayDay(day("2026-12-16"))).toBe("Wed 16 Dec");
  });
});
