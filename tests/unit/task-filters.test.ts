import { describe, expect, it } from "vitest";
import {
  chipGroups,
  clearFilters,
  dueLabel,
  dueMode,
  dueRangeError,
  EMPTY_OPTIONS,
  filterCount,
  ignoredNotice,
  partlyUsable,
  splitUnusable,
  toggleValue,
  weekLong,
  weekText,
  withDue,
  withField,
  type FilterOptions,
} from "../../src/lib/task-filters";
import {
  EMPTY_QUERY,
  ignoredFilters,
  parseTaskQuery,
  serialiseTaskQuery,
} from "../../src/lib/task-query";

const options: FilterOptions = {
  ...EMPTY_OPTIONS,
  clients: [
    { id: "acme", label: "Acme Retail" },
    { id: "green", label: "GreenLeaf Foods" },
  ],
  projects: [{ id: "p1", label: "Launch", note: "Acme Retail" }],
  assignees: [{ id: "neha", label: "Neha Iyer" }],
  assignedBy: [{ id: "neha", label: "Neha Iyer" }],
  statuses: [{ id: "s1", label: "In progress" }],
};

describe("changing a filter", () => {
  it("ticks and unticks one value and returns to page 1", () => {
    const start = { ...EMPTY_QUERY, page: 4 };
    const ticked = toggleValue(start, "clients", "green");
    expect(ticked.clients).toEqual(["green"]);
    expect(ticked.page).toBe(1);
    const both = toggleValue(ticked, "clients", "acme");
    expect(both.clients).toEqual(["acme", "green"]);
    expect(toggleValue(both, "clients", "acme").clients).toEqual(["green"]);
  });

  it("keeps priorities in their own order", () => {
    const q = withField(EMPTY_QUERY, "priorities", ["urgent", "low", "urgent"]);
    expect(q.priorities).toEqual(["low", "urgent"]);
  });

  it("clears the bar's fields, the due date included, and nothing else", () => {
    const q = parseTaskQuery(
      new URLSearchParams(
        "client=acme&priority=high&approval=pending&tag=t1&due=overdue&open=1&order=latest&page=3",
      ),
    );
    expect(filterCount(q)).toBe(5);
    const cleared = clearFilters(q);
    expect(filterCount(cleared)).toBe(0);
    expect(serialiseTaskQuery(cleared)).toBe("open=1&order=latest");
  });

  it("ticks approval states in their own order and tags by id", () => {
    const q = withField(EMPTY_QUERY, "approvals", [
      "changes-requested",
      "pending",
      "pending",
    ]);
    expect(q.approvals).toEqual(["pending", "changes-requested"]);
    const tags = toggleValue(toggleValue(EMPTY_QUERY, "tags", "t2"), "tags", "t1");
    expect(serialiseTaskQuery(tags)).toBe("tag=t1&tag=t2");
    expect(serialiseTaskQuery(q)).toBe("approval=pending&approval=changes-requested");
  });

  it("round-trips through the address in canonical order", () => {
    const q = toggleValue(toggleValue(EMPTY_QUERY, "statuses", "s1"), "clients", "acme");
    expect(serialiseTaskQuery(q)).toBe("client=acme&status=s1");
  });
});

describe("values the viewer may not use", () => {
  it("drops them, counts them and names none", () => {
    const q = parseTaskQuery(new URLSearchParams("client=acme&client=foreign"));
    const split = splitUnusable(q, options);
    expect(split.usable.clients).toEqual(["acme"]);
    expect(split.unusable).toBe(1);
    expect(split.emptied).toEqual([]);
  });

  it("marks a field left with nothing, so it matches nothing", () => {
    const q = parseTaskQuery(new URLSearchParams("client=foreign&priority=high"));
    const split = splitUnusable(q, options);
    expect(split.emptied).toEqual(["clients"]);
    expect(split.usable.clients).toEqual([]);
    expect(split.usable.priorities).toEqual(["high"]);
  });

  it("tells a field that lost some of its values from one that lost all", () => {
    const partly = (search: string) =>
      partlyUsable(parseTaskQuery(new URLSearchParams(search)), options, "clients");
    expect(partly("client=acme&client=foreign")).toBe(true);
    expect(partly("client=foreign")).toBe(false);
    expect(partly("client=acme")).toBe(false);
    expect(partly("client=acme&project=foreign")).toBe(false);
  });

  it("leaves a query with only usable values alone", () => {
    const q = parseTaskQuery(new URLSearchParams("project=p1&assignee=neha"));
    expect(splitUnusable(q, options)).toEqual({
      usable: q,
      unusable: 0,
      emptied: [],
    });
  });

  it("a tag the viewer is not offered is unusable and empties the field", () => {
    const withTags: FilterOptions = {
      ...options,
      tags: [{ id: "t1", label: "Print" }],
    };
    const q = parseTaskQuery(new URLSearchParams("tag=t1&tag=foreign"));
    const split = splitUnusable(q, withTags);
    expect(split.usable.tags).toEqual(["t1"]);
    expect(split.unusable).toBe(1);
    const only = splitUnusable(parseTaskQuery(new URLSearchParams("tag=foreign")), withTags);
    expect(only.emptied).toEqual(["tags"]);
    // Approval states are always usable.
    expect(
      splitUnusable(parseTaskQuery(new URLSearchParams("approval=pending")), withTags)
        .unusable,
    ).toBe(0);
  });

  it("draws chips for usable values only, grouped by field", () => {
    const q = parseTaskQuery(
      new URLSearchParams("client=acme&client=foreign&client=green&priority=high"),
    );
    expect(chipGroups(q, options)).toEqual([
      {
        field: "clients",
        label: "Client",
        chips: [
          { id: "acme", label: "Acme Retail" },
          { id: "green", label: "GreenLeaf Foods" },
        ],
      },
      {
        field: "priorities",
        label: "Priority",
        chips: [{ id: "high", label: "High" }],
      },
    ]);
  });
});

// Friday 11 December 2026, 10:00 in the workspace (Asia/Kolkata).
const FRIDAY = new Date("2026-12-11T04:30:00Z");

describe("the due date choice", () => {
  it("is one choice: a preset replaces a range and a range replaces a preset", () => {
    const range = withDue(EMPTY_QUERY, { dueFrom: "2026-12-01", dueTo: "2026-12-05" });
    expect(dueMode(range)).toBe("custom");
    expect(serialiseTaskQuery(range)).toBe("dueFrom=2026-12-01&dueTo=2026-12-05");
    const week = withDue(range, { due: "this-week" });
    expect(dueMode(week)).toBe("this-week");
    expect(serialiseTaskQuery(week)).toBe("due=this-week");
    expect(dueMode(withDue(week, {}))).toBe("any");
    expect(withDue({ ...EMPTY_QUERY, page: 3 }, { due: "overdue" }).page).toBe(1);
  });

  it("words the dates as the chip says them", () => {
    expect(dueLabel(EMPTY_QUERY, FRIDAY)).toBeNull();
    expect(dueLabel({ ...EMPTY_QUERY, due: "overdue" }, FRIDAY)).toBe("Overdue");
    expect(dueLabel({ ...EMPTY_QUERY, due: "today" }, FRIDAY)).toBe("Today");
    expect(dueLabel({ ...EMPTY_QUERY, due: "this-week" }, FRIDAY)).toBe(
      "This week (7 to 13 Dec)",
    );
    expect(dueLabel(withDue(EMPTY_QUERY, { dueFrom: "2026-12-15", dueTo: "2026-12-20" }), FRIDAY)).toBe(
      "15 Dec to 20 Dec",
    );
    expect(dueLabel(withDue(EMPTY_QUERY, { dueFrom: "2026-12-15" }), FRIDAY)).toBe("From 15 Dec");
    expect(dueLabel(withDue(EMPTY_QUERY, { dueTo: "2026-12-20" }), FRIDAY)).toBe("Until 20 Dec");
    // The year only when it is not this one.
    expect(dueLabel(withDue(EMPTY_QUERY, { dueFrom: "2027-01-02" }), FRIDAY)).toBe(
      "From 2 Jan 2027",
    );
  });

  it("the week runs Monday to Sunday, across a month end too", () => {
    expect(weekLong(FRIDAY)).toBe("Monday 7 to Sunday 13 Dec");
    // Sunday 13 Dec still belongs to the week that ends; Monday 14 starts the next.
    expect(weekText(new Date("2026-12-13T10:00:00Z"))).toBe("7 to 13 Dec");
    expect(weekText(new Date("2026-12-14T04:00:00Z"))).toBe("14 to 20 Dec");
    // 18:30 UTC on Sunday is already Monday in the workspace.
    expect(weekText(new Date("2026-12-13T18:30:00Z"))).toBe("14 to 20 Dec");
    expect(weekLong(new Date("2026-12-30T04:30:00Z"))).toBe(
      "Monday 28 Dec to Sunday 3 Jan",
    );
  });

  it("refuses a range that ends before it starts, and an unreal day", () => {
    expect(dueRangeError("2026-12-01", "2026-12-05")).toBeNull();
    expect(dueRangeError("2026-12-05", "2026-12-05")).toBeNull();
    expect(dueRangeError("", "2026-12-05")).toBeNull();
    expect(dueRangeError("2026-12-05", "")).toBeNull();
    expect(dueRangeError("", "")).toBeNull();
    expect(dueRangeError("2026-12-15", "2026-12-01")).toMatch(/on or after the start/);
    expect(dueRangeError("2026-02-30", "")).not.toBeNull();
  });

  it("shows a due chip after Priority and before Approval, and counts as one filter", () => {
    const q = parseTaskQuery(
      new URLSearchParams("priority=high&due=this-week&approval=pending&tag=t1"),
    );
    const withTag: FilterOptions = { ...options, tags: [{ id: "t1", label: "Print" }] };
    expect(chipGroups(q, withTag, FRIDAY).map((g) => g.field)).toEqual([
      "priorities",
      "due",
      "approvals",
      "tags",
    ]);
    expect(filterCount(q)).toBe(4);
  });
});

describe("links with values that cannot be used", () => {
  it("names the filters that lost a value, and nothing for a clean link", () => {
    const names = (search: string) => ignoredFilters(new URLSearchParams(search));
    expect(names("")).toEqual([]);
    expect(names("due=this-week&approval=pending&tag=abc_1")).toEqual([]);
    expect(names("dueFrom=31-31-2026&approval=pending")).toEqual(["date range"]);
    expect(names("dueFrom=2026-12-20&dueTo=2026-12-01")).toEqual(["date range"]);
    expect(names("approval=maybe")).toEqual(["approval filter"]);
    expect(names("due=soon&approval=maybe&tag=%00")).toEqual([
      "date range",
      "approval filter",
      "tag filter",
    ]);
    // Never throws on junk.
    expect(ignoredFilters(null)).toEqual([]);
    expect(ignoredFilters({ tag: ["ok", "no spaces"] })).toEqual(["tag filter"]);
  });

  it("words the notice for one, two and three dropped filters", () => {
    expect(ignoredNotice(["date range"], true)).toEqual({
      headline: "Part of this link was not a valid filter and was ignored.",
      detail: "The date range was removed; the other filters were applied.",
    });
    expect(ignoredNotice(["date range", "tag filter"], false).detail).toBe(
      "The date range and the tag filter were removed.",
    );
    expect(
      ignoredNotice(["date range", "approval filter", "tag filter"], true).detail,
    ).toBe(
      "The date range, the approval filter and the tag filter were removed; the other filters were applied.",
    );
  });

  it("a due range next to a preset is not an error: the preset wins", () => {
    expect(ignoredFilters(new URLSearchParams("due=overdue&dueFrom=2026-12-01"))).toEqual([]);
  });
});
