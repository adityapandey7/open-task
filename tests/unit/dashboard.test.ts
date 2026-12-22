// S47: which count a query stands for, and how the cards read.
import { describe, expect, it } from "vitest";
import {
  cardNote,
  dashboardHref,
  dayLabel,
  formatCount,
  longToday,
  PRESET_LABELS,
  PRESET_TASKS,
  presetEmpty,
  presetHref,
  presetOf,
} from "../../src/lib/dashboard";
import {
  EMPTY_QUERY,
  parseTaskQuery,
  presetQuery,
  SUMMARY_PRESETS,
} from "../../src/lib/task-query";

// Fri 11 Dec 2026, 10:00 IST.
const NOW = new Date("2026-12-11T04:30:00Z");

describe("the cards and the clicks that open them", () => {
  it.each(SUMMARY_PRESETS)("%s: its address reads back as the same card", (preset) => {
    const href = presetHref(preset);
    expect(href.startsWith("/dashboard?")).toBe(true);
    const query = parseTaskQuery(new URLSearchParams(href.split("?")[1]));
    expect(presetOf(query)).toBe(preset);
    expect(PRESET_LABELS[preset]).toBeTruthy();
  });

  it("uses the URL names of S121", () => {
    expect(presetHref("open")).toBe("/dashboard?open=1");
    expect(presetHref("due-today")).toBe("/dashboard?due=today&open=1");
    expect(presetHref("overdue")).toBe("/dashboard?due=overdue&open=1");
    expect(presetHref("waiting")).toBe("/dashboard?approval=pending");
    expect(presetHref("completed-week")).toBe("/dashboard?done=this-week");
  });

  it("keeps the card chosen on page 2 or in the other order", () => {
    const query = { ...presetQuery("overdue"), page: 2, order: "latest" as const };
    expect(presetOf(query)).toBe("overdue");
  });

  it("chooses no card for no filter or a hand-made one", () => {
    expect(presetOf(EMPTY_QUERY)).toBeNull();
    expect(presetOf(parseTaskQuery(new URLSearchParams("client=abc")))).toBeNull();
    expect(presetOf({ ...presetQuery("open"), clients: ["abc"] })).toBeNull();
    expect(dashboardHref(EMPTY_QUERY)).toBe("/dashboard");
  });
});

describe("how the numbers and dates read", () => {
  it("puts thousands separators in large counts", () => {
    expect(formatCount(0)).toBe("0");
    expect(formatCount(999)).toBe("999");
    expect(formatCount(12_408)).toBe("12,408");
    expect(formatCount(1_204_081)).toBe("1,204,081");
  });

  it("names the workspace's own day and week", () => {
    expect(cardNote("due-today", NOW)).toBe("Due Fri 11 Dec");
    expect(cardNote("completed-week", NOW)).toBe("Since Mon 7 Dec");
    expect(cardNote("overdue", NOW)).toBe("Due before today");
    expect(longToday(NOW)).toBe("Friday 11 Dec 2026");
    expect(dayLabel(new Date("2026-12-07T00:00:00Z"))).toBe("Mon 7 Dec");
  });

  it("says what an empty count and an unread list mean, for each card", () => {
    for (const preset of SUMMARY_PRESETS) {
      expect(presetEmpty(preset, false)[0]).toMatch(/^No .*task/);
      expect(presetEmpty(preset, false)[1]).toContain("the workspace's tasks");
      // A Manager sees only the tasks of their clients, so it says that.
      expect(presetEmpty(preset, true)[1]).toContain("your clients' tasks");
      expect(PRESET_TASKS[preset]).toMatch(/^the .*tasks/);
    }
    expect(presetEmpty("due-today", false)).toEqual([
      "No tasks due today",
      "None of the workspace's tasks are due today. Completed and parked tasks are not counted.",
    ]);
  });

  it("takes the day from India, not from UTC", () => {
    // 20:00 UTC on the 10th is already the 11th in Kolkata.
    const late = new Date("2026-12-10T20:00:00Z");
    expect(cardNote("due-today", late)).toBe("Due Fri 11 Dec");
    expect(longToday(late)).toBe("Friday 11 Dec 2026");
  });
});
