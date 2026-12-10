import { describe, expect, it } from "vitest";
import { parseQuickAdd } from "@/lib/quick-add";

// Wednesday 9 December 2026.
const today = new Date(Date.UTC(2026, 11, 9));
const clients = [
  { id: "acme", name: "Acme Retail" },
  { id: "green", name: "GreenLeaf Foods" },
  { id: "tidal", name: "Tidal Fitness" },
];
const parse = (text: string, list = clients) =>
  parseQuickAdd(text, { today, clients: list });

describe("parseQuickAdd", () => {
  it("reads client, title, due day and priority", () => {
    expect(parse("Acme homepage review Friday high")).toEqual({
      title: "homepage review",
      clientId: "acme",
      dueDate: "2026-12-11",
      priority: "HIGH",
      ambiguous: [],
    });
  });

  it.each([
    ["Friday on a Wednesday", "review fri", "2026-12-11"],
    ["next weekday", "review next monday", "2026-12-14"],
    ["the same weekday is next week", "review wednesday", "2026-12-16"],
    ["today", "review today", "2026-12-09"],
    ["tomorrow", "review tomorrow", "2026-12-10"],
    ["an ISO date", "review 2027-01-05", "2027-01-05"],
    ["day then month", "review 15 Dec", "2026-12-15"],
    ["month then day", "review dec 20th", "2026-12-20"],
    ["a date already past this year", "review 2 Dec", "2027-12-02"],
  ])("due date: %s", (_, text, due) => {
    expect(parse(text).dueDate).toBe(due);
  });

  it("ignores a day that does not exist", () => {
    const result = parse("review 31 feb");
    expect(result.dueDate).toBe("");
    expect(result.title).toBe("review 31 feb");
  });

  it("leaves a title with nothing recognised alone", () => {
    expect(parse("Write the brief")).toEqual({
      title: "Write the brief",
      clientId: "",
      dueDate: "",
      priority: "",
      ambiguous: [],
    });
  });

  it("accepts priority words and their short form", () => {
    expect(parse("fix logo urgent").priority).toBe("URGENT");
    expect(parse("fix logo med").priority).toBe("MEDIUM");
    expect(parse("fix logo LOW").priority).toBe("LOW");
  });

  it("flags two different dates and keeps their words", () => {
    const result = parse("Acme review friday monday");
    expect(result.dueDate).toBe("");
    expect(result.ambiguous).toEqual(["due"]);
    expect(result.title).toBe("review friday monday");
    expect(result.clientId).toBe("acme");
  });

  it("is not ambiguous when the same day is typed twice", () => {
    const result = parse("review friday fri");
    expect(result.dueDate).toBe("2026-12-11");
    expect(result.ambiguous).toEqual([]);
  });

  it("flags two different priorities", () => {
    const result = parse("review high low");
    expect(result.priority).toBe("");
    expect(result.ambiguous).toEqual(["priority"]);
  });

  it("flags a client that could be either of two", () => {
    const result = parse("Acme social posts", [
      { id: "a1", name: "Acme Retail" },
      { id: "a2", name: "Acme Labs" },
    ]);
    expect(result.clientId).toBe("");
    expect(result.ambiguous).toEqual(["client"]);
    expect(result.title).toBe("Acme social posts");
  });

  it("prefers the longer client name when one is typed in full", () => {
    const result = parse("Acme Labs social posts", [
      { id: "a1", name: "Acme Retail" },
      { id: "a2", name: "Acme Labs" },
    ]);
    expect(result.clientId).toBe("a2");
    expect(result.title).toBe("social posts");
  });

  it("matches a client at the end, and ignores case and punctuation", () => {
    const result = parse("monthly report for tidal, high");
    expect(result.clientId).toBe("tidal");
    expect(result.priority).toBe("HIGH");
    expect(result.title).toBe("monthly report for");
  });

  it("matches whole words only", () => {
    expect(parse("acmeish homepage").clientId).toBe("");
    expect(parse("green homepage").clientId).toBe("");
  });

  it("never matches a client it was not given", () => {
    const result = parse("Acme homepage review", [
      { id: "green", name: "GreenLeaf Foods" },
    ]);
    expect(result.clientId).toBe("");
    expect(result.title).toBe("Acme homepage review");
    // And no id outside the list ever comes back.
    for (const text of ["Acme", "Tidal x", "GreenLeaf Foods y"]) {
      const id = parse(text, [{ id: "green", name: "GreenLeaf Foods" }]).clientId;
      expect(["", "green"]).toContain(id);
    }
  });

  it("leaves an empty title when everything was recognised", () => {
    expect(parse("Acme friday high").title).toBe("");
  });

  it("copes with empty input and odd spacing", () => {
    expect(parse("").title).toBe("");
    expect(parse("  Acme \n  review\tfriday  ").title).toBe("review");
  });
});
