// E08 S65: the date maths of recurring tasks. Days are midnight UTC (the form of
// due dates); "today" comes from the Asia/Kolkata calendar.
import { describe, expect, it } from "vitest";
import {
  checkRule,
  dueFor,
  firstOnOrAfter,
  isClamped,
  nextAfter,
  nextDates,
  occurrencesBetween,
  occursOn,
  recurrenceJobKey,
  type Schedule,
} from "../../src/lib/recurrence";
import { localToday } from "../../src/lib/work-day";

const d = (text: string) => new Date(`${text}T00:00:00Z`);
const text = (days: Date[]) => days.map((day) => day.toISOString().slice(0, 10));

function rule(over: Partial<Schedule> & Pick<Schedule, "freq" | "startDate">): Schedule {
  return { interval: 1, weekdays: [], dayOfMonth: null, endDate: null, ...over };
}

describe("daily rules", () => {
  it("falls on every day from the start", () => {
    const daily = rule({ freq: "DAILY", startDate: d("2026-12-21") });
    expect(text(nextDates(daily, 5, d("2026-12-18")))).toEqual([
      "2026-12-21",
      "2026-12-22",
      "2026-12-23",
      "2026-12-24",
      "2026-12-25",
    ]);
  });

  it("counts every N days from the start date", () => {
    const every3 = rule({ freq: "DAILY", interval: 3, startDate: d("2026-12-21") });
    expect(text(nextDates(every3, 4, d("2026-12-22")))).toEqual([
      "2026-12-24",
      "2026-12-27",
      "2026-12-30",
      "2027-01-02",
    ]);
    expect(occursOn(every3, d("2026-12-23"))).toBe(false);
  });
});

describe("weekly rules", () => {
  it("falls on the chosen weekdays (1 = Monday)", () => {
    const monThu = rule({ freq: "WEEKLY", weekdays: [1, 4], startDate: d("2026-12-21") });
    expect(text(nextDates(monThu, 5, d("2026-12-21")))).toEqual([
      "2026-12-21",
      "2026-12-24",
      "2026-12-28",
      "2026-12-31",
      "2027-01-04",
    ]);
  });

  it("starts on the first chosen weekday on or after the start date", () => {
    const mon = rule({ freq: "WEEKLY", weekdays: [1], startDate: d("2026-12-23") });
    expect(text(nextDates(mon, 2, d("2026-12-01")))).toEqual(["2026-12-28", "2027-01-04"]);
  });

  it("counts every 2 weeks from the Monday of the start week, so it never drifts", () => {
    const fortnight = rule({
      freq: "WEEKLY",
      interval: 2,
      weekdays: [1],
      startDate: d("2026-12-21"),
    });
    const all = text(nextDates(fortnight, 5, d("2026-12-21")));
    expect(all).toEqual([
      "2026-12-21",
      "2027-01-04",
      "2027-01-18",
      "2027-02-01",
      "2027-02-15",
    ]);
    // Asking from the middle gives the same days.
    expect(text(nextDates(fortnight, 2, d("2027-01-05")))).toEqual([
      "2027-01-18",
      "2027-02-01",
    ]);
  });

  it("anchors on the Monday of a mid-week start (Sunday belongs to the week before)", () => {
    // Start Wed 23 Dec: its week starts Mon 21 Dec. Every 2 weeks on Fri.
    const fri = rule({
      freq: "WEEKLY",
      interval: 2,
      weekdays: [5],
      startDate: d("2026-12-23"),
    });
    expect(text(nextDates(fri, 3, d("2026-12-23")))).toEqual([
      "2026-12-25",
      "2027-01-08",
      "2027-01-22",
    ]);
    // Sunday 27 Dec is still in the week of Monday 21 Dec.
    const sun = rule({ freq: "WEEKLY", interval: 2, weekdays: [7], startDate: d("2026-12-21") });
    expect(text(nextDates(sun, 2, d("2026-12-21")))).toEqual(["2026-12-27", "2027-01-10"]);
  });
});

describe("monthly rules", () => {
  const thirtyFirst = rule({
    freq: "MONTHLY",
    dayOfMonth: 31,
    startDate: d("2026-12-31"),
  });

  it("uses the last day of a shorter month and goes back to the 31st (Dec 31, Feb 28, Mar 31)", () => {
    expect(text(nextDates(thirtyFirst, 6, d("2026-12-31")))).toEqual([
      "2026-12-31",
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
      "2027-05-31",
    ]);
  });

  it("marks the clamped days", () => {
    expect(isClamped(thirtyFirst, d("2027-02-28"))).toBe(true);
    expect(isClamped(thirtyFirst, d("2027-03-31"))).toBe(false);
  });

  it("uses the 29th of February in a leap year", () => {
    const leap = rule({ freq: "MONTHLY", dayOfMonth: 31, startDate: d("2028-01-31") });
    expect(text(nextDates(leap, 3, d("2028-01-31")))).toEqual([
      "2028-01-31",
      "2028-02-29",
      "2028-03-31",
    ]);
  });

  it("starts in the next month when the chosen day has already passed in the start month", () => {
    const fifteenth = rule({ freq: "MONTHLY", dayOfMonth: 15, startDate: d("2026-12-20") });
    expect(text(nextDates(fifteenth, 2, d("2026-12-20")))).toEqual(["2027-01-15", "2027-02-15"]);
  });

  it("counts every N months from the start month", () => {
    const quarterly = rule({
      freq: "MONTHLY",
      interval: 3,
      dayOfMonth: 30,
      startDate: d("2026-11-30"),
    });
    expect(text(nextDates(quarterly, 3, d("2026-11-30")))).toEqual([
      "2026-11-30",
      "2027-02-28",
      "2027-05-30",
    ]);
  });

  it("takes the start date's day when no day is given", () => {
    const same = rule({ freq: "MONTHLY", startDate: d("2026-12-09") });
    expect(text(nextDates(same, 2, d("2026-12-09")))).toEqual(["2026-12-09", "2027-01-09"]);
  });
});

describe("ranges, end dates and repeats", () => {
  const daily = rule({ freq: "DAILY", startDate: d("2026-12-14"), endDate: d("2026-12-17") });

  it("stops at the end date, which is included", () => {
    expect(text(occurrencesBetween(daily, d("2026-12-10"), d("2026-12-30")))).toEqual([
      "2026-12-14",
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
    ]);
    expect(nextAfter(daily, d("2026-12-17"))).toBeNull();
    expect(firstOnOrAfter(daily, d("2026-12-18"))).toBeNull();
  });

  it("lists the days of an outage, in order, the same on every ask (idempotent)", () => {
    const weekdays = rule({ freq: "DAILY", startDate: d("2026-12-01") });
    const first = occurrencesBetween(weekdays, d("2026-12-12"), d("2026-12-14"));
    expect(text(first)).toEqual(["2026-12-12", "2026-12-13", "2026-12-14"]);
    expect(text(occurrencesBetween(weekdays, d("2026-12-12"), d("2026-12-14")))).toEqual(
      text(first),
    );
    expect(occurrencesBetween(weekdays, d("2026-12-15"), d("2026-12-14"))).toEqual([]);
  });

  it("adds the due offset in days", () => {
    expect(dueFor(d("2026-12-28"), 3).toISOString().slice(0, 10)).toBe("2026-12-31");
    expect(dueFor(d("2026-12-28"), 0).toISOString().slice(0, 10)).toBe("2026-12-28");
  });
});

describe("Asia/Kolkata days", () => {
  it("changes day at 18:30 UTC", () => {
    expect(localToday(new Date("2026-12-17T18:29:59Z"))).toEqual(d("2026-12-17"));
    expect(localToday(new Date("2026-12-17T18:30:00Z"))).toEqual(d("2026-12-18"));
  });

  it("makes a late-evening UTC run belong to the next India day's occurrence", () => {
    const daily = rule({ freq: "DAILY", startDate: d("2026-12-01") });
    const before = localToday(new Date("2026-12-17T18:29:00Z"));
    const after = localToday(new Date("2026-12-17T18:31:00Z"));
    expect(text(occurrencesBetween(daily, d("2026-12-17"), before))).toEqual(["2026-12-17"]);
    expect(text(occurrencesBetween(daily, d("2026-12-17"), after))).toEqual([
      "2026-12-17",
      "2026-12-18",
    ]);
  });
});

describe("the job key", () => {
  it("is one per workspace and day", () => {
    expect(recurrenceJobKey("ws1", d("2026-12-18"))).toBe("recurrence.generate:ws1:2026-12-18");
  });
});

describe("checkRule", () => {
  const today = d("2026-12-18");
  const good = {
    title: " Weekly review ",
    clientId: "c",
    ownerId: "o",
    freq: "WEEKLY",
    weekdays: [4, 1],
    startDate: "2026-12-21",
    checklist: [" a ", "b"],
  };

  it("accepts a rule and tidies it", () => {
    const checked = checkRule(good, today);
    expect(checked.status).toBe("ok");
    if (checked.status !== "ok") return;
    expect(checked.values).toMatchObject({
      title: "Weekly review",
      weekdays: [1, 4],
      interval: 1,
      dueOffsetDays: 0,
      checklist: ["a", "b"],
    });
  });

  it("names every problem", () => {
    const checked = checkRule(
      {
        title: "",
        clientId: "",
        ownerId: "",
        freq: "WEEKLY",
        weekdays: [],
        interval: 100,
        startDate: "2026-12-14",
        endDate: "2026-12-11",
        dueOffsetDays: -1,
      },
      today,
    );
    expect(checked.status).toBe("invalid");
    if (checked.status !== "invalid") return;
    expect(Object.keys(checked.errors).sort()).toEqual(
      ["clientId", "dueOffsetDays", "endDate", "interval", "ownerId", "startDate", "title", "weekdays"].sort(),
    );
  });

  it("checks a monthly day from 1 to 31 and a custom interval from 1 to 99", () => {
    const monthly = (dayOfMonth: number) =>
      checkRule({ ...good, freq: "MONTHLY", weekdays: [], dayOfMonth }, today).status;
    expect(monthly(31)).toBe("ok");
    expect(monthly(32)).toBe("invalid");
    expect(monthly(0)).toBe("invalid");
    expect(checkRule({ ...good, interval: 99 }, today).status).toBe("ok");
    expect(checkRule({ ...good, interval: 0 }, today).status).toBe("invalid");
  });

  it("refuses a start date before today and a title over 120 characters", () => {
    expect(checkRule({ ...good, startDate: "2026-12-17" }, today).status).toBe("invalid");
    expect(checkRule({ ...good, startDate: "2026-12-18" }, today).status).toBe("ok");
    expect(checkRule({ ...good, title: "x".repeat(121) }, today).status).toBe("invalid");
  });
});
