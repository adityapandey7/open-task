import { describe, expect, it } from "vitest";
import {
  columnsFor,
  groupLabel,
  groupName,
  groupSummary,
  orderGroups,
  pageNote,
  sliceGroups,
  type GroupCount,
} from "../../src/lib/task-groups";
import {
  EMPTY_QUERY,
  ignoredFilters,
  parseTaskQuery,
  serialiseTaskQuery,
} from "../../src/lib/task-query";

const g = (
  key: string | null,
  name: string,
  count: number,
  extra: Partial<GroupCount> = {},
): GroupCount => ({ key, name, sub: null, position: 0, count, ...extra });

describe("ordering groups", () => {
  it("names A to Z, ignoring case, with 'none' last", () => {
    const ordered = orderGroups("client", [
      g(null, "", 1),
      g("c", "zeta", 1),
      g("a", "Acme", 1),
      g("b", "beta", 1),
    ]);
    expect(ordered.map((x) => x.key)).toEqual(["a", "b", "c", null]);
  });

  it("is total: equal names fall back to the project's client, then the id", () => {
    const ordered = orderGroups("project", [
      g("p2", "Launch", 1, { sub: "Northstar" }),
      g("p1", "Launch", 1, { sub: "Acme" }),
      g("p0", "Launch", 1, { sub: "Acme" }),
    ]);
    expect(ordered.map((x) => x.key)).toEqual(["p0", "p1", "p2"]);
  });

  it("statuses follow the workflow, not the alphabet", () => {
    const ordered = orderGroups("status", [
      g("done", "Completed", 1, { position: 5 }),
      g("new", "Not started", 1, { position: 0 }),
      g("wip", "Active", 1, { position: 2 }),
    ]);
    expect(ordered.map((x) => x.name)).toEqual(["Not started", "Active", "Completed"]);
  });

  it("does not change what it is given", () => {
    const input = [g("b", "B", 1), g("a", "A", 1)];
    orderGroups("client", input);
    expect(input.map((x) => x.key)).toEqual(["b", "a"]);
  });

  it("names the 'none' group by what it is not", () => {
    expect(groupName("client", g(null, "", 1))).toBe("No client");
    expect(groupName("project", g(null, "", 1))).toBe("No project");
    expect(groupName("assignee", g(null, "", 1))).toBe("Unassigned");
    expect(groupName("client", g("a", "Acme", 1))).toBe("Acme");
  });
});

describe("which part of which group a page holds", () => {
  const groups = [g("a", "A", 31), g("b", "B", 18), g("c", "C", 11), g("d", "D", 2)];

  it("page 1 stops inside the first group", () => {
    const slices = sliceGroups(groups, 0, 25);
    expect(slices.map((s) => [s.group.key, s.before, s.take])).toEqual([["a", 0, 25]]);
  });

  it("page 2 finishes it, takes the next whole and starts the one after", () => {
    const slices = sliceGroups(groups, 25, 25);
    expect(slices.map((s) => [s.group.key, s.before, s.take])).toEqual([
      ["a", 25, 6],
      ["b", 0, 18],
      ["c", 0, 1],
    ]);
  });

  it("the last page holds what is left, and nothing past the end", () => {
    const slices = sliceGroups(groups, 50, 25);
    expect(slices.map((s) => [s.group.key, s.before, s.take])).toEqual([
      ["c", 1, 10],
      ["d", 0, 2],
    ]);
    expect(sliceGroups(groups, 500, 25)).toEqual([]);
    expect(sliceGroups([], 0, 25)).toEqual([]);
  });

  it("every row of every page is taken exactly once", () => {
    const seen: Record<string, number> = {};
    for (let skip = 0; skip < 62; skip += 25) {
      for (const s of sliceGroups(groups, skip, 25)) {
        seen[s.group.key!] = (seen[s.group.key!] ?? 0) + s.take;
      }
    }
    expect(seen).toEqual({ a: 31, b: 18, c: 11, d: 2 });
  });
});

describe("the words", () => {
  it("says how much of a group is on the page, only when there are pages", () => {
    expect(pageNote({ count: 31, shown: 25 }, 3)).toBe("25 on this page");
    expect(pageNote({ count: 18, shown: 18 }, 3)).toBe("all 18 on this page");
    expect(pageNote({ count: 4, shown: 4 }, 1)).toBeNull();
  });

  it("summarises groups, with and without filters", () => {
    expect(groupSummary(10, 4, null)).toBe("10 tasks in 4 groups");
    expect(groupSummary(1, 1, null)).toBe("1 task in 1 group");
    expect(groupSummary(4, 3, 10)).toBe("4 of 10 tasks match, in 3 groups");
  });

  it("labels the choices and drops the column a heading repeats", () => {
    expect(groupLabel(null)).toBe("None");
    expect(groupLabel("project")).toBe("Project");
    expect(columnsFor(null)).toEqual({
      place: "Client / project",
      person: "Owner",
      status: true,
    });
    expect(columnsFor("status").place).toBe("Client / project");
    expect(columnsFor("client").place).toBe("Project");
    expect(columnsFor("assignee").person).toBe("Assigned by");
    expect(columnsFor("status").status).toBe(false);
    expect(columnsFor("project").place).toBeNull();
  });
});

describe("group= in the address", () => {
  const parse = (search: string) => parseTaskQuery(new URLSearchParams(search));

  it("accepts the four groupings and round-trips them", () => {
    for (const group of ["client", "assignee", "status", "project"] as const) {
      const query = parse(`group=${group}`);
      expect(query.group).toBe(group);
      expect(serialiseTaskQuery(query)).toBe(`group=${group}`);
    }
    expect(serialiseTaskQuery({ ...EMPTY_QUERY, group: null })).toBe("");
  });

  it("drops anything else and names it in the notice", () => {
    for (const bad of ["owner", "", "CLIENT", "client&group=status", "__proto__"]) {
      const search = `group=${encodeURIComponent(bad)}`;
      expect(parse(search).group).toBeNull();
    }
    expect(ignoredFilters(new URLSearchParams("group=owner"))).toEqual(["grouping"]);
    expect(ignoredFilters(new URLSearchParams("group=client&group=status"))).toEqual([
      "grouping",
    ]);
    expect(ignoredFilters(new URLSearchParams("group=client"))).toEqual([]);
    expect(ignoredFilters(new URLSearchParams(""))).toEqual([]);
  });
});
