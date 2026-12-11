// S55: the pure rules of the Kanban board, and who may move a card.
import { describe, expect, it } from "vitest";
import {
  appendCards,
  boardQuery,
  boardSummary,
  comesBefore,
  MAX_COLUMN_SKIP,
  placeCard,
  readSkip,
  refusalText,
  viewQuery,
} from "../../src/lib/kanban";
import {
  ignoredFilters,
  parseTaskQuery,
  serialiseTaskQuery,
} from "../../src/lib/task-query";
import { mayMoveCard } from "../../src/server/work/kanban";

const card = (key: string, dueIso: string | null) => ({ key, dueIso });
const q = (search: string) => parseTaskQuery(new URLSearchParams(search));

describe("who may move a card", () => {
  const me = "m-1";
  const own = { ownerId: me, watching: false };
  const watched = { ownerId: "m-2", watching: true };
  const other = { ownerId: "m-2", watching: false };

  it("lets an Admin move any card", () => {
    for (const line of [own, watched, other]) {
      expect(mayMoveCard({ role: "ADMIN", membershipId: me }, line)).toBe(true);
    }
  });

  it("lets a Manager move any card of their board (their assigned clients)", () => {
    for (const line of [own, watched, other]) {
      expect(mayMoveCard({ role: "MANAGER", membershipId: me }, line)).toBe(true);
    }
  });

  it("lets a Member or Guest move only the tasks they own, not ones they watch", () => {
    for (const role of ["MEMBER", "GUEST"] as const) {
      expect(mayMoveCard({ role, membershipId: me }, own)).toBe(true);
      expect(mayMoveCard({ role, membershipId: me }, watched)).toBe(false);
      expect(mayMoveCard({ role, membershipId: me }, other)).toBe(false);
    }
  });

  it("never lets a client user move a card", () => {
    expect(mayMoveCard({ role: "CLIENT", membershipId: me }, own)).toBe(false);
  });
});

describe("a column's order", () => {
  it("is due date first, no date last, then ID by number", () => {
    expect(comesBefore(card("T-9", "2026-12-01"), card("T-2", "2026-12-02"))).toBe(true);
    expect(comesBefore(card("T-2", null), card("T-9", "2026-12-02"))).toBe(false);
    expect(comesBefore(card("T-9", "2026-12-02"), card("T-10", "2026-12-02"))).toBe(true);
    expect(comesBefore(card("T-10", null), card("T-9", null))).toBe(false);
  });

  it("puts a moved card in its place and never twice", () => {
    const cards = [card("T-1", "2026-12-01"), card("T-3", "2026-12-05"), card("T-4", null)];
    expect(placeCard(cards, card("T-2", "2026-12-03")).map((c) => c.key)).toEqual([
      "T-1",
      "T-2",
      "T-3",
      "T-4",
    ]);
    expect(placeCard(cards, card("T-9", null)).map((c) => c.key)).toEqual([
      "T-1",
      "T-3",
      "T-4",
      "T-9",
    ]);
    expect(placeCard(cards, card("T-3", "2026-11-01")).map((c) => c.key)).toEqual([
      "T-3",
      "T-1",
      "T-4",
    ]);
    expect(placeCard([], card("T-1", null))).toEqual([card("T-1", null)]);
  });

  it("appends more cards, leaving out any already shown", () => {
    const shown = [card("T-1", null), card("T-2", null)];
    expect(appendCards(shown, [card("T-2", null), card("T-3", null)]).map((c) => c.key)).toEqual([
      "T-1",
      "T-2",
      "T-3",
    ]);
  });
});

describe("a column's offset", () => {
  it("is a whole number from 0 to the limit, nothing else", () => {
    expect(readSkip(0)).toBe(0);
    expect(readSkip(50)).toBe(50);
    expect(readSkip(MAX_COLUMN_SKIP)).toBe(MAX_COLUMN_SKIP);
    for (const bad of [-1, 1.5, "50", null, undefined, NaN, MAX_COLUMN_SKIP + 1, {}]) {
      expect(readSkip(bad)).toBeNull();
    }
  });
});

describe("the view switcher's addresses", () => {
  it("keeps every filter, and the board drops group, page and order", () => {
    const query = q("client=c1&due=overdue&group=client&page=3&order=latest&savedView=v1");
    expect(serialiseTaskQuery(viewQuery(query, "kanban"))).toBe(
      "client=c1&due=overdue&view=kanban&savedView=v1",
    );
    expect(serialiseTaskQuery(boardQuery(query))).toBe(
      "client=c1&due=overdue&view=kanban&savedView=v1",
    );
    // Back to the list: filters, grouping and order stay; page 1; no view= param.
    expect(serialiseTaskQuery(viewQuery(q("client=c1&view=kanban&order=latest"), "list"))).toBe(
      "client=c1&order=latest",
    );
  });

  it("names a view that is not one in the dropped-filters notice, and the list is shown", () => {
    expect(q("view=gantt").view).toBe("list");
    expect(ignoredFilters(new URLSearchParams("view=gantt"))).toEqual(["view"]);
    expect(ignoredFilters(new URLSearchParams("view=kanban&view=list"))).toEqual(["view"]);
    expect(ignoredFilters(new URLSearchParams("view=kanban"))).toEqual([]);
    expect(ignoredFilters(new URLSearchParams("view=list"))).toEqual([]);
    expect(ignoredFilters(new URLSearchParams("view=calendar"))).toEqual([]);
  });
});

describe("the words of a move", () => {
  it("says why a move was refused, naming the status or the task", () => {
    expect(refusalText("needs-deliverable", "T-4", "Under review")).toBe(
      "Not moved. No deliverable is attached, which Under review needs.",
    );
    expect(refusalText("review-pending", "T-4", "Completed")).toContain(
      "T-4 is under review",
    );
    expect(refusalText("changed", "T-4", "Parked")).toContain("Someone else changed T-4");
    expect(refusalText("denied", "T-4", "Parked")).toBe(
      "Not moved. You may not change the status of T-4.",
    );
    expect(refusalText("failed", "T-4", "Parked")).toBe(
      "Not moved. Something went wrong on our side. Try again.",
    );
  });

  it("counts the board", () => {
    expect(boardSummary(62, 7)).toBe("62 tasks in 7 columns");
    expect(boardSummary(1, 1)).toBe("1 task in 1 column");
    expect(boardSummary(5000, 7)).toBe("5,000 tasks in 7 columns");
  });
});
