// E10 S83: pure matching of an inbound email to a task.
import { describe, expect, it } from "vitest";
import { extractTaskRef, resolveMatch, threadIds } from "../../src/lib/email-match";

describe("extractTaskRef", () => {
  it("reads [#T-245] and a bare #T-245", () => {
    expect(extractTaskRef("Re: [#T-245] Banner")).toBe(245);
    expect(extractTaskRef("Fwd: #T-12 please")).toBe(12);
    expect(extractTaskRef("[#t-7] lower case")).toBe(7);
    expect(extractTaskRef("(#T-9)")).toBe(9);
  });

  it("takes the first when there are several", () => {
    expect(extractTaskRef("[#T-3] and [#T-4]")).toBe(3);
  });

  it("returns null for anything that is not a short ID", () => {
    expect(extractTaskRef("")).toBeNull();
    expect(extractTaskRef("Task T-245 without a hash")).toBeNull();
    expect(extractTaskRef("[#T-0245]")).toBeNull();
    expect(extractTaskRef("[#T-0]")).toBeNull();
    expect(extractTaskRef("[#T-12345678901]")).toBeNull();
    expect(extractTaskRef("[#T-245abc]")).toBeNull();
    expect(extractTaskRef("abc#T-245")).toBeNull();
    expect(extractTaskRef("[#T-]")).toBeNull();
  });
});

describe("threadIds", () => {
  it("lists the ids newest first, with and without brackets", () => {
    expect(threadIds("<a@x> <b@x>")).toEqual(["<b@x>", "b@x", "<a@x>", "a@x"]);
  });
  it("accepts a bare id and nothing", () => {
    expect(threadIds("abc123")).toEqual(["abc123"]);
    expect(threadIds(null)).toEqual([]);
    expect(threadIds("   ")).toEqual([]);
  });
  it("is bounded", () => {
    const many = Array.from({ length: 100 }, (_, i) => `<${i}@x>`).join(" ");
    expect(threadIds(many).length).toBe(40);
  });
});

describe("resolveMatch", () => {
  const ok = (taskId: string) => ({ taskId, reachable: true });
  const refused = (taskId: string) => ({ taskId, reachable: false });

  it("chooses the task named in the subject first", () => {
    expect(
      resolveMatch({ bySubject: ok("a"), byThread: ok("b"), senderClientId: "c" }),
    ).toEqual({ kind: "task", taskId: "a", via: "subject" });
  });

  it("uses the thread when there is no ID", () => {
    expect(
      resolveMatch({ bySubject: null, byThread: ok("b"), senderClientId: null }),
    ).toEqual({ kind: "task", taskId: "b", via: "thread" });
  });

  it("skips a task the sender cannot reach and tries the thread", () => {
    expect(
      resolveMatch({ bySubject: refused("a"), byThread: ok("b"), senderClientId: null }),
    ).toEqual({ kind: "task", taskId: "b", via: "thread" });
  });

  it("matches nothing when neither is reachable; the client is only a hint", () => {
    expect(
      resolveMatch({ bySubject: refused("a"), byThread: refused("b"), senderClientId: "c1" }),
    ).toEqual({ kind: "none", reason: "no_match", suggestedClientId: "c1" });
    expect(
      resolveMatch({ bySubject: null, byThread: null, senderClientId: null }),
    ).toEqual({ kind: "none", reason: "no_match", suggestedClientId: null });
  });
});
