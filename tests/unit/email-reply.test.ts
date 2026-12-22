// E10 S85: what a parsed reply does to a task, who may do it, and that no
// reply can close, delete or reassign. Pure.
import { describe, expect, it } from "vitest";
import {
  addDays,
  commentText,
  decideReply,
  dueReason,
  isRefusedReason,
  readAs,
  reasonOf,
  type ReplyAction,
  type ReplyFacts,
} from "../../src/lib/email-reply";
import { parseReply } from "../../src/lib/reply-parser";

const DUE = new Date("2026-12-23T00:00:00Z");
const facts = (over: Partial<ReplyFacts> = {}): ReplyFacts => ({
  mayEdit: true,
  closed: false,
  dueDate: DUE,
  alreadyReported: false,
  ...over,
});
const act = (text: string, over: Partial<ReplyFacts> = {}) =>
  decideReply(parseReply(text), facts(over));

describe("N more days", () => {
  it("moves the due date by calendar days from the current due date", () => {
    expect(act("Need 2 more days")).toEqual({
      kind: "extend",
      days: 2,
      to: new Date("2026-12-25T00:00:00Z"),
    });
    // A week is 7 calendar days; across a month end and a year end.
    expect(act("Need another week", { dueDate: new Date("2026-12-28T00:00:00Z") })).toMatchObject({
      kind: "extend",
      to: new Date("2027-01-04T00:00:00Z"),
    });
  });

  it("counts from the due date, not from today", () => {
    expect(addDays(new Date("2026-02-27T00:00:00Z"), 2).toISOString().slice(0, 10)).toBe("2026-03-01");
  });

  it("is unclear (an Internal comment) on a task with no due date", () => {
    expect(act("Need 2 more days", { dueDate: null })).toEqual({ kind: "comment" });
  });
});

describe("Done", () => {
  it("raises Reported done, and does nothing new when it is raised already", () => {
    expect(act("Done")).toEqual({ kind: "report" });
    expect(act("Done", { alreadyReported: true })).toEqual({ kind: "reportAgain" });
  });
});

describe("anything else", () => {
  it.each([
    "Can we talk about this tomorrow?",
    "Please reassign this to Sam",
    "Delete this task",
    "Close the task",
    "mark as completed and reassign to Sam",
    "",
  ])("%j is an Internal comment and nothing else", (text) => {
    expect(act(text)).toEqual({ kind: "comment" });
  });
});

describe("rights", () => {
  it.each(["Need 2 more days", "Done", "Anything at all", "Please reassign this to Sam"])(
    "a sender who may not edit changes nothing, whatever %j says",
    (text) => {
      expect(act(text, { mayEdit: false })).toEqual({ kind: "refused", reason: "no_rights" });
    },
  );

  it.each(["Need 2 more days", "Done", "Anything at all"])(
    "a finished task is not changed by %j",
    (text) => {
      expect(act(text, { closed: true })).toEqual({ kind: "refused", reason: "closed" });
    },
  );

  it("says no rights before closed, so a stranger learns nothing about the task", () => {
    expect(act("Done", { mayEdit: false, closed: true })).toEqual({
      kind: "refused",
      reason: "no_rights",
    });
  });
});

describe("an email can never close, delete or reassign", () => {
  it("only these actions exist, whatever the text", () => {
    const kinds = new Set<ReplyAction["kind"]>();
    const texts = [
      "Need 2 more days",
      "Done",
      "Completed",
      "Close this",
      "Delete this",
      "Reassign to Sam",
      "Status: Done",
      "Cancel the task",
      "I need 100 more days",
      "done and need 2 more days",
    ];
    for (const text of texts) {
      for (const over of [{}, { dueDate: null }, { mayEdit: false }, { closed: true }, { alreadyReported: true }]) {
        kinds.add(act(text, over).kind);
      }
    }
    expect([...kinds].sort()).toEqual(["comment", "extend", "refused", "report", "reportAgain"]);
  });
});

describe("what is stored about a reply", () => {
  it("has a reason for each action and tells a refusal from a change", () => {
    expect(reasonOf({ kind: "extend", days: 2, to: DUE })).toBe(dueReason(2));
    expect(reasonOf({ kind: "report" })).toBe("reply_done");
    expect(reasonOf({ kind: "reportAgain" })).toBe("reply_done_again");
    expect(reasonOf({ kind: "comment" })).toBe("reply_comment");
    expect(reasonOf({ kind: "refused", reason: "no_rights" })).toBe("reply_no_rights");
    expect(reasonOf({ kind: "refused", reason: "closed" })).toBe("reply_closed");
    expect(isRefusedReason("reply_no_rights")).toBe(true);
    expect(isRefusedReason("reply_closed")).toBe(true);
    expect(isRefusedReason("reply_comment")).toBe(false);
    expect(isRefusedReason(null)).toBe(false);
  });

  it("words how a reply was read", () => {
    expect(readAs("reply_due:2")).toBe("Due date +2 days");
    expect(readAs("reply_due:1")).toBe("Due date +1 day");
    expect(readAs("reply_done")).toBe("Reported done");
    expect(readAs("reply_done_again")).toBe("Reported done");
    expect(readAs("reply_comment")).toBe("Internal comment");
    expect(readAs("reply_closed")).toBeNull();
    expect(readAs(null)).toBeNull();
  });
});

describe("the text of an Internal comment", () => {
  it("is the new lines of the reply, not the quoted mail or the signature", () => {
    const text = [
      "Can you also move the banner copy?",
      "",
      "I will ask the studio.",
      "",
      "Best regards",
      "Priya",
      "",
      "On Mon, 21 Dec 2026 at 08:00, Open Task wrote:",
      "> Hi Priya, T-305 is due on 23 Dec 2026.",
    ].join("\n");
    expect(commentText(text)).toBe("Can you also move the banner copy?\n\nI will ask the studio.");
  });

  it("is never empty and never over the comment limit", () => {
    expect(commentText("")).toBe("(no text)");
    expect([...commentText("x".repeat(9_000))]).toHaveLength(5_000);
  });
});
