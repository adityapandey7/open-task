// E09 S75: which task field each column feeds: the suggestions from headers,
// the checks that need no data, and what a request may carry.
import { describe, expect, it } from "vitest";
import {
  checkMappingInput,
  decodeFixes,
  encodeFix,
  joinNames,
  mappingProblems,
  mappingUsable,
  suggestMapping,
  valueKey,
} from "../../src/lib/import-mapping";

describe("suggestMapping", () => {
  it("matches the mockup's headers: by name, with Assignee as Owner, and Notes left alone", () => {
    const result = suggestMapping([
      "Task",
      "Client",
      "Project",
      "Assignee",
      "Status",
      "Due date",
      "Priority",
      "Tags",
      "Notes",
    ]);
    expect(result.map((s) => s.field)).toEqual([
      "title",
      "client",
      "project",
      "owner",
      "status",
      "dueDate",
      "priority",
      "tags",
      "",
    ]);
    expect(result.map((s) => s.how)).toEqual([
      "name", // "Task" is what most files call a title
      "name",
      "name",
      "alias",
      "name",
      "name",
      "name",
      "name",
      "none",
    ]);
  });

  it("ignores case, punctuation and spacing", () => {
    expect(suggestMapping(["DUE_DATE", "  start-date ", "Title"]).map((s) => s.field)).toEqual([
      "dueDate",
      "startDate",
      "title",
    ]);
  });

  it("gives a field to one header only, the one that is its own name first", () => {
    const result = suggestMapping(["Name", "Title", "Task"]);
    expect(result.map((s) => s.field)).toEqual(["", "title", ""]);
    expect(suggestMapping(["Name", "Subject"]).map((s) => s.field)).toEqual(["title", ""]);
  });

  it("matches nothing for headers it does not know, and for none at all", () => {
    expect(suggestMapping(["Zorp", "Column C"]).map((s) => s.field)).toEqual(["", ""]);
    expect(suggestMapping([])).toEqual([]);
  });
});

describe("mappingProblems", () => {
  it("needs Title and allows each field once", () => {
    expect(mappingProblems(["", "client"])).toEqual({ titleMissing: true, duplicates: [] });
    expect(mappingProblems(["title", "owner", "owner", ""])).toEqual({
      titleMissing: false,
      duplicates: [{ field: "owner", columns: [1, 2] }],
    });
    expect(mappingUsable(mappingProblems(["title", "client", ""]))).toBe(true);
    expect(mappingUsable(mappingProblems(["client"]))).toBe(false);
    expect(mappingUsable(mappingProblems(["title", "title"]))).toBe(false);
  });
});

describe("fixes", () => {
  it("round-trips and drops entries that are not whole", () => {
    const fix = { field: "client" as const, value: valueKey("  Bluebrd   DENTAL "), id: "abc" };
    expect(fix.value).toBe("bluebrd dental");
    expect(decodeFixes([encodeFix(fix), "nonsense", "planet\tx\ty", "client\tx\ty\tz"])).toEqual([fix]);
  });
});

describe("checkMappingInput", () => {
  const good = { mapping: ["title", ""], dateOrder: null, fixes: [] };
  it("accepts what the page sends", () => {
    expect(checkMappingInput(good, 2)).toEqual(good);
    expect(
      checkMappingInput(
        { ...good, dateOrder: "mdy", fixes: [{ field: "person", value: " Sam  Okafor", id: "u1" }] },
        2,
      ),
    ).toEqual({ ...good, dateOrder: "mdy", fixes: [{ field: "person", value: "sam okafor", id: "u1" }] });
  });

  it("refuses a forged shape", () => {
    const bad: unknown[] = [
      null,
      "x",
      { ...good, mapping: ["title"] },
      { ...good, mapping: ["title", "price"] },
      { ...good, mapping: "title," },
      { ...good, dateOrder: "ymd" },
      { ...good, fixes: "x" },
      { ...good, fixes: [{ field: "task", value: "a", id: "b" }] },
      { ...good, fixes: [{ field: "client", value: "", id: "b" }] },
      { ...good, fixes: [{ field: "client", value: "a\tb", id: "b" }] },
      { ...good, fixes: [{ field: "client", value: "a", id: 5 }] },
      { ...good, fixes: Array.from({ length: 301 }, () => ({ field: "client", value: "a", id: "b" })) },
    ];
    for (const input of bad) expect(checkMappingInput(input, 2), JSON.stringify(input)).toBeNull();
  });
});

describe("joinNames", () => {
  it("reads as a list", () => {
    expect(joinNames([])).toBe("");
    expect(joinNames(["a"])).toBe("a");
    expect(joinNames(["a", "b"])).toBe("a and b");
    expect(joinNames(["a", "b", "c"])).toBe("a, b and c");
  });
});
