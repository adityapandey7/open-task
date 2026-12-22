import { describe, expect, it } from "vitest";
import {
  changesText,
  checkClientName,
  checkProjectName,
  listNames,
  mergeManagers,
} from "../../src/lib/client-work";
import { toProjectRows } from "../../src/app/(app)/projects/rows";
import { mayAddProject } from "../../src/server/work/projects";

describe("two people editing one client (S105)", () => {
  it.each([
    // opened, mine, stored, merged
    ["theirs added, mine added", ["a"], ["a", "k"], ["a", "r"], ["a", "r", "k"]],
    ["theirs removed, mine added", ["a"], ["a", "k"], [], ["k"]],
    ["mine removed, theirs added", ["a"], [], ["a", "r"], ["r"]],
    ["both added the same", [], ["k"], ["k"], ["k"]],
    ["both removed the same", ["a"], [], [], []],
    ["nothing of mine", ["a"], ["a"], ["r"], ["r"]],
  ])("%s", (_label, opened, mine, stored, merged) => {
    expect(mergeManagers(opened, mine, stored)).toEqual(merged);
  });

  const who = (...names: string[]) => names.map((name) => ({ id: name, name }));
  it.each([
    [
      { name: null, added: who("Rahul Verma"), removed: who("Arjun Mehta") },
      true,
      "Rahul Verma was added as a Manager. Arjun Mehta was removed. Your own changes are kept. Check the list, then save again.",
    ],
    [
      { name: "GreenLeaf Foods Pvt Ltd", added: [], removed: [] },
      true,
      "The name is now GreenLeaf Foods Pvt Ltd. Your own changes are kept. Check them, then save again.",
    ],
    [
      { name: null, added: [], removed: who("Arjun Mehta") },
      false,
      "Arjun Mehta was removed as a Manager. Check the list, then save again.",
    ],
    [
      { name: "New", added: who("A", "B"), removed: who("C", "D") },
      true,
      "The name is now New. A and B were added as Managers. C and D were removed. Your own changes are kept. Check the list, then save again.",
    ],
    [{ name: "New", added: [], removed: [] }, false, "The name is now New. Check the name, then save again."],
  ])("says what changed: %j, own changes %s", (changes, own, text) => {
    expect(changesText(changes, own)).toBe(text);
  });
});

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

  it("words the day a project was added as the local day", () => {
    const project = { id: "p", name: "Diwali", client: { id: "c", name: "Acme" } };
    const added = (iso: string) =>
      toProjectRows([{ ...project, createdAt: new Date(iso) }])[0].added;
    expect(added("2026-12-02T18:29:59Z")).toBe("Added 2 Dec");
    expect(added("2026-12-02T18:30:00Z")).toBe("Added 3 Dec");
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
