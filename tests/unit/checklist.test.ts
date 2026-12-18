// E08 S63: the progress calculation, the wording of the count and the checks on
// an item's text.
import { describe, expect, it } from "vitest";
import {
  checkItemText,
  checklistProgress,
  chipFor,
  CHECKLIST_MAX_ITEMS,
  EMPTY_TO_ADD,
  EMPTY_TO_EDIT,
  progressWords,
  spaceLeftHint,
  tooLong,
} from "../../src/lib/checklist";

const items = (done: number, total: number) =>
  Array.from({ length: total }, (_, index) => ({ done: index < done }));

describe("checklistProgress", () => {
  it("counts ticked and all, and rounds the bar to a whole percent", () => {
    expect(checklistProgress(items(2, 5))).toEqual({
      done: 2,
      total: 5,
      percent: 40,
      all: false,
    });
    expect(checklistProgress(items(1, 3)).percent).toBe(33);
    expect(checklistProgress(items(2, 3)).percent).toBe(67);
  });

  it("has no progress, and is not 'all done', with no items", () => {
    expect(checklistProgress([])).toEqual({
      done: 0,
      total: 0,
      percent: 0,
      all: false,
    });
  });

  it("is all done only when every item is ticked", () => {
    expect(checklistProgress(items(5, 5)).all).toBe(true);
    expect(checklistProgress(items(4, 5)).all).toBe(false);
    expect(checklistProgress(items(5, 5)).percent).toBe(100);
  });
});

describe("the words for the count", () => {
  it("reads 'N of M done', 'All N done', and nothing without items", () => {
    expect(progressWords(checklistProgress(items(2, 5)))).toBe("2 of 5 done");
    expect(progressWords(checklistProgress(items(0, 4)))).toBe("0 of 4 done");
    expect(progressWords(checklistProgress(items(5, 5)))).toBe("All 5 done");
    expect(progressWords(checklistProgress([]))).toBeNull();
  });

  it("makes the list-row chip, green only when all are ticked, absent with none", () => {
    expect(chipFor({ done: 2, total: 5 })).toEqual({
      label: "2/5",
      name: "Checklist: 2 of 5 done",
      all: false,
    });
    expect(chipFor({ done: 4, total: 4 })).toEqual({
      label: "4/4",
      name: "Checklist: all 4 done",
      all: true,
    });
    expect(chipFor({ done: 0, total: 3 })?.all).toBe(false);
    expect(chipFor({ done: 0, total: 0 })).toBeNull();
  });

  it("says how many more fit from 45 items, and not at the limit", () => {
    expect(spaceLeftHint(44)).toBeNull();
    expect(spaceLeftHint(45)).toBe("5 more items fit (45 of 50 used).");
    expect(spaceLeftHint(47)).toBe("3 more items fit (47 of 50 used).");
    expect(spaceLeftHint(49)).toBe("1 more item fits (49 of 50 used).");
    expect(spaceLeftHint(CHECKLIST_MAX_ITEMS)).toBeNull();
  });
});

describe("checkItemText", () => {
  it("trims, joins doubled spaces and keeps the text", () => {
    expect(checkItemText("  Send   the draft \n")).toEqual({
      status: "ok",
      value: "Send the draft",
    });
  });

  it("asks for text when there is none, with the message of the form", () => {
    expect(checkItemText("   ")).toEqual({ status: "invalid", error: EMPTY_TO_ADD });
    expect(checkItemText("​", EMPTY_TO_EDIT)).toEqual({
      status: "invalid",
      error: EMPTY_TO_EDIT,
    });
  });

  it("allows 200 characters and says how many to remove past that", () => {
    expect(checkItemText("a".repeat(200)).status).toBe("ok");
    expect(checkItemText("a".repeat(231))).toEqual({
      status: "invalid",
      error: "Too long. Remove 31 characters.",
    });
    expect(tooLong(201)).toBe("Too long. Remove 1 character.");
    // Characters, not UTF-16 units.
    expect(checkItemText("😀".repeat(200)).status).toBe("ok");
  });

  it("refuses what a page cannot send", () => {
    expect(checkItemText(5)).toEqual({ status: "malformed" });
    expect(checkItemText(null)).toEqual({ status: "malformed" });
    expect(checkItemText("bad\u0000text")).toEqual({ status: "malformed" });
    expect(checkItemText("lone \ud800 surrogate")).toEqual({ status: "malformed" });
  });
});
