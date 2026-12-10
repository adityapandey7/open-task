import { describe, expect, it } from "vitest";
import {
  blockingProblems,
  flagsOf,
  readCount,
} from "@/lib/quick-add-form";
import type { QuickAddResult } from "@/lib/quick-add";

const result = (changes: Partial<QuickAddResult> = {}): QuickAddResult => ({
  title: "Homepage review",
  clientId: "",
  dueDate: "",
  priority: "",
  ambiguous: [],
  ...changes,
});

describe("flagsOf", () => {
  it("flags nothing when everything was read", () => {
    expect(flagsOf(result({ clientId: "c1" }))).toEqual([]);
  });

  it("flags an empty or blank title", () => {
    expect(flagsOf(result({ title: "" }))).toEqual(["title"]);
    expect(flagsOf(result({ title: "   " }))).toEqual(["title"]);
  });

  it("lists ambiguous fields in preview order", () => {
    expect(
      flagsOf(result({ ambiguous: ["priority", "client", "due"] })),
    ).toEqual(["client", "due", "priority"]);
  });
});

describe("readCount", () => {
  it("counts the fields filled in from the text", () => {
    expect(readCount(result())).toBe(1);
    expect(
      readCount(
        result({ clientId: "c", dueDate: "2026-12-11", priority: "HIGH" }),
      ),
    ).toBe(4);
    expect(readCount(result({ title: "" }))).toBe(0);
  });
});

describe("blockingProblems", () => {
  const ok = { title: "Review", clientId: "c1" };

  it("lets a complete task through for either role", () => {
    expect(blockingProblems(ok, true)).toEqual({});
    expect(blockingProblems(ok, false)).toEqual({});
  });

  it.each([true, false])(
    "always blocks an empty title (client required: %s)",
    (required) => {
      for (const title of ["", "   ", "\u200b"]) {
        expect(
          blockingProblems({ title, clientId: "c1" }, required).title,
        ).toBe("Add a title before creating the task.");
      }
    },
  );

  it("blocks a missing client only when one is required", () => {
    const values = { title: "Review", clientId: "" };
    expect(blockingProblems(values, true)).toEqual({
      clientId: "Choose a client before creating the task.",
    });
    expect(blockingProblems(values, false)).toEqual({});
  });

  it("reports title and client together", () => {
    expect(Object.keys(blockingProblems({ title: "", clientId: "" }, true))).toEqual(
      ["title", "clientId"],
    );
  });

  it("does not block on a blank due date or the default priority", () => {
    expect(
      blockingProblems({ ...ok, dueDate: "", priority: "MEDIUM" }, true),
    ).toEqual({});
  });

  it("blocks a title that is too long, as New task does", () => {
    expect(
      blockingProblems({ title: "x".repeat(201), clientId: "c1" }, false).title,
    ).toBe("Use 200 characters or fewer.");
  });
});
