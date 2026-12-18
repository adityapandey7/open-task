import { describe, expect, it } from "vitest";
import { reasonHint, reasonTitle } from "../../src/lib/bulk-edit";
import {
  cardWords,
  completedAnyway,
  hasOpenWords,
  markerWords,
  openWords,
  parentInternalLine,
  rowWords,
  sharedSubtasksBlock,
  stillOpenLine,
  subtaskProgress,
  subtaskWords,
  whyNotSubtask,
  type ChildFacts,
  type ParentFacts,
} from "../../src/lib/subtasks";

const child: ChildFacts = {
  id: "c",
  clientId: "acme",
  visibility: "INTERNAL",
  hasSubtasks: false,
};
const parent: ParentFacts = {
  id: "p",
  parentId: null,
  clientId: "acme",
  visibility: "INTERNAL",
};

describe("the rules between a parent and a subtask", () => {
  it("allows an Internal task of the same client under a top-level task", () => {
    expect(whyNotSubtask(child, parent)).toBeNull();
  });

  it.each([
    ["itself", { ...child, id: "p" }, parent],
    ["parent-is-subtask", child, { ...parent, parentId: "x" }],
    ["has-subtasks", { ...child, hasSubtasks: true }, parent],
    ["other-client", { ...child, clientId: "other" }, parent],
    ["other-client", { ...child, clientId: null }, parent],
    ["shared-under-internal", { ...child, visibility: "SHARED" }, parent],
  ] as const)("refuses: %s", (why, kid, top) => {
    expect(whyNotSubtask(kid, top)).toBe(why);
  });

  it("allows Shared under Shared and no client under no client", () => {
    expect(
      whyNotSubtask(
        { ...child, visibility: "SHARED" },
        { ...parent, visibility: "SHARED" },
      ),
    ).toBeNull();
    expect(
      whyNotSubtask({ ...child, clientId: null }, { ...parent, clientId: null }),
    ).toBeNull();
  });
});

describe("the words", () => {
  it("counts progress from the subtasks given", () => {
    const progress = subtaskProgress([
      { done: true },
      { done: false },
      { done: false },
    ]);
    expect(progress).toMatchObject({ done: 1, total: 3 });
    expect(subtaskWords(progress)).toBe("1 of 3 done");
    expect(subtaskWords(subtaskProgress([]))).toBeNull();
  });

  it("says it for a row and a card, in the singular too", () => {
    expect(rowWords({ done: 1, total: 3 })).toBe("1 of 3 subtasks done");
    expect(rowWords({ done: 3, total: 3 })).toBe("All 3 subtasks done");
    expect(rowWords({ done: 0, total: 1 })).toBe("0 of 1 subtask done");
    expect(rowWords({ done: 0, total: 0 })).toBeNull();
    expect(cardWords({ done: 1, total: 3 })).toBe("1 of 3 subtasks");
    expect(cardWords({ done: 0, total: 0 })).toBeNull();
    expect(openWords(1)).toBe("1 open subtask");
    expect(openWords(2)).toBe("2 open subtasks");
    expect(hasOpenWords(1)).toBe("Has 1 open subtask");
    expect(markerWords("T-142")).toBe("Subtask of T-142");
  });

  it("warns that a Done parent still has open subtasks", () => {
    expect(stillOpenLine(1)).toBe(
      "This task is Done but 1 subtask is still open.",
    );
    expect(stillOpenLine(2)).toBe(
      "This task is Done but 2 subtasks are still open.",
    );
    expect(completedAnyway("T-142", "Completed", 2)).toBe(
      "T-142 is now Completed. 2 subtasks are still open.",
    );
  });

  it("names the Shared subtasks that stop a parent going Internal", () => {
    expect(sharedSubtasksBlock(["T-151"])).toMatch(/^Subtask T-151 is shared/);
    expect(sharedSubtasksBlock(["T-151", "T-153"])).toMatch(
      /^2 subtasks are shared with the client \(T-151, T-153\)/,
    );
    expect(parentInternalLine("T-142")).toMatch(/T-142 is Internal/);
  });
});

describe("a bulk skip for open subtasks", () => {
  const skip = (open: string[]) => ({
    key: "T-142",
    reason: "open-subtasks" as const,
    open,
  });

  it("counts them in the title and lists them in the hint", () => {
    expect(reasonTitle(skip(["T-151"]))).toBe("Has 1 open subtask");
    expect(reasonTitle(skip(["T-151", "T-153"]))).toBe("Has 2 open subtasks");
    expect(reasonHint(skip(["T-151", "T-153"]))).toBe(
      "Complete T-151 and T-153 first, or open T-142 and confirm completing it there.",
    );
    expect(reasonHint(skip(["T-1", "T-2", "T-3", "T-4", "T-5"]))).toBe(
      "Complete T-1, T-2, T-3 and 2 more first, or open T-142 and confirm completing it there.",
    );
  });

  it("leaves the other reasons as they were", () => {
    expect(reasonTitle({ key: "T-1", reason: "changed" })).not.toMatch(
      /subtask/i,
    );
    expect(reasonHint({ key: "T-1", reason: "changed" })).not.toMatch(
      /subtask/i,
    );
  });
});
