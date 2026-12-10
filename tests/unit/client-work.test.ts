import { describe, expect, it } from "vitest";
import {
  checkClientName,
  checkProjectName,
  listNames,
} from "../../src/lib/client-work";
import { day, fullDay } from "../../src/lib/dates";
import { mayAddProject } from "../../src/server/work/projects";

describe("client and project names", () => {
  it("are trimmed and composed", () => {
    expect(checkClientName("  Café Nine ")).toEqual({
      status: "ok",
      name: "Café Nine",
    });
  });

  it.each(["", "   ", "​"])("refuse the empty name %j", (value) => {
    expect(checkClientName(value)).toEqual({
      status: "invalid",
      error: "Enter the client's name.",
    });
    expect(checkProjectName(value)).toEqual({
      status: "invalid",
      error: "Enter the project's name.",
    });
  });

  it("allow 100 characters and no more", () => {
    expect(checkClientName("x".repeat(100)).status).toBe("ok");
    expect(checkClientName("x".repeat(101))).toEqual({
      status: "invalid",
      error: "Use 100 characters or fewer.",
    });
  });

  it.each([undefined, 7, ["Acme"], "a\u0000b", "a\nb", "\ud800"])(
    "treat %j as malformed",
    (value) => {
      expect(checkClientName(value)).toEqual({ status: "malformed" });
    },
  );
});

describe("wording", () => {
  it("joins names", () => {
    expect(listNames([])).toBe("");
    expect(listNames(["A"])).toBe("A");
    expect(listNames(["A", "B"])).toBe("A and B");
    expect(listNames(["A", "B", "C"])).toBe("A, B and C");
  });

  it("words dates in UTC", () => {
    const date = new Date("2026-12-02T23:30:00Z");
    expect(day(date)).toBe("2 Dec");
    expect(fullDay(date)).toBe("2 Dec 2026");
  });
});

describe("project access by assignment", () => {
  const client = { managers: [{ id: "arjun" }] };
  const actor = (role: "ADMIN" | "MANAGER" | "MEMBER", membershipId: string) =>
    ({ role, membershipId, workspaceId: "w" }) as const;

  it("lets an Admin and the assigned Manager add projects", () => {
    expect(mayAddProject(actor("ADMIN", "priya"), client)).toBe(true);
    expect(mayAddProject(actor("MANAGER", "arjun"), client)).toBe(true);
  });

  it("refuses everyone else", () => {
    expect(mayAddProject(actor("MANAGER", "rahul"), client)).toBe(false);
    // An assignment kept from an earlier role counts for nothing.
    expect(mayAddProject(actor("MEMBER", "arjun"), client)).toBe(false);
  });
});

describe("names that look the same", () => {
  it.each([
    "Acme  Retail",
    "Acme Retail",
    "Acme\tRetail",
    "Acme Re​tail",
    "‮Acme Retail",
    "Acme⠀Retail",
  ])("reads %j as Acme Retail", (typed) => {
    expect(checkClientName(typed)).toEqual({
      status: "ok",
      name: "Acme Retail",
    });
  });

  it("treats a blank braille name as missing", () => {
    expect(checkProjectName("⠀")).toMatchObject({ status: "invalid" });
  });
});
