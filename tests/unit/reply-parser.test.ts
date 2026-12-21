import { describe, expect, it } from "vitest";
import { MAX_EXTEND_DAYS, newText, parseReply } from "@/lib/reply-parser";

const done = { kind: "completion" };
const unclear = { kind: "unclear" };
const extend = (days: number) => ({ kind: "extend", days });

describe("completion reports", () => {
  it.each([
    "Done",
    "done.",
    "Completed",
    "COMPLETE!",
    "All done",
    "It's done",
    "Task is done",
    "I have completed",
    "I've finished",
    "Done, thanks",
    "Hi team, done",
    "Finished already",
  ])("%s", (text) => {
    expect(parseReply(text)).toEqual(done);
  });
});

describe("extensions", () => {
  it.each([
    ["Need 2 more days", 2],
    ["I need two more days please", 2],
    ["need another day", 1],
    ["2 more days", 2],
    ["Extend by 3 days", 3],
    ["Please extend by 3 days", 3],
    ["need 1 more week", 7],
    ["an extension of 5 days", 5],
    ["Need 4 days more", 4],
  ])("%s", (text, days) => {
    expect(parseReply(text)).toEqual(extend(days));
  });

  it("leaves an extension past the limit for a person", () => {
    expect(parseReply(`need ${MAX_EXTEND_DAYS + 1} more days`)).toEqual(unclear);
    expect(parseReply("need 0 more days")).toEqual(unclear);
  });
});

describe("unclear text", () => {
  it.each([
    "not done",
    "Not done yet",
    "isn't done",
    "almost done",
    "will be done tomorrow",
    "done by Friday",
    "if it's done I'll tell you",
    "Done. Also need 2 more days",
    "need 2 more days or 3 more days",
    "What is this?",
    "ok",
    "hi",
    "",
    "   ",
    "Thanks",
  ])("%j", (text) => {
    expect(parseReply(text)).toEqual(unclear);
  });

  it("is unclear for a long message", () => {
    expect(parseReply(`done ${"word ".repeat(80)}`)).toEqual(unclear);
  });
});

describe("quoted history and signatures", () => {
  it("ignores quoted lines", () => {
    expect(parseReply("Done\n\n> need 2 more days\n> not done")).toEqual(done);
  });

  it("ignores everything after an 'On ... wrote:' line", () => {
    const body = "Need 2 more days\n\nOn Mon, 3 Dec 2026 at 10:00, Sam <sam@example.com> wrote:\nDone? Not done yet.";
    expect(parseReply(body)).toEqual(extend(2));
  });

  it("ignores an original-message block and headers", () => {
    const body = "Done\n-----Original Message-----\nFrom: A\nSubject: Re: task\nnot done";
    expect(parseReply(body)).toEqual(done);
  });

  it("ignores a signature and mobile footer", () => {
    expect(parseReply("Completed\n-- \nSam Lee\nSent from my iPhone")).toEqual(done);
    expect(parseReply("Completed\nSent from my iPhone")).toEqual(done);
    expect(parseReply("Done\nRegards,\nSam")).toEqual(done);
  });

  it("does not read a negation that only appears in the quoted text", () => {
    expect(parseReply("> not done\nDone")).toEqual(done);
  });

  it("is unclear when only quoted text remains", () => {
    expect(parseReply("> done\n> need 2 more days")).toEqual(unclear);
  });

  it("returns the new text on one line", () => {
    expect(newText("Line one\r\nline two\r\n> quoted")).toBe("Line one line two");
  });
});
