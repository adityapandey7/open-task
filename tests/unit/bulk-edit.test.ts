import { describe, expect, it } from "vitest";
import {
  applyBlocker,
  BULK_CAP,
  datesChange,
  keysBetween,
  readChange,
  REASONS,
  taskCount,
  type BulkReason,
  type DateChoice,
} from "../../src/lib/bulk-edit";

const none: DateChoice = { mode: "keep", value: "" };
const set = (value: string): DateChoice => ({ mode: "set", value });
const clear: DateChoice = { mode: "clear", value: "" };

describe("readChange", () => {
  it("reads each kind of change", () => {
    expect(readChange({ kind: "status", statusId: "s1" })).toEqual({
      kind: "status",
      statusId: "s1",
    });
    expect(readChange({ kind: "assignee", ownerId: "m1" })).toEqual({
      kind: "assignee",
      ownerId: "m1",
    });
    expect(readChange({ kind: "dates", dueDate: "2026-12-18" })).toEqual({
      kind: "dates",
      dueDate: "2026-12-18",
    });
    expect(readChange({ kind: "dates", startDate: "", dueDate: "" })).toEqual({
      kind: "dates",
      startDate: "",
      dueDate: "",
    });
  });

  it.each([
    null,
    "status",
    {},
    { kind: "priority", priority: "HIGH" },
    { kind: "status" },
    { kind: "status", statusId: "" },
    { kind: "status", statusId: 4 },
    { kind: "assignee", ownerId: null },
    { kind: "dates" },
    { kind: "dates", dueDate: 20261218 },
    { kind: "dates", dueDate: "18 Dec" },
    { kind: "dates", dueDate: "2026-12-18T00:00:00Z" },
  ])("refuses %j", (value) => {
    expect(readChange(value)).toBeNull();
  });

  it("drops anything it does not know about", () => {
    expect(
      readChange({ kind: "status", statusId: "s1", title: "x", ownerId: "m" }),
    ).toEqual({ kind: "status", statusId: "s1" });
  });
});

describe("keysBetween", () => {
  const keys = ["T-1", "T-2", "T-3", "T-4", "T-5"];
  it("takes both ends and what is between, either way round", () => {
    expect(keysBetween(keys, "T-2", "T-4")).toEqual(["T-2", "T-3", "T-4"]);
    expect(keysBetween(keys, "T-4", "T-2")).toEqual(["T-2", "T-3", "T-4"]);
    expect(keysBetween(keys, "T-3", "T-3")).toEqual(["T-3"]);
  });
  it("takes only the row clicked if the other end is not on the page", () => {
    expect(keysBetween(keys, "T-9", "T-2")).toEqual(["T-2"]);
  });
});

describe("datesChange", () => {
  it("sends only the fields that change", () => {
    expect(datesChange(none, set("2026-12-18"))).toEqual({
      kind: "dates",
      dueDate: "2026-12-18",
    });
    expect(datesChange(clear, none)).toEqual({ kind: "dates", startDate: "" });
  });
  it("is nothing when both stay, or a date to set is missing", () => {
    expect(datesChange(none, none)).toBeNull();
    expect(datesChange(none, set(""))).toBeNull();
  });
});

describe("applyBlocker", () => {
  const base = { statusId: "", ownerId: "", start: none, due: none };
  it("names what is missing", () => {
    expect(applyBlocker("status", base)).toBe("Choose a new status to continue.");
    expect(applyBlocker("assignee", base)).toBe("Choose a person to continue.");
    expect(applyBlocker("dates", base)).toBe(
      "Choose a date to set or clear to continue.",
    );
    expect(applyBlocker("dates", { ...base, due: set("") })).toBe(
      "Choose a date for Due date, or change it to No change.",
    );
  });
  it("is null once there is a value", () => {
    expect(applyBlocker("status", { ...base, statusId: "s" })).toBeNull();
    expect(applyBlocker("assignee", { ...base, ownerId: "m" })).toBeNull();
    expect(applyBlocker("dates", { ...base, start: clear })).toBeNull();
  });
});

describe("words", () => {
  it("counts tasks", () => {
    expect(taskCount(1)).toBe("1 task");
    expect(taskCount(7)).toBe("7 tasks");
  });
  it("has a title and a next step for every reason", () => {
    const reasons: BulkReason[] = [
      "not-found",
      "not-allowed",
      "changed",
      "review-pending",
      "needs-deliverable",
      "owner-not-allowed",
      "date-order",
      "unchanged",
      "failed",
    ];
    for (const reason of reasons) {
      expect(REASONS[reason].title).not.toBe("");
      expect(REASONS[reason].hint.endsWith(".")).toBe(true);
    }
  });
  it("caps a request at 100 tasks", () => {
    expect(BULK_CAP).toBe(100);
  });
});
