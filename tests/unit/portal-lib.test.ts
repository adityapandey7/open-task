// S33: what the portal says about dates, statuses and a client's comment.
import { describe, expect, it } from "vitest";
import {
  checkPortalComment,
  dueFull,
  dueShort,
  EMPTY_COMMENT,
  isOverdue,
  pillClass,
} from "../../src/lib/portal";

describe("due dates", () => {
  it("reads as the mockups do", () => {
    expect(dueShort("2026-12-15")).toBe("Tue 15 Dec");
    expect(dueFull("2026-12-11")).toBe("Fri 11 Dec 2026");
  });

  it("is overdue only when past and not finished", () => {
    const today = new Date("2026-12-09T00:00:00Z");
    expect(isOverdue("2026-12-07", "WAITING", today)).toBe(true);
    expect(isOverdue("2026-12-09", "ACTIVE", today)).toBe(false);
    expect(isOverdue("2026-12-11", "ACTIVE", today)).toBe(false);
    expect(isOverdue("2026-11-27", "DONE", today)).toBe(false);
    expect(isOverdue(null, "ACTIVE", today)).toBe(false);
  });
});

describe("pillClass", () => {
  it("colours by what a status means", () => {
    expect(pillClass("NOT_STARTED")).toBe("pill");
    expect(pillClass("ACTIVE")).toBe("pill active");
    expect(pillClass("WAITING")).toBe("pill waiting");
    expect(pillClass("DONE")).toBe("pill done");
    expect(pillClass("PARKED")).toBe("pill parked");
    expect(pillClass("unknown")).toBe("pill");
  });
});

describe("checkPortalComment", () => {
  it("keeps plain text as typed", () => {
    expect(checkPortalComment("Thanks, @Maya <b>ok</b>")).toEqual({
      status: "ok",
      value: "Thanks, @Maya <b>ok</b>",
    });
  });

  it("refuses an empty or whitespace-only comment in the portal's words", () => {
    for (const blank of ["", "   ", "\n\t "]) {
      expect(checkPortalComment(blank)).toEqual({
        status: "invalid",
        error: EMPTY_COMMENT,
      });
    }
  });

  it("allows 5,000 characters and refuses more, saying how many", () => {
    expect(checkPortalComment("x".repeat(5_000)).status).toBe("ok");
    expect(checkPortalComment("x".repeat(5_001))).toEqual({
      status: "invalid",
      error:
        "Comments can be up to 5,000 characters. Yours is 5,001. Shorten it to post.",
    });
  });

  it("refuses what is not text", () => {
    for (const bad of [undefined, null, 5, {}, ["a"]]) {
      expect(checkPortalComment(bad)).toEqual({ status: "malformed" });
    }
  });
});
