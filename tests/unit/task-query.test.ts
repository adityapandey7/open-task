import { describe, expect, it } from "vitest";
import {
  ATTENTION_TOP,
  IN_REVIEW_HOURS,
  inReviewBefore,
  NOT_UPDATED_DAYS,
  notUpdatedBefore,
} from "../../src/lib/attention";
import {
  attentionConditions,
  canonicalTaskQuery,
  EMPTY_QUERY,
  hasFilters,
  MAX_VALUES_PER_FIELD,
  parseTaskQuery,
  presetConditions,
  presetQuery,
  resolveTaskQuery,
  serialiseTaskQuery,
  SUMMARY_PRESETS,
  taskQueryHref,
} from "../../src/lib/task-query";
import { localDayStart, localWeekStart } from "../../src/lib/work-day";

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const parse = (text: string) => parseTaskQuery(new URLSearchParams(text));

describe("parseTaskQuery", () => {
  it("is the empty query for nothing, and serialises to nothing", () => {
    expect(parse("")).toEqual(EMPTY_QUERY);
    expect(serialiseTaskQuery(parse(""))).toBe("");
    expect(taskQueryHref("/tasks", parse(""))).toBe("/tasks");
    expect(hasFilters(parse(""))).toBe(false);
  });

  it("round-trips in canonical order whatever order it arrived in", () => {
    const messy =
      "page=3&order=latest&view=kanban&group=client&tag=t2&tag=t1&approval=pending&dueTo=2026-12-31&dueFrom=2026-12-01&priority=urgent&priority=low&status=s1&assignedBy=m2&assignee=m1&project=p1&client=c2&client=c1";
    const canonical = canonicalTaskQuery(new URLSearchParams(messy));
    expect(canonical).toBe(
      "client=c1&client=c2&project=p1&assignee=m1&assignedBy=m2&status=s1&priority=low&priority=urgent&dueFrom=2026-12-01&dueTo=2026-12-31&approval=pending&tag=t1&tag=t2&group=client&view=kanban&order=latest&page=3",
    );
    // Parsing the canonical form gives the same query and the same text.
    expect(canonicalTaskQuery(new URLSearchParams(canonical))).toBe(canonical);
    expect(serialiseTaskQuery(parse(canonical))).toBe(canonical);
  });

  it("reads Next's searchParams object as well", () => {
    const query = parseTaskQuery({ client: ["a", "b"], status: "s", page: "2" });
    expect(query.clients).toEqual(["a", "b"]);
    expect(query.statuses).toEqual(["s"]);
    expect(query.page).toBe(2);
  });

  it("drops repeats, and keeps a multi-value field sorted and unique", () => {
    expect(parse("client=b&client=a&client=b").clients).toEqual(["a", "b"]);
  });

  it("drops a single-valued param given twice, or given an unknown value", () => {
    const query = parse(
      "view=kanban&view=calendar&group=client&group=status&due=overdue&due=today&order=latest&order=soonest&page=2&page=3",
    );
    expect(query.view).toBe("list");
    expect(query.group).toBeNull();
    expect(query.due).toBeNull();
    expect(query.order).toBe("soonest");
    expect(query.page).toBe(1);
    expect(parse("view=wall&group=x&due=soon").view).toBe("list");
    expect(parse("group=weird").group).toBeNull();
  });

  it("drops invalid values without throwing", () => {
    const query = parse(
      "client=" + encodeURIComponent("a b") + "&client=ok&project=" + "x".repeat(65) +
        "&priority=critical&priority=high&approval=maybe&approval=none&dueFrom=2026-02-30&dueTo=nope&page=-4&open=yes&done=always",
    );
    expect(query.clients).toEqual(["ok"]);
    expect(query.projects).toEqual([]);
    expect(query.priorities).toEqual(["high"]);
    expect(query.approvals).toEqual(["none"]);
    expect(query.dueFrom).toBeNull();
    expect(query.dueTo).toBeNull();
    expect(query.page).toBe(1);
    expect(query.open).toBe(false);
    expect(query.doneThisWeek).toBe(false);
  });

  it("drops a due range that ends before it starts, and a range beside a preset", () => {
    const backwards = parse("dueFrom=2026-12-10&dueTo=2026-12-01");
    expect(backwards.dueFrom).toBeNull();
    expect(backwards.dueTo).toBeNull();
    const both = parse("due=overdue&dueFrom=2026-12-01");
    expect(both.due).toBe("overdue");
    expect(both.dueFrom).toBeNull();
    expect(serialiseTaskQuery(both)).toBe("due=overdue");
  });

  it("caps how many values a field keeps", () => {
    const many = Array.from({ length: 500 }, (_, i) => `client=c${i}`).join("&");
    expect(parse(many).clients.length).toBeLessThanOrEqual(MAX_VALUES_PER_FIELD);
  });

  it("survives hostile input: prototype keys, nested values, junk types", () => {
    for (const hostile of [
      null,
      undefined,
      "client=a" as never,
      { __proto__: { client: "a" } } as never,
      { client: { toString: 1 } } as never,
      { client: [1, null, {}, "ok"] } as never,
      { page: 1e309 } as never,
      { constructor: "x", hasOwnProperty: ["y"] } as never,
      new URLSearchParams("client=%00&client=%E0%A4%A"),
    ]) {
      expect(() => parseTaskQuery(hostile)).not.toThrow();
    }
    expect(parseTaskQuery({ client: [1, null, {}, "ok"] } as never).clients).toEqual(["ok"]);
    // Inherited keys are not read.
    expect(parseTaskQuery({ __proto__: { client: "a" } } as never).clients).toEqual([]);
  });

  it("canonical text only holds known params", () => {
    expect(canonicalTaskQuery(new URLSearchParams("evil=1&client=a&__proto__=2"))).toBe(
      "client=a",
    );
  });

  it("keeps the old list address working: page and order only", () => {
    expect(serialiseTaskQuery(parse("order=latest&page=2"))).toBe("order=latest&page=2");
    expect(parse("page=999999999").page).toBe(1);
  });
});

describe("resolveTaskQuery and the summary presets", () => {
  // Wednesday 9 Dec 2026, 10:00 IST.
  const wed = new Date("2026-12-09T04:30:00Z");

  it("maps plural fields to plain conditions, upper-casing priorities", () => {
    const found = resolveTaskQuery(
      parse("client=c&assignee=m&priority=high&approval=changes-requested&tag=t"),
      wed,
    );
    expect(found).toEqual({
      inClients: ["c"],
      inOwners: ["m"],
      inPriorities: ["HIGH"],
      inApprovalStates: ["CHANGES_REQUESTED"],
      inTags: ["t"],
    });
  });

  it("never produces an empty list: a field is absent or has values", () => {
    expect(resolveTaskQuery(EMPTY_QUERY, wed)).toEqual({});
  });

  it("due today is the workspace-local day, either side of the IST rollover", () => {
    const query = parse("due=today");
    expect(resolveTaskQuery(query, new Date("2026-12-09T18:29:59Z")).due).toEqual({
      from: day("2026-12-09"),
      to: day("2026-12-09"),
    });
    expect(resolveTaskQuery(query, new Date("2026-12-09T18:30:00Z")).due).toEqual({
      from: day("2026-12-10"),
      to: day("2026-12-10"),
    });
  });

  it("overdue is before local today, and not Done or Parked", () => {
    expect(resolveTaskQuery(parse("due=overdue"), wed)).toEqual({
      due: { to: day("2026-12-08") },
      notCategories: ["DONE", "PARKED"],
    });
  });

  it("this week runs Monday to Sunday, and Sunday belongs to the week that ends", () => {
    expect(resolveTaskQuery(parse("due=this-week"), wed).due).toEqual({
      from: day("2026-12-07"),
      to: day("2026-12-13"),
    });
    // Sunday 13 Dec 23:00 IST.
    expect(
      resolveTaskQuery(parse("due=this-week"), new Date("2026-12-13T17:30:00Z")).due,
    ).toEqual({ from: day("2026-12-07"), to: day("2026-12-13") });
    // Monday 14 Dec 00:00 IST = Sunday 18:30 UTC starts the next week.
    expect(
      resolveTaskQuery(parse("due=this-week"), new Date("2026-12-13T18:30:00Z")).due,
    ).toEqual({ from: day("2026-12-14"), to: day("2026-12-20") });
  });

  it("a range keeps open ends open", () => {
    expect(resolveTaskQuery(parse("dueFrom=2026-12-01"), wed).due).toEqual({
      from: day("2026-12-01"),
    });
    expect(resolveTaskQuery(parse("dueTo=2026-12-31"), wed).due).toEqual({
      to: day("2026-12-31"),
    });
  });

  it("localWeekStart and localDayStart use Asia/Kolkata", () => {
    expect(localWeekStart(new Date("2026-12-13T18:29:59Z"))).toEqual(day("2026-12-07"));
    expect(localWeekStart(new Date("2026-12-13T18:30:00Z"))).toEqual(day("2026-12-14"));
    // Monday 00:00 IST is Sunday 18:30 UTC.
    expect(localDayStart(day("2026-12-07"), wed)).toEqual(
      new Date("2026-12-06T18:30:00Z"),
    );
  });

  it("every preset is a URL the parser reads back to the same conditions", () => {
    for (const preset of SUMMARY_PRESETS) {
      const query = presetQuery(preset);
      const reparsed = parse(serialiseTaskQuery(query));
      expect(reparsed).toEqual(query);
      expect(presetConditions(preset, wed)).toEqual(resolveTaskQuery(reparsed, wed));
    }
  });

  it("maps each preset as the plan words it", () => {
    expect(presetConditions("open", wed)).toEqual({ notCategories: ["DONE", "PARKED"] });
    expect(presetConditions("due-today", wed)).toEqual({
      due: { from: day("2026-12-09"), to: day("2026-12-09") },
      notCategories: ["DONE", "PARKED"],
    });
    expect(presetConditions("overdue", wed)).toEqual({
      due: { to: day("2026-12-08") },
      notCategories: ["DONE", "PARKED"],
    });
    expect(presetConditions("waiting", wed)).toEqual({ inApprovalStates: ["PENDING"] });
    expect(presetConditions("completed-week", wed)).toEqual({
      categories: ["DONE"],
      statusChangedFrom: new Date("2026-12-06T18:30:00Z"),
    });
  });

  it("href for a preset opens the list that matches its count", () => {
    expect(taskQueryHref("/dashboard", presetQuery("overdue"))).toBe(
      "/dashboard?due=overdue&open=1",
    );
  });
});

describe("attention thresholds", () => {
  const now = new Date("2026-12-09T12:00:00.000Z");

  it("holds the plan's numbers in one place", () => {
    expect(IN_REVIEW_HOURS).toBe(72);
    expect(NOT_UPDATED_DAYS).toBe(7);
    expect(ATTENTION_TOP).toBe(5);
  });

  it("measures elapsed time: exactly 72 hours is not yet more than 72", () => {
    expect(inReviewBefore(now)).toEqual(new Date("2026-12-06T12:00:00.000Z"));
    const cut = inReviewBefore(now);
    const exactly = new Date(now.getTime() - 72 * 3_600_000);
    expect(exactly < cut).toBe(false);
    expect(new Date(exactly.getTime() - 1) < cut).toBe(true);
  });

  it("7 days is 168 hours, whatever the calendar", () => {
    expect(notUpdatedBefore(now)).toEqual(new Date("2026-12-02T12:00:00.000Z"));
  });

  it("builds the four rules' conditions", () => {
    expect(attentionConditions("in-review", now)).toEqual({
      statusRole: "REVIEW",
      notCategories: ["DONE", "PARKED"],
      statusChangedBefore: inReviewBefore(now),
    });
    expect(attentionConditions("not-updated", now)).toEqual({
      notCategories: ["DONE", "PARKED"],
      updatedBefore: notUpdatedBefore(now),
    });
    // A completed or parked task is in no group, whatever its approval.
    expect(attentionConditions("pending-approval", now)).toEqual({
      inApprovalStates: ["PENDING"],
      notCategories: ["DONE", "PARKED"],
    });
    expect(attentionConditions("overdue", now).due).toEqual({ to: day("2026-12-08") });
  });
});

describe("the email filter (E10 S82)", () => {
  it("reads any and triage, and nothing else", () => {
    expect(parse("email=triage").email).toBe("triage");
    expect(parse("email=any").email).toBe("any");
    expect(parse("email=other").email).toBeNull();
    expect(parse("email=any&email=triage").email).toBeNull();
    expect(parse("").email).toBeNull();
  });
  it("serialises, counts as a filter and resolves to the data layer's conditions", () => {
    const query = { ...EMPTY_QUERY, email: "triage" as const };
    expect(serialiseTaskQuery(query)).toBe("email=triage");
    expect(hasFilters(query)).toBe(true);
    expect(resolveTaskQuery(query, new Date("2026-12-09T05:00:00Z"))).toEqual({
      needsTriage: true,
    });
    expect(
      resolveTaskQuery({ ...EMPTY_QUERY, email: "any" }, new Date("2026-12-09T05:00:00Z")),
    ).toEqual({ fromEmail: true });
  });
});
