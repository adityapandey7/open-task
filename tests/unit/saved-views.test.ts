import { describe, expect, it } from "vitest";
import {
  canSave,
  checkName,
  describeView,
  failureText,
  forSurface,
  keepView,
  mayShareViews,
  nameKeyOf,
  NAME_MAX,
  openHref,
  parseViewQuery,
  sameAsView,
  tidyName,
  viewQueryOf,
  viewSummary,
} from "../../src/lib/saved-views";
import { EMPTY_OPTIONS } from "../../src/lib/task-filters";
import {
  EMPTY_QUERY,
  parseTaskQuery,
  serialiseTaskQuery,
} from "../../src/lib/task-query";

const q = (search: string) => new URLSearchParams(search);

describe("view names", () => {
  it("tidies spaces and compares ignoring case and spaces", () => {
    expect(tidyName("  Waiting   on clients ")).toBe("Waiting on clients");
    expect(nameKeyOf("  WAITING  on   Clients")).toBe(nameKeyOf("waiting on clients"));
    expect(nameKeyOf("Waiting on clients")).not.toBe(nameKeyOf("Waiting on client"));
  });

  it("asks for a name, and at most 60 characters", () => {
    expect(checkName("")).toMatchObject({ ok: false, error: "empty" });
    expect(checkName("   ")).toMatchObject({ ok: false, error: "empty" });
    expect(checkName(undefined)).toMatchObject({ ok: false, error: "empty" });
    expect(checkName(42)).toMatchObject({ ok: false, error: "empty" });
    expect(checkName("x".repeat(NAME_MAX))).toEqual({
      ok: true,
      name: "x".repeat(NAME_MAX),
    });
    expect(checkName("x".repeat(NAME_MAX + 1))).toEqual({
      ok: false,
      error: "too-long",
      length: NAME_MAX + 1,
    });
  });

  it("counts characters a person sees, not code units", () => {
    expect(checkName("😀".repeat(NAME_MAX)).ok).toBe(true);
    expect(checkName("😀".repeat(NAME_MAX + 1)).ok).toBe(false);
  });

  it("words each refusal", () => {
    expect(failureText({ error: "too-long", length: 125 }, "TASKS")).toBe(
      "Use 60 characters or fewer. Yours is 125.",
    );
    expect(failureText({ error: "taken", name: "A" }, "MY_WORK")).toContain(
      'on My Work',
    );
    expect(failureText({ error: "limit", surface: "DASHBOARD" }, "DASHBOARD")).toBe(
      "You have 50 views on Dashboard. Delete one you no longer use before saving another.",
    );
  });
});

describe("what a view stores", () => {
  it("is the canonical query: sorted, page one, no marker, no hostile values", () => {
    expect(
      viewQueryOf(
        "TASKS",
        q("page=3&savedView=sv1&status=b&client=z&client=a&junk=1&group=client&due=overdue"),
      ),
    ).toBe("client=a&client=z&status=b&due=overdue&group=client");
    // Hostile input is dropped by the same parser, never thrown.
    expect(viewQueryOf("TASKS", q("client=%00&group=owner&priority=x"))).toBe("");
  });

  it("round trips: what is stored parses back to the same query", () => {
    const stored = viewQueryOf("TASKS", q("tag=t1&approval=pending&dueFrom=2026-12-01&dueTo=2026-12-07&order=latest"));
    expect(serialiseTaskQuery(parseViewQuery("TASKS", stored))).toBe(stored);
  });

  it("keeps this week relative: the preset, not its dates", () => {
    expect(viewQueryOf("TASKS", q("due=this-week"))).toBe("due=this-week");
  });

  it("cleans for My Work: no assignee filter, no group by person", () => {
    expect(viewQueryOf("MY_WORK", q("assignee=m1&client=c1&group=assignee"))).toBe(
      "client=c1",
    );
    expect(viewQueryOf("MY_WORK", q("group=status&view=kanban"))).toBe("group=status");
    expect(viewQueryOf("DASHBOARD", q("assignee=m1&group=assignee"))).toBe(
      "assignee=m1&group=assignee",
    );
    expect(forSurface("MY_WORK", parseTaskQuery(q("group=project"))).group).toBe("project");
  });

  it("needs a filter or a grouping to be worth saving", () => {
    expect(canSave(EMPTY_QUERY)).toBe(false);
    expect(canSave(parseTaskQuery(q("order=latest&page=2")))).toBe(false);
    expect(canSave(parseTaskQuery(q("group=client")))).toBe(true);
    expect(canSave(parseTaskQuery(q("open=1")))).toBe(true);
  });

  it("leaves the view when nothing is left to save", () => {
    const open = { ...parseTaskQuery(q("group=client")), savedView: "v1" };
    expect(keepView(open).savedView).toBe("v1");
    expect(keepView({ ...open, group: null }).savedView).toBeNull();
  });
});

describe("the savedView marker", () => {
  it("reads one well-formed id and no more", () => {
    expect(parseTaskQuery(q("savedView=abc-123")).savedView).toBe("abc-123");
    expect(parseTaskQuery(q("savedView=a&savedView=b")).savedView).toBeNull();
    expect(parseTaskQuery(q("savedView=a b")).savedView).toBeNull();
    expect(parseTaskQuery(q("savedView=")).savedView).toBeNull();
    expect(parseTaskQuery({ savedView: ["x", "y"] }).savedView).toBeNull();
  });

  it("is written last, and narrows nothing", () => {
    const query = { ...parseTaskQuery(q("client=a&group=client")), savedView: "v1" };
    expect(serialiseTaskQuery(query)).toBe("client=a&group=client&savedView=v1");
    expect(canSave({ ...EMPTY_QUERY, savedView: "v1" })).toBe(false);
  });

  it("opens a view at its page with its filters and the marker", () => {
    expect(openHref("TASKS", { id: "v1", query: "client=a&group=client" })).toBe(
      "/tasks?client=a&group=client&savedView=v1",
    );
    expect(openHref("MY_WORK", { id: "v2", query: "group=status" })).toBe(
      "/home?group=status&savedView=v2",
    );
    expect(openHref("DASHBOARD", { id: "v3", query: "due=overdue" })).toBe(
      "/dashboard?due=overdue&savedView=v3",
    );
  });
});

describe("is the opened view changed?", () => {
  const stored = "client=a&group=client";
  it("ignores the page and the marker, notices any filter or grouping", () => {
    const base = parseTaskQuery(q("client=a&group=client&page=2&savedView=v1"));
    expect(sameAsView("TASKS", base, stored)).toBe(true);
    expect(sameAsView("TASKS", { ...base, group: null }, stored)).toBe(false);
    expect(sameAsView("TASKS", { ...base, statuses: ["s"] }, stored)).toBe(false);
  });
});

describe("sharing a view (S53)", () => {
  it("is for Admins and Managers only", () => {
    expect(["ADMIN", "MANAGER"].map(mayShareViews)).toEqual([true, true]);
    for (const role of ["MEMBER", "GUEST", "CLIENT", "", "admin", "OWNER"]) {
      expect(mayShareViews(role), role).toBe(false);
    }
  });

  it("a shared view opens to the opener's address, never the creator's scope", () => {
    // The stored query is only filters and grouping: ids, never rows or a
    // viewer. Opening it hands those ids to the opener's own list.
    const stored = viewQueryOf("TASKS", q("client=a&client=b&due=this-week&group=client"));
    expect(stored).not.toMatch(/owner|viewer|member|scope/i);
    expect(openHref("TASKS", { id: "sv1", query: stored })).toBe(
      "/tasks?client=a&client=b&due=this-week&group=client&savedView=sv1",
    );
  });

  it("says a view that is gone or no longer shared in one sentence", () => {
    expect(failureText({ error: "gone" }, "TASKS")).toBe(
      "That view is not available. It may have been deleted or is no longer shared.",
    );
  });
});

describe("what the menu says about a view", () => {
  const options = {
    ...EMPTY_OPTIONS,
    clients: [
      { id: "a", label: "Acme Retail" },
      { id: "n", label: "Northstar Clinics" },
    ],
  };
  const now = new Date("2026-12-09T05:00:00Z");

  it("lists the filters, then the grouping", () => {
    expect(
      describeView(parseTaskQuery(q("client=a&client=n&due=overdue&group=client")), options, now),
    ).toBe("Client: Acme Retail, Northstar Clinics. Due: Overdue. Grouped by Client");
  });

  it("leaves out a value the viewer cannot use, and says Day for My Work", () => {
    expect(describeView(parseTaskQuery(q("client=zzz&group=status")), options, now)).toBe(
      "Grouped by Status",
    );
    expect(describeView(parseTaskQuery(q("client=a")), options, now, "MY_WORK")).toBe(
      "Client: Acme Retail. Grouped by Day",
    );
  });

  it("lists what a save keeps, line by line", () => {
    expect(
      viewSummary(
        "TASKS",
        parseTaskQuery(q("client=a&client=n&due=overdue&group=status")),
        options,
        now,
      ),
    ).toEqual([
      ["Page", "Tasks"],
      ["Filters", "Client: Acme Retail, Northstar Clinics. Due: Overdue"],
      ["Grouping", "Status"],
      ["Sort", "Due date, earliest first"],
    ]);
    // Only a grouping, on another layout; and My Work's own default.
    expect(
      viewSummary("DASHBOARD", parseTaskQuery(q("group=client&view=kanban")), options, now).slice(0, 3),
    ).toEqual([
      ["Page", "Dashboard (Kanban)"],
      ["Filters", "No filters"],
      ["Grouping", "Client"],
    ]);
    expect(
      viewSummary("MY_WORK", parseTaskQuery(q("client=a&view=kanban&group=assignee")), options, now).slice(0, 3),
    ).toEqual([
      ["Page", "My Work"],
      ["Filters", "Client: Acme Retail"],
      ["Grouping", "Day"],
    ]);
  });
});
