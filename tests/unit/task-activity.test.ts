// S18 to S20: tag and comment checks, mention text, who may see what, and how
// history is worded.
import { describe, expect, it } from "vitest";
import {
  checkComment,
  checkTag,
  matchesName,
  mentionQuery,
  nowUsed,
  splitMentions,
} from "../../src/lib/task-activity";
import type { ActivityRecord } from "../../src/server/data";
import { can } from "../../src/server/policy/permissions";
import { editableFields } from "../../src/server/policy/task-fields";
import { maySee } from "../../src/server/work/comments";
import { describe as words } from "../../src/server/work/history";

describe("watcher access", () => {
  const watching = { isWatcher: true };

  it("lets a Member or Guest read, and change nothing", () => {
    for (const role of ["MEMBER", "GUEST"] as const) {
      expect(can({ role }, "task.view", watching)).toBe(true);
      expect(editableFields({ role }, watching)).toEqual([]);
      expect(can({ role }, "task.editWatchersTags", watching)).toBe(false);
      expect(can({ role }, "client.view", watching)).toBe(false);
    }
  });

  it("gives a Client nothing, and a Manager nothing outside their clients", () => {
    expect(can({ role: "CLIENT" }, "task.view", watching)).toBe(false);
    expect(can({ role: "MANAGER" }, "task.view", watching)).toBe(false);
  });
});

describe("comment visibility", () => {
  const owner = { isTaskOwner: true };

  it("never shows a Guest or a Client an Internal comment", () => {
    expect(maySee({ role: "GUEST" }, owner, "INTERNAL")).toBe(false);
    expect(maySee({ role: "GUEST" }, owner, "SHARED")).toBe(true);
    expect(maySee({ role: "CLIENT" }, owner, "INTERNAL")).toBe(false);
    expect(maySee({ role: "CLIENT" }, owner, "SHARED")).toBe(false);
  });

  it("shows a Member only what concerns them", () => {
    expect(maySee({ role: "MEMBER" }, {}, "SHARED")).toBe(false);
    expect(maySee({ role: "MEMBER" }, { isWatcher: true }, "INTERNAL")).toBe(
      true,
    );
  });
});

describe("tag names", () => {
  it("collapses spaces and counts characters", () => {
    expect(checkTag("  Festive   offer ")).toEqual({
      status: "ok",
      value: "Festive offer",
    });
    expect(checkTag("   ")).toMatchObject({ status: "invalid" });
    expect(checkTag("x".repeat(31))).toEqual({
      status: "invalid",
      error: "Use 30 characters or fewer.",
    });
    expect(checkTag(7)).toEqual({ status: "malformed" });
  });

  it("says how many tasks now use a tag", () => {
    expect(nowUsed("Old logo", 1)).toBe(
      "1 task now uses Old logo, so it was not removed.",
    );
    expect(nowUsed("Old logo", 3)).toBe(
      "3 tasks now use Old logo, so it was not removed.",
    );
  });
});

describe("comment text", () => {
  it("needs something, and no more than 5,000 characters", () => {
    expect(checkComment(" \n ")).toEqual({
      status: "invalid",
      error: "Write a comment first.",
    });
    expect(checkComment("a".repeat(5214))).toEqual({
      status: "invalid",
      error: "Use 5,000 characters or fewer (you have 5,214).",
    });
    expect(checkComment("<b>hi</b>\r\nthere")).toEqual({
      status: "ok",
      value: "<b>hi</b>\nthere",
    });
  });
});

describe("mentions", () => {
  it("finds what is being typed after @", () => {
    expect(mentionQuery("Ask @ne", 7)).toEqual({ start: 4, query: "ne" });
    expect(mentionQuery("@", 1)).toEqual({ start: 0, query: "" });
    expect(mentionQuery("a@b.com", 7)).toBeNull();
    expect(matchesName("Neha Iyer", "iy")).toBe(true);
    expect(matchesName("Neha Iyer", "zo")).toBe(false);
  });

  it("marks only the names mentioned, longest first", () => {
    expect(splitMentions("@Dev Patel and @Dev, @Zed", ["Dev", "Dev Patel"]))
      .toEqual([
        { text: "@Dev Patel", mention: true },
        { text: " and ", mention: false },
        { text: "@Dev", mention: true },
        { text: ", @Zed", mention: false },
      ]);
  });
});

describe("history wording", () => {
  const entry = (
    field: string,
    oldValue: string | null,
    newValue: string | null,
  ) => ({ field, oldValue, newValue }) as ActivityRecord;
  const name = (id: string | null) => (id === "m1" ? "Neha Iyer" : "Other");
  const plain = (record: ActivityRecord) =>
    words(record, name)
      .map((word) => (typeof word === "string" ? word : word.strong))
      .join("");

  it("says what changed", () => {
    expect(plain(entry("created", null, "T-1"))).toBe("created the task");
    expect(plain(entry("watcher", null, "m1"))).toBe("added watcher Neha Iyer");
    expect(plain(entry("tag", "Draft", null))).toBe("removed tag Draft");
    expect(plain(entry("comment", null, "INTERNAL"))).toBe(
      "added an Internal comment",
    );
    expect(plain(entry("dueDate", null, "2026-12-15"))).toBe(
      "changed due date from Not set to 15 Dec 2026",
    );
    expect(plain(entry("owner", "m2", "m1"))).toBe(
      "changed owner from Other to Neha Iyer",
    );
  });
});
