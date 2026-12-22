// E08 S69: the rules of a custom field value and of a custom field filter. Pure.
import { describe, expect, it } from "vitest";
import {
  checkValue,
  dayShown,
  filterText,
  filterWords,
  numberShown,
  readDay,
  readFilterInput,
  readFilterText,
  readNumber,
  viewsUsing,
  type CustomFilterValue,
  type ValueField,
} from "../../src/lib/custom-values";
import { parseTaskQuery, serialiseTaskQuery } from "../../src/lib/task-query";
import {
  archivedNotice,
  chipGroups,
  clearFilters,
  customChipText,
  customEmpty,
  customFilters,
  filterCount,
  ignoredNotice,
  usableCustom,
  withCustom,
  type CustomFilterField,
} from "../../src/lib/task-filters";

const field = (type: ValueField["type"]): ValueField => ({
  id: "f1",
  name: "Field",
  type,
  options: [
    { id: "o1", name: "Reel", retired: false },
    { id: "o2", name: "Old", retired: true },
  ],
});

describe("numbers", () => {
  it.each([
    ["150000", "150000"],
    ["1,50,000", "150000"],
    ["150,000.50", "150000.5"],
    ["-12.5", "-12.5"],
  ])("reads %j as %j", (input, value) => {
    expect(readNumber(input)).toEqual({ status: "ok", value });
  });
  it.each(["", "abc", "1.2.3", "1.234", "1".repeat(13)])("refuses %j", (input) => {
    expect(readNumber(input).status).toBe("invalid");
  });
  it("shows thousands separators", () => {
    expect(numberShown("150000.5")).toBe("150,000.50");
  });
});

describe("days", () => {
  it("reads a typed day in several forms", () => {
    for (const text of ["2027-01-04", "4 Jan 2027", "Mon 4 Jan 2027", "4 January 2027"]) {
      expect(readDay(text)).toEqual({ status: "ok", value: "2027-01-04" });
    }
    expect(dayShown("2027-01-04")).toBe("Mon 4 Jan 2027");
  });
  it.each(["31 Feb 2027", "4 Jan 1999", "4 Jan 2100", "soon", ""])("refuses %j", (text) => {
    expect(readDay(text).status).toBe("invalid");
  });
});

describe("checkValue", () => {
  it("trims text and counts 200 characters", () => {
    expect(checkValue(field("TEXT"), "  nova ")).toMatchObject({ status: "ok", stored: "nova" });
    expect(checkValue(field("TEXT"), "x".repeat(200)).status).toBe("ok");
    expect(checkValue(field("TEXT"), "x".repeat(201)).status).toBe("invalid");
    expect(checkValue(field("TEXT"), "   ").status).toBe("invalid");
  });
  it("clears on null and refuses what is not text", () => {
    expect(checkValue(field("TEXT"), null).status).toBe("clear");
    expect(checkValue(field("TEXT"), 5).status).toBe("malformed");
  });
  it("accepts an active option only", () => {
    expect(checkValue(field("DROPDOWN"), "o1").status).toBe("ok");
    expect(checkValue(field("DROPDOWN"), "o2").status).toBe("invalid");
    expect(checkValue(field("DROPDOWN"), "zzz").status).toBe("invalid");
  });
});

describe("filter inputs", () => {
  it("makes empty inputs no filter and reads the typed ones", () => {
    expect(readFilterInput(field("TEXT"), { contains: "  " })).toEqual({ status: "ok", filter: null });
    expect(readFilterInput(field("TEXT"), { contains: " nova " })).toEqual({
      status: "ok",
      filter: { type: "TEXT", contains: "nova" },
    });
    expect(readFilterInput(field("NUMBER"), { min: "50,000", max: "" })).toEqual({
      status: "ok",
      filter: { type: "NUMBER", min: "50000", max: null },
    });
    expect(readFilterInput(field("DATE"), { from: "20 Dec 2026", to: "15 Jan 2027" })).toEqual({
      status: "ok",
      filter: { type: "DATE", from: "2026-12-20", to: "2027-01-15" },
    });
  });
  it("says in words what is wrong", () => {
    expect(readFilterInput(field("NUMBER"), { min: "abc" })).toMatchObject({
      status: "invalid",
      errors: { min: "Min must be a number, for example 50000." },
    });
    expect(readFilterInput(field("NUMBER"), { min: "9", max: "1" })).toMatchObject({
      status: "invalid",
      errors: { min: "Min can't be larger than Max." },
    });
    expect(readFilterInput(field("DATE"), { from: "2027-01-02", to: "2027-01-01" })).toMatchObject({
      status: "invalid",
      errors: { from: "From can't be after To." },
    });
  });
});

describe("the address form of a filter", () => {
  it.each([
    ["TEXT", { type: "TEXT", contains: "nova" }, "nova"],
    ["NUMBER", { type: "NUMBER", min: "50000", max: "200000" }, "50000..200000"],
    ["NUMBER", { type: "NUMBER", min: null, max: "9" }, "..9"],
    ["DATE", { type: "DATE", from: "2026-12-20", to: null }, "2026-12-20.."],
    ["DROPDOWN", { type: "DROPDOWN", optionIds: ["o2", "o1"] }, "o1,o2"],
  ] as const)("round trips %s", (type, filter, text) => {
    expect(filterText(filter as CustomFilterValue)).toBe(text);
    expect(readFilterText(type, text)).toMatchObject(
      type === "DROPDOWN" ? { type, optionIds: ["o1", "o2"] } : filter,
    );
  });
  it("refuses a value that is not one for the type", () => {
    expect(readFilterText("NUMBER", "abc")).toBeNull();
    expect(readFilterText("NUMBER", "9..1")).toBeNull();
    expect(readFilterText("DATE", "x..y")).toBeNull();
  });
  it("words a filter for a chip", () => {
    expect(filterWords(field("NUMBER"), { type: "NUMBER", min: "50000", max: "200000" })).toEqual({
      suffix: "",
      value: "50,000 to 200,000",
    });
    expect(filterWords(field("DROPDOWN"), { type: "DROPDOWN", optionIds: ["o1", "o2"] }).value).toBe(
      "Reel, Old (archived option)",
    );
  });
});

describe("views using fields", () => {
  it("counts the views that hold a field filter and each field", () => {
    expect(viewsUsing(["status=a", "cf.f1=x&cf.f2=y", "cf.f1=z"])).toMatchObject({
      views: 2,
      byField: { f1: 2, f2: 1 },
    });
  });
});

const custom: CustomFilterField[] = [
  { id: "f1", name: "Brand code", type: "TEXT", archived: false, inUse: true, options: [] },
  { id: "f2", name: "Campaign budget (INR)", type: "NUMBER", archived: false, inUse: true, options: [] },
  { id: "f3", name: "Legacy PO number", type: "TEXT", archived: true, inUse: true, options: [] },
  {
    id: "f4",
    name: "Format",
    type: "DROPDOWN",
    archived: false,
    inUse: true,
    options: [{ id: "o1", name: "Reel", retired: false, inUse: true }],
  },
];
const parse = (search: string) => parseTaskQuery(new URLSearchParams(search));

describe("custom filters in the query", () => {
  it("parses, serialises in a fixed order, and counts them", () => {
    const query = parse("cf.f2=1..2&cf.f1=nova");
    expect(query.cf).toEqual({ f1: "nova", f2: "1..2" });
    expect(serialiseTaskQuery(query)).toBe("cf.f1=nova&cf.f2=1..2");
    expect(filterCount(query)).toBe(2);
    expect(filterCount(clearFilters(query))).toBe(0);
  });
  it("keeps only filters that fit a field, and none in Simple mode", () => {
    const query = parse("cf.f1=nova&cf.zz=1&cf.f2=abc");
    const usable = usableCustom(query, { custom });
    expect(usable.query.cf).toEqual({ f1: "nova" });
    expect(usable.dropped).toBe(2);
    expect(usableCustom(query, {}).dropped).toBe(3);
    expect(customFilters(query, {})).toEqual([]);
  });
  it("sets and removes one field's filter", () => {
    const base = parse("cf.f1=nova");
    expect(withCustom(base, "f2", { type: "NUMBER", min: "1", max: null }).cf).toEqual({
      f1: "nova",
      f2: "1..",
    });
    expect(withCustom(base, "f1", null).cf).toEqual({});
  });
  it("words the chips, naming an archived field", () => {
    const none = {
      clients: [],
      projects: [],
      assignees: [],
      assignedBy: [],
      statuses: [],
      priorities: [],
      approvals: [],
      tags: [],
    };
    const groups = chipGroups(
      parse("cf.f1=nova&cf.f3=PO"),
      { ...none, custom },
      new Date(),
    );
    expect(groups.map((group) => [group.field, group.label, group.chips[0]!.label])).toEqual([
      ["custom", "Brand code contains", "nova"],
      ["custom", "Legacy PO number (archived) contains", "PO"],
    ]);
    expect(customChipText(custom[1]!, { type: "NUMBER", min: "5", max: null })).toEqual({
      label: "Campaign budget (INR)",
      value: "5 or more",
    });
  });
  it("tells of an archived field or option a view filters by (S127)", () => {
    const channel: CustomFilterField = {
      id: "f5",
      name: "Channel",
      type: "DROPDOWN",
      archived: false,
      inUse: true,
      options: [
        { id: "o1", name: "Twitter / X", retired: true, inUse: true },
        { id: "o2", name: "Print", retired: false, inUse: true },
      ],
    };
    const known = {
      custom: [
        ...custom.map((field) =>
          field.archived ? { ...field, archivedOn: "Thu 10 Dec 2026" } : field,
        ),
        channel,
      ],
    };
    expect(archivedNotice(parse("cf.f3=PO&cf.f5=o1"), known)).toEqual({
      title: "Legacy PO number was archived on Thu 10 Dec 2026.",
      text: "This view still filters on its kept values. Channel option Twitter / X is archived too and still matches the tasks that hold it.",
    });
    expect(archivedNotice(parse("cf.f5=o1"), known)).toEqual({
      title: "Channel option Twitter / X is archived.",
      text: "This view still matches the tasks that hold it.",
    });
    expect(archivedNotice(parse("cf.f1=nova&cf.f5=o2"), known)).toBeNull();
    expect(archivedNotice(parse("cf.f3=PO"), {})).toBeNull();
  });
  it("says how the filters were removed, and why in Simple mode", () => {
    expect(ignoredNotice(["custom field filters"], false, true).detail).toBe(
      "The custom field filters were removed because custom fields are off in Simple mode.",
    );
    expect(ignoredNotice(["custom field filters"], false, false).detail).not.toContain(
      "Simple mode",
    );
  });
  it("names the filters in an empty list", () => {
    const empty = customEmpty("/tasks", parse("cf.f1=nova&status=a"), { custom });
    expect(empty?.words).toContain("Brand code contains nova");
    expect(empty?.clearHref).toContain("status=a");
    expect(empty?.clearHref).not.toContain("cf.");
    expect(customEmpty("/tasks", parse("status=a"), { custom })).toBeNull();
  });
});
