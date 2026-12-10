// S112: who could decide a review. No database: the predicate is pure.
import { describe, expect, it } from "vitest";
import { couldDecideReview } from "../../src/server/work/task-status";

describe("couldDecideReview", () => {
  it("is always true for an Admin, even on their own task", () => {
    expect(couldDecideReview({ role: "ADMIN" }, {})).toBe(true);
    expect(couldDecideReview({ role: "ADMIN" }, { isTaskOwner: true })).toBe(true);
  });

  it("is true for a Manager in an assigned client who does not own it", () => {
    expect(couldDecideReview({ role: "MANAGER" }, { inAssignedClient: true })).toBe(
      true,
    );
  });

  it("is false for a Manager who owns it or is outside the client", () => {
    expect(
      couldDecideReview(
        { role: "MANAGER" },
        { inAssignedClient: true, isTaskOwner: true },
      ),
    ).toBe(false);
    expect(couldDecideReview({ role: "MANAGER" }, {})).toBe(false);
  });

  it("is false for Members and Guests", () => {
    expect(couldDecideReview({ role: "MEMBER" }, { isTaskOwner: true })).toBe(false);
    expect(couldDecideReview({ role: "GUEST" }, { isTaskOwner: true })).toBe(false);
  });
});
