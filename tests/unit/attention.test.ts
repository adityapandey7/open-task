// S48: the attention panel's rules, reasons and URL presets. Pure.
import { describe, expect, it } from "vitest";
import { inReviewBefore, notUpdatedBefore } from "../../src/lib/attention";
import {
  allClear,
  attentionOf,
  attentionRow,
  elapsedText,
  GROUP_TEXT,
  reasonOf,
  type LineFacts,
} from "../../src/lib/attention-view";
import {
  ATTENTION_RULES,
  attentionConditions,
  attentionQuery,
  canonicalTaskQuery,
  EMPTY_QUERY,
  hasFilters,
  parseTaskQuery,
  resolveTaskQuery,
  serialiseTaskQuery,
} from "../../src/lib/task-query";

// Fri 11 Dec 2026, 10:00 in Kolkata.
const NOW = new Date("2026-12-11T04:30:00.000Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const parse = (text: string) => parseTaskQuery(new URLSearchParams(text));

const line = (over: Partial<LineFacts> = {}): LineFacts => ({
  number: 233,
  title: "Update menu board artwork",
  dueDate: null,
  statusChangedAt: NOW,
  updatedAt: NOW,
  requestedAt: null,
  owner: { name: "Rahul Verma", email: "rahul@example.com" },
  client: { name: "Tidal Fitness" },
  project: { name: "Menu refresh" },
  ...over,
});

describe("the attention URL presets", () => {
  it("parses in-review-3d and stale-7d, and drops anything else", () => {
    expect(parse("attention=in-review-3d").attention).toBe("in-review-3d");
    expect(parse("attention=stale-7d").attention).toBe("stale-7d");
    expect(parse("attention=soon").attention).toBeNull();
    expect(parse("attention=stale-7d&attention=in-review-3d").attention).toBeNull();
  });

  it("round-trips and counts as a filter", () => {
    for (const text of ["attention=in-review-3d", "attention=stale-7d"]) {
      expect(canonicalTaskQuery(new URLSearchParams(text))).toBe(text);
      expect(hasFilters(parse(text))).toBe(true);
    }
    expect(hasFilters(EMPTY_QUERY)).toBe(false);
  });

  it("resolves to the 72 hour and 7 day instants, open tasks only", () => {
    expect(resolveTaskQuery(parse("attention=in-review-3d"), NOW)).toEqual({
      statusRole: "REVIEW",
      statusChangedBefore: inReviewBefore(NOW),
      notCategories: ["DONE", "PARKED"],
    });
    expect(resolveTaskQuery(parse("attention=stale-7d"), NOW)).toEqual({
      updatedBefore: notUpdatedBefore(NOW),
      notCategories: ["DONE", "PARKED"],
    });
  });

  it("gives each group the query its View all link opens", () => {
    expect(ATTENTION_RULES).toEqual([
      "overdue",
      "in-review",
      "pending-approval",
      "not-updated",
    ]);
    expect(serialiseTaskQuery(attentionQuery("overdue"))).toBe(
      "due=overdue&open=1",
    );
    expect(serialiseTaskQuery(attentionQuery("in-review"))).toBe(
      "attention=in-review-3d",
    );
    expect(serialiseTaskQuery(attentionQuery("pending-approval"))).toBe(
      "approval=pending&open=1",
    );
    expect(serialiseTaskQuery(attentionQuery("not-updated"))).toBe(
      "attention=stale-7d",
    );
  });

  it("the conditions of a group are those of its link, for every group", () => {
    for (const rule of ATTENTION_RULES) {
      const viaUrl = resolveTaskQuery(
        parse(serialiseTaskQuery(attentionQuery(rule))),
        NOW,
      );
      expect(attentionConditions(rule, NOW)).toEqual(viaUrl);
      // Completed and Parked are in no group.
      expect(attentionConditions(rule, NOW).notCategories).toEqual([
        "DONE",
        "PARKED",
      ]);
    }
  });

  it("recognises a group's link, and only that", () => {
    expect(attentionOf(attentionQuery("in-review"))).toBe("in-review");
    expect(attentionOf({ ...attentionQuery("not-updated"), page: 3 })).toBe(
      "not-updated",
    );
    expect(attentionOf(attentionQuery("pending-approval"))).toBe(
      "pending-approval",
    );
    expect(attentionOf(EMPTY_QUERY)).toBeNull();
    expect(
      attentionOf({ ...attentionQuery("in-review"), clients: ["a"] }),
    ).toBeNull();
  });
});

describe("elapsed time", () => {
  it("is hours and days of real time, not calendar days", () => {
    expect(elapsedText(ago(30 * 60_000), NOW)).toBe("less than an hour");
    expect(elapsedText(ago(HOUR), NOW)).toBe("1 hour");
    expect(elapsedText(ago(5 * HOUR), NOW)).toBe("5 hours");
    expect(elapsedText(ago(DAY), NOW)).toBe("1 day");
    expect(elapsedText(ago(3 * DAY + 5 * HOUR + 59 * 60_000), NOW)).toBe(
      "3 days 5 hours",
    );
    expect(elapsedText(ago(7 * DAY), NOW)).toBe("7 days");
  });

  it("never goes negative", () => {
    expect(elapsedText(new Date(NOW.getTime() + DAY), NOW)).toBe(
      "less than an hour",
    );
  });
});

describe("reason lines", () => {
  it("overdue names the due date and the days late", () => {
    expect(
      reasonOf("overdue", line({ dueDate: new Date("2026-12-02T00:00:00Z") }), NOW),
    ).toBe("Due 2 Dec, 9 days overdue");
    expect(
      reasonOf("overdue", line({ dueDate: new Date("2026-12-10T00:00:00Z") }), NOW),
    ).toBe("Due 10 Dec, 1 day overdue");
  });

  it("in review counts from the last status change", () => {
    expect(
      reasonOf("in-review", line({ statusChangedAt: ago(7 * DAY) }), NOW),
    ).toBe("In review for 7 days");
    expect(
      reasonOf("in-review", line({ statusChangedAt: ago(3 * DAY + 5 * HOUR) }), NOW),
    ).toBe("In review for 3 days 5 hours");
  });

  it("pending approval counts from the day it was sent", () => {
    expect(
      reasonOf(
        "pending-approval",
        line({ requestedAt: new Date("2026-12-01T06:00:00Z") }),
        NOW,
      ),
    ).toBe("Sent Tue 1 Dec, waiting 9 days 22 hours");
  });

  it("not updated counts from updatedAt", () => {
    expect(
      reasonOf("not-updated", line({ updatedAt: ago(9 * DAY) }), NOW),
    ).toBe("Last updated Wed 2 Dec, 9 days ago");
  });
});

describe("rows and states", () => {
  it("builds a row with the key, client and project, owner and reason", () => {
    const row = attentionRow(
      "overdue",
      line({ dueDate: new Date("2026-12-02T00:00:00Z") }),
      NOW,
    );
    expect(row).toEqual({
      key: "T-233",
      title: "Update menu board artwork",
      client: "Tidal Fitness",
      project: "Menu refresh",
      owner: "Rahul Verma",
      why: "Due 2 Dec, 9 days overdue",
      urgent: true,
    });
    expect(
      attentionRow("not-updated", line({ owner: { name: null, email: "x@y.in" } }), NOW)
        .owner,
    ).toBe("x@y.in");
    expect(attentionRow("in-review", line(), NOW).urgent).toBe(false);
  });

  it("all clear needs all four groups, all empty", () => {
    const group = (rule: (typeof ATTENTION_RULES)[number], count: number) => ({
      rule,
      count,
      rows: [],
    });
    const zeros = ATTENTION_RULES.map((rule) => group(rule, 0));
    expect(allClear(zeros)).toBe(true);
    expect(allClear(zeros.slice(1))).toBe(false);
    expect(allClear([group("overdue", 1), ...zeros.slice(1)])).toBe(false);
  });

  it("titles the four groups as the mockup does", () => {
    expect(ATTENTION_RULES.map((rule) => GROUP_TEXT[rule].title)).toEqual([
      "Overdue",
      "In review for more than 3 days",
      "Pending client approval",
      "Not updated in 7 days",
    ]);
  });
});
