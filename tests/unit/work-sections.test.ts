import { describe, expect, it } from "vitest";
import { mayRemove, removalBlock } from "../../src/lib/status";
import { sectionsFor } from "../../src/lib/work-sections";
import { DEFAULT_STATUSES } from "../../src/server/work/statuses";

describe("sectionsFor", () => {
  it("gives Admin and Manager all four, in order (To confirm is theirs alone, E10 S86)", () => {
    for (const role of ["ADMIN", "MANAGER"]) {
      expect(sectionsFor(role)).toEqual(["waiting", "review", "confirm", "assigned"]);
    }
  });

  it("gives Member and Guest only Waiting on others", () => {
    for (const role of ["MEMBER", "GUEST"]) {
      expect(sectionsFor(role)).toEqual(["waiting"]);
    }
  });

  it("gives a Client user, or anything unknown, none", () => {
    expect(sectionsFor("CLIENT")).toEqual([]);
    expect(sectionsFor("UNREADABLE")).toEqual([]);
  });
});

describe("the review role", () => {
  it("is on Under review, CLIENT_REVIEW on Waiting for client and CHANGES on Changes requested, among the defaults", () => {
    expect(
      DEFAULT_STATUSES.filter((s) => s.role).map((s) => [s.name, s.role]),
    ).toEqual([
      ["Under review", "REVIEW"],
      ["Waiting for client", "CLIENT_REVIEW"],
      ["Changes requested", "CHANGES"],
    ]);
  });
});

describe("removing a status", () => {
  const list = [
    { id: "a", category: "ACTIVE" as const, role: null },
    { id: "b", category: "ACTIVE" as const, role: "REVIEW" as const },
    { id: "c", category: "DONE" as const, role: null },
  ];

  it("is blocked for the last status of a category", () => {
    expect(removalBlock(list, "c")).toBe("last-in-category");
    expect(mayRemove(list, "c")).toBe(false);
  });

  it("is blocked for the last status with a role, even if its category has others", () => {
    expect(removalBlock(list, "b")).toBe("last-with-role");
    expect(mayRemove(list, "b")).toBe(false);
  });

  it("is allowed when nothing is lost", () => {
    expect(removalBlock(list, "a")).toBeNull();
    const two = [...list, { id: "d", category: "ACTIVE" as const, role: "REVIEW" as const }];
    expect(removalBlock(two, "b")).toBeNull();
  });

  it("is not allowed for an unknown status", () => {
    expect(mayRemove(list, "zzz")).toBe(false);
  });
});
