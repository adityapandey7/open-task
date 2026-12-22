// E08 S66: the Repeats filter in the shared task query, the words and date
// previews of the rule screens, the form state's round trip and the skipped-day
// notice's wording. All pure.
import { describe, expect, it } from "vitest";
import {
  dayOf,
  markerWords,
  monthEndHint,
  previewRows,
  ruleNumber,
  scheduleOfState,
  scheduleWords,
  stateToInput,
  type RuleFormState,
} from "../../src/lib/recurrence-view";
import {
  skippedDayOfKey,
  skippedWords,
} from "../../src/lib/notification-view";
import {
  chipGroups,
  clearFilters,
  filterCount,
  repeatEmpty,
  repeatMode,
  withRepeat,
} from "../../src/lib/task-filters";
import {
  EMPTY_QUERY,
  hasFilters,
  parseTaskQuery,
  resolveTaskQuery,
  serialiseTaskQuery,
} from "../../src/lib/task-query";

describe("the Repeats filter in the task query", () => {
  it("parses yes and no, and drops anything else", () => {
    expect(parseTaskQuery({ recurring: "yes" }).recurring).toBe("yes");
    expect(parseTaskQuery({ recurring: "no" }).recurring).toBe("no");
    expect(parseTaskQuery({ recurring: "maybe" }).recurring).toBeNull();
    expect(parseTaskQuery({}).recurring).toBeNull();
  });

  it("round trips through the address and counts as a filter", () => {
    const query = parseTaskQuery({ recurring: "yes" });
    expect(serialiseTaskQuery(query)).toContain("recurring=yes");
    expect(parseTaskQuery(Object.fromEntries(new URLSearchParams(serialiseTaskQuery(query))))).toMatchObject({
      recurring: "yes",
    });
    expect(hasFilters(query)).toBe(true);
    expect(filterCount(query)).toBe(1);
    expect(filterCount(EMPTY_QUERY)).toBe(0);
  });

  it("resolves to a condition on whether a rule made the task", () => {
    const now = new Date();
    expect(resolveTaskQuery(parseTaskQuery({ recurring: "yes" }), now).recurring).toBe(true);
    expect(resolveTaskQuery(parseTaskQuery({ recurring: "no" }), now).recurring).toBe(false);
    expect(resolveTaskQuery(parseTaskQuery({}), now).recurring).toBeUndefined();
  });

  it("has its own words for an empty list, naming a client chosen alone (S127)", () => {
    const clients = [{ id: "c1", label: "Harbor Dental" }];
    const named = repeatEmpty(
      "/tasks",
      parseTaskQuery({ recurring: "yes", client: "c1" }),
      { clients },
    );
    expect(named?.title).toBe("No recurring tasks for Harbor Dental");
    expect(named?.clearHref).toBe("/tasks?client=c1");
    // With another filter on, that one may be the reason: the client is not named.
    const more = repeatEmpty(
      "/tasks",
      parseTaskQuery({ recurring: "yes", client: "c1", priority: "high" }),
      { clients },
    );
    expect(more?.title).toBe("No recurring tasks match these filters");
    expect(repeatEmpty("/tasks", parseTaskQuery({ recurring: "no" }), { clients })).toBeNull();
    expect(repeatEmpty("/tasks", EMPTY_QUERY, { clients })).toBeNull();
  });

  it("has Any, Recurring and One-time, a chip, and is cleared by Clear", () => {
    const yes = withRepeat(EMPTY_QUERY, "yes");
    expect(repeatMode(yes)).toBe("yes");
    expect(repeatMode(withRepeat(yes, "any"))).toBe("any");
    const none = Object.fromEntries(
      ["clients", "projects", "assignees", "assignedBy", "statuses", "priorities", "approvals", "tags"].map(
        (field) => [field, []],
      ),
    ) as never;
    const groups = chipGroups(withRepeat(EMPTY_QUERY, "no"), none, new Date());
    expect(groups.find((group) => group.field === "recurring")).toMatchObject({
      label: "Repeats",
      chips: [{ label: "One-time" }],
    });
    expect(clearFilters(yes).recurring).toBeNull();
  });
});

describe("the words of a rule", () => {
  it("says Repeats weekly, and Repeated weekly, stopped", () => {
    expect(markerWords({ freq: "WEEKLY", interval: 1, stopped: false })).toBe("Repeats weekly");
    expect(markerWords({ freq: "WEEKLY", interval: 2, stopped: false })).toBe("Repeats every 2 weeks");
    expect(markerWords({ freq: "WEEKLY", interval: 1, stopped: true })).toBe("Repeated weekly, stopped");
    expect(markerWords({ freq: "MONTHLY", interval: 1, stopped: false })).toBe("Repeats monthly");
  });

  it("numbers a rule R-n", () => {
    expect(ruleNumber(7)).toBe("R-7");
  });

  it("warns of a month-end day only for the 29th to the 31st", () => {
    expect(monthEndHint(15)).toBeNull();
    expect(monthEndHint(28)).toBeNull();
    expect(monthEndHint(31)!.lead).toContain("31st");
    expect(monthEndHint(30)!.rest).toContain("February");
    expect(monthEndHint(29)).not.toBeNull();
  });

  it("previews five dates and tags a clamped month end", () => {
    const schedule = {
      freq: "MONTHLY" as const,
      interval: 1,
      weekdays: [],
      dayOfMonth: 31,
      startDate: dayOf("2026-12-31")!,
      endDate: null,
    };
    const rows = previewRows(schedule, 3, dayOf("2026-12-31")!);
    expect(rows).toHaveLength(5);
    expect(rows.map((row) => row.iso)).toEqual([
      "2026-12-31",
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
    ]);
    expect(rows.map((row) => row.clamped)).toEqual([false, false, true, false, true]);
    expect(scheduleWords(schedule)).toBe("Every month on day 31");
  });
});

const BLANK: RuleFormState = {
  title: "Weekly report",
  clientId: "c1",
  ownerId: "m1",
  priority: "MEDIUM",
  dueOffset: "3",
  checklist: ["One", " ", "Two"],
  kind: "weekly",
  weekdays: [1, 3],
  dayOfMonth: "",
  every: "2",
  unit: "weeks",
  startDate: "2026-12-21",
  endDate: "",
  projectId: "",
  description: "",
};

describe("the rule form's state", () => {
  it("works out a schedule for each kind, and none for an unfinished one", () => {
    expect(scheduleOfState(BLANK)).toMatchObject({ freq: "WEEKLY", weekdays: [1, 3] });
    expect(scheduleOfState({ ...BLANK, kind: "daily" })).toMatchObject({ freq: "DAILY", interval: 1 });
    expect(scheduleOfState({ ...BLANK, kind: "custom", unit: "days", every: "3" })).toMatchObject({
      freq: "DAILY",
      interval: 3,
    });
    expect(scheduleOfState({ ...BLANK, kind: "custom", unit: "months", every: "2" })).toMatchObject({
      freq: "MONTHLY",
      interval: 2,
      dayOfMonth: 21,
    });
    expect(scheduleOfState({ ...BLANK, weekdays: [] })).toBeNull();
    expect(scheduleOfState({ ...BLANK, kind: "custom", every: "0" })).toBeNull();
    expect(scheduleOfState({ ...BLANK, startDate: "" })).toBeNull();
    expect(scheduleOfState({ ...BLANK, endDate: "2026-12-20" })).toBeNull();
  });

  it("sends what the server takes, without blank checklist items", () => {
    const input = stateToInput(BLANK);
    expect(input).toMatchObject({
      freq: "WEEKLY",
      interval: 1,
      weekdays: [1, 3],
      dueOffsetDays: 3,
      checklist: ["One", "Two"],
    });
  });
});

describe("the skipped-day notice", () => {
  it("reads the day out of the dedupe key", () => {
    expect(skippedDayOfKey("recurrence-skip:abc:2026-12-19")?.toISOString().slice(0, 10)).toBe("2026-12-19");
    expect(skippedDayOfKey("something else")).toBeNull();
  });

  it("names the rule, the owner and why", () => {
    const words = skippedWords("Weekly report", "Neha", true, "Sat 19 Dec");
    expect(words.heading).toBe("Recurring task skipped: Weekly report");
    expect(words.text).toContain("on Sat 19 Dec");
    expect(words.text).toContain("Neha is deactivated");
  });
});
