import { describe, expect, it } from "vitest";
import {
  changesTarget,
  checkBoxComment,
  checkDecisionNote,
  isDecision,
  NOTE_MAX_LENGTH,
  NOTE_REQUIRED,
  postApprovalTarget,
  transition,
} from "../../src/lib/approval-decision";

describe("checkDecisionNote", () => {
  it("makes the note optional for an approval", () => {
    for (const input of [undefined, null, "", "  \n\t", "​"]) {
      expect(checkDecisionNote("approve", input)).toEqual({ status: "ok", value: null });
    }
    expect(checkDecisionNote("approve", "Looks great.")).toEqual({
      status: "ok",
      value: "Looks great.",
    });
  });

  it("requires a note when changes are requested", () => {
    for (const input of [undefined, null, "", "   ", "\n\n", "​‌"]) {
      expect(checkDecisionNote("changes", input)).toEqual({
        status: "invalid",
        error: NOTE_REQUIRED,
      });
    }
    expect(checkDecisionNote("changes", "Fix the headline")).toEqual({
      status: "ok",
      value: "Fix the headline",
    });
  });

  it("counts characters, not UTF-16 units, against 5,000", () => {
    expect(NOTE_MAX_LENGTH).toBe(5000);
    expect(checkDecisionNote("changes", "x".repeat(5000)).status).toBe("ok");
    const long = checkDecisionNote("changes", "x".repeat(5001));
    expect(long).toMatchObject({ status: "invalid" });
    expect(long.status === "invalid" && long.error).toContain("you have 5,001");
    // Astral characters count once each.
    expect(checkDecisionNote("approve", "😀".repeat(5000)).status).toBe("ok");
    expect(checkDecisionNote("approve", "😀".repeat(5001)).status).toBe("invalid");
  });

  it("refuses what the page cannot send", () => {
    expect(checkDecisionNote("approve", 5)).toEqual({ status: "malformed" });
    expect(checkDecisionNote("changes", {})).toEqual({ status: "malformed" });
    expect(checkDecisionNote("approve", "\ud800")).toEqual({ status: "malformed" });
  });
});

describe("checkBoxComment", () => {
  it("says what is wrong in the portal's words", () => {
    expect(checkBoxComment("  ")).toEqual({ status: "invalid", error: "Write a comment first." });
    expect(checkBoxComment("x".repeat(5214))).toEqual({
      status: "invalid",
      error: "Comments are 5,000 characters or fewer (you have 5,214). Shorten it to post.",
    });
    expect(checkBoxComment("Hello")).toEqual({ status: "ok", value: "Hello" });
  });
});

describe("transition (the decision state machine)", () => {
  it("decides only a pending request that waits on the task", () => {
    expect(transition("PENDING", "approve", true)).toEqual({ to: "APPROVED" });
    expect(transition("PENDING", "changes", true)).toEqual({ to: "CHANGES_REQUESTED" });
  });

  it("refuses a request that was already decided, either way", () => {
    for (const state of ["APPROVED", "CHANGES_REQUESTED"] as const) {
      for (const decision of ["approve", "changes"] as const) {
        for (const waiting of [true, false]) {
          expect(transition(state, decision, waiting)).toEqual({ refused: "decided" });
        }
      }
    }
  });

  it("refuses a superseded or withdrawn request", () => {
    expect(transition("SUPERSEDED", "approve", false)).toEqual({ refused: "superseded" });
    expect(transition("SUPERSEDED", "changes", true)).toEqual({ refused: "superseded" });
  });

  it("refuses a pending request that is not the one waiting", () => {
    expect(transition("PENDING", "approve", false)).toEqual({ refused: "stale" });
  });

  it("knows two decisions", () => {
    expect(isDecision("approve")).toBe(true);
    expect(isDecision("changes")).toBe(true);
    for (const value of ["APPROVE", "", null, undefined, 1, {}]) {
      expect(isDecision(value)).toBe(false);
    }
  });
});

describe("where a decision moves the task", () => {
  const statuses = [
    { id: "a", category: "NOT_STARTED", role: null, position: 1 },
    { id: "b", category: "DONE", role: null, position: 7 },
    { id: "c", category: "WAITING", role: "CHANGES", position: 5 },
    { id: "d", category: "DONE", role: null, position: 8 },
    { id: "e", category: "DONE", role: null, position: 2 },
  ];

  it("uses the chosen status, whatever its category", () => {
    expect(postApprovalTarget(statuses, "d")?.id).toBe("d");
    expect(postApprovalTarget(statuses, "a")?.id).toBe("a");
  });

  it("falls back to the first Completed status in the workspace's order", () => {
    expect(postApprovalTarget(statuses, null)?.id).toBe("e");
    expect(postApprovalTarget(statuses, "gone")?.id).toBe("e");
  });

  it("is nothing when there is no Completed status and none was chosen", () => {
    expect(postApprovalTarget(statuses.slice(0, 1), null)).toBeNull();
  });

  it("sends requested changes to the status with the changes role", () => {
    expect(changesTarget(statuses)?.id).toBe("c");
    expect(changesTarget(statuses.slice(0, 2))).toBeNull();
  });
});
