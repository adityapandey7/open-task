// S56: the Calendar's month grid (weeks start Monday, month edges, leap years),
// where a due date and "today" fall (Asia/Kolkata), the month in the address,
// and the addresses and words of the view. Pure.
import { describe, expect, it } from "vitest";
import {
  addMonths,
  chipName,
  chipTone,
  currentMonth,
  dayListQuery,
  dayName,
  emptyMonthText,
  firstSelected,
  isOverdue,
  monthGrid,
  monthHref,
  monthLabel,
  monthSummary,
  moveDay,
  noDueText,
  sameDayIn,
  shownMonth,
  stepMonth,
  todayNote,
  withinDays,
} from "../../src/lib/calendar";
import { calendarQuery, viewQuery } from "../../src/lib/kanban";
import { viewQueryOf } from "../../src/lib/saved-views";
import {
  EMPTY_QUERY,
  ignoredFilters,
  parseTaskQuery,
  serialiseTaskQuery,
  validMonth,
} from "../../src/lib/task-query";

const days = (month: string) => monthGrid(month).weeks.flat();
const iso = (date: Date) => date.toISOString().slice(0, 10);

describe("the month grid", () => {
  it("starts on the Monday on or before the 1st and ends on the Sunday on or after the last day", () => {
    const grid = monthGrid("2026-12");
    // 1 Dec 2026 is a Tuesday; 31 Dec a Thursday.
    expect(iso(grid.from)).toBe("2026-11-30");
    expect(iso(grid.to)).toBe("2027-01-03");
    expect(grid.weeks).toHaveLength(5);
    expect(grid.weeks.every((week) => week.length === 7)).toBe(true);
    expect(grid.weeks.map((week) => week[0].weekday)).toEqual([0, 0, 0, 0, 0]);
    expect(grid.weeks[0].map((day) => day.date)).toEqual([30, 1, 2, 3, 4, 5, 6]);
    expect(grid.weeks[0][0]).toMatchObject({ iso: "2026-11-30", inMonth: false });
    expect(grid.weeks[0][1]).toMatchObject({ iso: "2026-12-01", inMonth: true, weekday: 1 });
    expect(grid.weeks[4].map((day) => day.iso)).toEqual([
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
    ]);
    expect(days("2026-12").filter((day) => day.inMonth)).toHaveLength(31);
  });

  it("needs no spill-over when the month starts on a Monday, and grows to six weeks when it must", () => {
    // 1 Feb 2027 is a Monday and February 2027 has 28 days: exactly four weeks.
    const february = monthGrid("2027-02");
    expect(february.weeks).toHaveLength(4);
    expect(iso(february.from)).toBe("2027-02-01");
    expect(iso(february.to)).toBe("2027-02-28");
    expect(days("2027-02").every((day) => day.inMonth)).toBe(true);
    // 1 Aug 2027 is a Sunday and August has 31 days: six weeks.
    const august = monthGrid("2027-08");
    expect(august.weeks).toHaveLength(6);
    expect(iso(august.from)).toBe("2027-07-26");
    expect(iso(august.to)).toBe("2027-09-05");
    // January 2027 ends on a Sunday, so the grid ends with it.
    const january = monthGrid("2027-01");
    expect(iso(january.from)).toBe("2026-12-28");
    expect(iso(january.to)).toBe("2027-01-31");
  });

  it("knows leap years: 29 days in February 2028 and 2000, 28 in 2100", () => {
    const inMonth = (month: string) =>
      days(month).filter((day) => day.inMonth).map((day) => day.date);
    expect(inMonth("2028-02").at(-1)).toBe(29);
    expect(inMonth("2000-02").at(-1)).toBe(29);
    expect(inMonth("2100-02").at(-1)).toBe(28);
    expect(inMonth("2027-02").at(-1)).toBe(28);
    expect(sameDayIn("2028-01-31", "2028-02")).toBe("2028-02-29");
    expect(sameDayIn("2027-01-31", "2027-02")).toBe("2027-02-28");
    expect(sameDayIn("2026-12-15", "2027-01")).toBe("2027-01-15");
  });

  it("steps across years and stops at the edges of the years a month may be in", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2027-01", -1)).toBe("2026-12");
    expect(addMonths("2026-12", -12)).toBe("2025-12");
    expect(stepMonth("2100-12", 1)).toBeNull();
    expect(stepMonth("2000-01", -1)).toBeNull();
    expect(stepMonth("2100-11", 1)).toBe("2100-12");
  });

  it("moves focus by arrows, a week up or down, Home and End to the week's ends", () => {
    // Tuesday 15 Dec 2026.
    expect(moveDay("2026-12-15", "ArrowLeft")).toBe("2026-12-14");
    expect(moveDay("2026-12-15", "ArrowRight")).toBe("2026-12-16");
    expect(moveDay("2026-12-15", "ArrowUp")).toBe("2026-12-08");
    expect(moveDay("2026-12-15", "ArrowDown")).toBe("2026-12-22");
    expect(moveDay("2026-12-15", "Home")).toBe("2026-12-14");
    expect(moveDay("2026-12-15", "End")).toBe("2026-12-20");
    expect(moveDay("2026-12-31", "ArrowRight")).toBe("2027-01-01");
    expect(moveDay("2026-12-15", "Tab")).toBeNull();
  });
});

describe("today and the default month in Asia/Kolkata", () => {
  it("rolls over at midnight in Kolkata, not in UTC", () => {
    // Fri 11 Dec, 23:50 IST is 18:20 UTC: still the 11th.
    expect(currentMonth(new Date("2026-12-11T18:20:00Z"))).toBe("2026-12");
    // 1 Jan 2027, 00:10 IST is 31 Dec 18:40 UTC: January already.
    const newYear = new Date("2026-12-31T18:40:00Z");
    expect(currentMonth(newYear)).toBe("2027-01");
    expect(shownMonth({ month: null }, newYear)).toBe("2027-01");
    expect(shownMonth({ month: "2026-05" }, newYear)).toBe("2026-05");
    expect(todayNote("2026-12-11")).toBe(
      "Weeks start Monday. Today is Fri 11 Dec 2026 (Asia/Kolkata).",
    );
  });

  it("puts a due date on its own day: overdue is before the workspace's today, open only", () => {
    expect(isOverdue("2026-12-10", "ACTIVE", "2026-12-11")).toBe(true);
    expect(isOverdue("2026-12-11", "ACTIVE", "2026-12-11")).toBe(false);
    expect(isOverdue("2026-12-10", "DONE", "2026-12-11")).toBe(false);
    expect(isOverdue("2026-12-10", "PARKED", "2026-12-11")).toBe(false);
  });

  it("opens the phone's day list on today, else the month's first day with tasks, else the 1st", () => {
    const grid = monthGrid("2027-01");
    expect(firstSelected(monthGrid("2026-12"), "2026-12-11", {})).toBe("2026-12-11");
    // A spill-over day with tasks is not the month's.
    expect(
      firstSelected(grid, "2026-12-11", { "2026-12-30": 2, "2027-01-08": 2 }),
    ).toBe("2027-01-08");
    expect(firstSelected(grid, "2026-12-11", {})).toBe("2027-01-01");
  });
});

describe("the month in the address", () => {
  it("reads YYYY-MM in 2000 to 2100 and drops anything else with a notice", () => {
    expect(validMonth("2026-12")).toBe(true);
    expect(validMonth("2000-01")).toBe(true);
    expect(validMonth("2100-12")).toBe(true);
    for (const bad of ["2026-13", "2026-00", "abc", "1999-12", "2101-01", "2026-1", "2026-12-01", " 2026-12"]) {
      expect(validMonth(bad), bad).toBe(false);
      const raw = new URLSearchParams({ view: "calendar", month: bad });
      expect(parseTaskQuery(raw).month).toBeNull();
      expect(ignoredFilters(raw)).toEqual(["month"]);
    }
    // Asked twice is not one month.
    expect(parseTaskQuery(new URLSearchParams("month=2026-12&month=2027-01")).month).toBeNull();
    const ok = new URLSearchParams("view=calendar&month=2027-01");
    expect(parseTaskQuery(ok).month).toBe("2027-01");
    expect(ignoredFilters(ok)).toEqual([]);
  });

  it("serialises after the view, and only the Calendar keeps it", () => {
    const raw = new URLSearchParams("priority=high&month=2027-01&view=calendar&group=client&page=3");
    const query = parseTaskQuery(raw);
    expect(serialiseTaskQuery(calendarQuery(query))).toBe(
      "priority=high&view=calendar&month=2027-01",
    );
    expect(serialiseTaskQuery(viewQuery(query, "list"))).toBe(
      "priority=high&group=client",
    );
    expect(serialiseTaskQuery(viewQuery(query, "kanban"))).toBe(
      "priority=high&view=kanban",
    );
    // A saved view keeps the month relative, as "This week" is.
    expect(viewQueryOf("DASHBOARD", raw)).toBe("priority=high&group=client&view=calendar");
  });

  it("leaves the current month out of the month controls' addresses", () => {
    const query = { ...EMPTY_QUERY, view: "calendar" as const, clients: ["acme"] };
    expect(monthHref("/dashboard", query, "2027-01", "2026-12")).toBe(
      "/dashboard?client=acme&view=calendar&month=2027-01",
    );
    expect(monthHref("/tasks", { ...query, month: "2027-01" }, "2026-12", "2026-12")).toBe(
      "/tasks?client=acme&view=calendar",
    );
  });
});

describe("a day's list and the due range", () => {
  it("opens the List view for that day, with the same filters", () => {
    const query = {
      ...EMPTY_QUERY,
      view: "calendar" as const,
      month: "2026-12",
      statuses: ["s1"],
      savedView: "v1",
    };
    expect(serialiseTaskQuery(dayListQuery(query, "2026-12-11"))).toBe(
      "status=s1&dueFrom=2026-12-11&dueTo=2026-12-11",
    );
    // Overdue also means open, which a one-day range does not say.
    expect(
      serialiseTaskQuery(dayListQuery({ ...query, due: "overdue" }, "2026-12-09")),
    ).toBe("status=s1&dueFrom=2026-12-09&dueTo=2026-12-09&open=1");
  });

  it("narrows a due range the user asked for to the grid, never widens it", () => {
    const from = new Date("2026-11-30T00:00:00Z");
    const to = new Date("2027-01-03T00:00:00Z");
    expect(withinDays(undefined, from, to)).toEqual({ from, to });
    const asked = {
      from: new Date("2026-12-10T00:00:00Z"),
      to: new Date("2027-02-01T00:00:00Z"),
    };
    expect(withinDays(asked, from, to)).toEqual({ from: asked.from, to });
    // Only an end before the grid: from after to, which matches nothing.
    const before = withinDays({ to: new Date("2026-11-01T00:00:00Z") }, from, to);
    expect(before.from.getTime()).toBeGreaterThan(before.to.getTime());
  });
});

describe("the words and colours", () => {
  it("colours a chip by status, overdue first", () => {
    expect(chipTone("ACTIVE", false)).toBe("act");
    expect(chipTone("WAITING", false)).toBe("wait");
    expect(chipTone("NOT_STARTED", false)).toBe("nst");
    expect(chipTone("DONE", false)).toBe("done");
    expect(chipTone("PARKED", false)).toBe("parked");
    expect(chipTone("ACTIVE", true)).toBe("over");
  });

  it("names days, chips, the month and the tasks without a due date", () => {
    expect(monthLabel("2026-12")).toBe("December 2026");
    expect(monthSummary(47, "2026-12")).toBe("47 tasks due in December 2026");
    expect(monthSummary(1, "2027-01")).toBe("1 task due in January 2027");
    expect(dayName("2026-12-15", 2)).toBe("Tuesday 15 December, 2 tasks due");
    expect(dayName("2026-12-16", 0)).toBe("Wednesday 16 December, no tasks due");
    expect(
      chipName({
        key: "T-245",
        title: "Design Diwali hamper banner set",
        client: "GreenLeaf Foods",
        status: { name: "Not started" },
        dueIso: "2026-12-15",
        overdue: false,
      }),
    ).toBe("T-245 Design Diwali hamper banner set, GreenLeaf Foods, Not started, due 15 Dec.");
    expect(noDueText(6, true)).toBe(
      "6 tasks matching these filters have no due date and cannot appear on the calendar.",
    );
    expect(noDueText(1, false)).toBe(
      "1 task has no due date and cannot appear on the calendar.",
    );
    expect(noDueText(0, true)).toBe(
      "Every task matching these filters has a due date and is on the calendar (in some month).",
    );
    expect(emptyMonthText("2027-02", true)).toEqual({
      title: "No tasks due in February 2027 match these filters",
      hint: "Try another month or remove a filter.",
    });
    expect(emptyMonthText("2027-02", false)).toEqual({
      title: "No tasks are due in February 2027.",
      hint: null,
    });
  });
});
