import { describe, expect, it } from "vitest";
import {
  APPROVE_LABEL,
  checkReportNote,
  CLIENT_WAIT_REASON,
  CONFIRM_LABEL,
  confirmAbility,
  confirmers,
  decisionValues,
  mayDecideReport,
  namesWho,
  NOTE_MAX,
  OWN_REVIEW_REASON,
  parseDecision,
  reportArrivedKey,
  reportDecidedKey,
  reportedAtOfKey,
} from "../../src/lib/report-confirm";
import { noticeKind, isReportNotice, reportWords } from "../../src/lib/notification-view";
import { channelsFor } from "../../src/lib/notification-prefs";

const AT = new Date("2026-12-21T18:20:00.123Z");

describe("who may decide a reported Done (E10 S86)", () => {
  it("is an Admin or the client's Manager (the role table's yes), never the reporter", () => {
    expect(mayDecideReport({ mayDecide: true, isReporter: false })).toBe(true);
    expect(mayDecideReport({ mayDecide: true, isReporter: true })).toBe(false);
    expect(mayDecideReport({ mayDecide: false, isReporter: false })).toBe(false);
    expect(mayDecideReport({ mayDecide: false, isReporter: true })).toBe(false);
  });

  const people = [
    { id: "admin", role: "ADMIN", deactivatedAt: null },
    { id: "admin-gone", role: "ADMIN", deactivatedAt: new Date() },
    { id: "mgr", role: "MANAGER", deactivatedAt: null },
    { id: "mgr-other", role: "MANAGER", deactivatedAt: null },
    { id: "member", role: "MEMBER", deactivatedAt: null },
    { id: "client", role: "CLIENT", deactivatedAt: null },
    { id: "guest", role: "GUEST", deactivatedAt: null },
  ];

  it("lists the active Admins and the client's Managers, not the reporter, a Member, a Client or a Guest", () => {
    expect(confirmers(people, ["mgr"], "member").map((one) => one.id)).toEqual(["admin", "mgr"]);
    expect(confirmers(people, ["mgr"], "admin").map((one) => one.id)).toEqual(["mgr"]);
    expect(confirmers(people, ["mgr"], "mgr").map((one) => one.id)).toEqual(["admin"]);
  });

  it("is an Admin alone when the client has no Manager, and nobody when that Admin reported it", () => {
    expect(confirmers(people, [], "member").map((one) => one.id)).toEqual(["admin"]);
    expect(confirmers(people.filter((one) => one.id === "admin"), [], "admin")).toEqual([]);
  });

  it("names three people at most", () => {
    expect(namesWho([])).toBe("");
    expect(namesWho(["A"])).toBe("A");
    expect(namesWho(["A", "B"])).toBe("A or B");
    expect(namesWho(["A", "B", "C"])).toBe("A, B or C");
    expect(namesWho(["A", "B", "C", "D", "E"])).toBe("A, B, C and 2 more");
  });
});

describe("what the buttons offer", () => {
  const base = {
    mayDecide: true,
    isReporter: false,
    underReview: false,
    couldDecideReview: true,
    awaitingClient: false,
  };

  it("offers nothing to someone who may not decide, or who reported it", () => {
    expect(confirmAbility({ ...base, mayDecide: false })).toEqual({ kind: "none" });
    expect(confirmAbility({ ...base, isReporter: true })).toEqual({ kind: "none" });
  });

  it("is Confirm and complete on an ordinary task", () => {
    expect(confirmAbility(base)).toEqual({
      kind: "buttons",
      label: CONFIRM_LABEL,
      approves: false,
      off: null,
    });
  });

  it("is Confirm and approve under review, off for someone who could not decide the review", () => {
    expect(confirmAbility({ ...base, underReview: true })).toMatchObject({
      label: APPROVE_LABEL,
      approves: true,
      off: null,
    });
    expect(confirmAbility({ ...base, underReview: true, couldDecideReview: false })).toMatchObject({
      off: OWN_REVIEW_REASON,
    });
  });

  it("is off while the task waits for the client, whatever else is true", () => {
    expect(confirmAbility({ ...base, awaitingClient: true })).toMatchObject({
      off: CLIENT_WAIT_REASON,
    });
    expect(
      confirmAbility({ ...base, awaitingClient: true, underReview: true, couldDecideReview: false }),
    ).toMatchObject({ off: CLIENT_WAIT_REASON });
  });
});

describe("the note", () => {
  it("is optional and trimmed", () => {
    expect(checkReportNote(undefined)).toEqual({ status: "ok", value: null });
    expect(checkReportNote(null)).toEqual({ status: "ok", value: null });
    expect(checkReportNote("   ")).toEqual({ status: "ok", value: null });
    expect(checkReportNote("  looks right ")).toEqual({ status: "ok", value: "looks right" });
  });

  it("allows 1,000 characters and says how long a longer one is", () => {
    expect(checkReportNote("x".repeat(NOTE_MAX))).toMatchObject({ status: "ok" });
    expect(checkReportNote("x".repeat(NOTE_MAX + 142))).toEqual({
      status: "invalid",
      error: "Use 1,000 characters or fewer. This note is 1,142.",
    });
  });

  it("counts characters, not code units", () => {
    expect(checkReportNote("😀".repeat(NOTE_MAX))).toMatchObject({ status: "ok" });
  });

  it("refuses what is not text", () => {
    expect(() => checkReportNote(5)).toThrow(TypeError);
    expect(() => checkReportNote({})).toThrow(TypeError);
    expect(() => checkReportNote("a\0b")).toThrow(TypeError);
  });
});

describe("what History stores", () => {
  it("round-trips a decision, with and without a note, and a note holding a colon", () => {
    for (const note of [null, "Checked it", "Two things: the header, and the footer"]) {
      const values = decisionValues({ decision: "dismissed", reporterId: "m-1", reportedAt: AT, note });
      expect(parseDecision(values.oldValue, values.newValue)).toEqual({
        decision: "dismissed",
        reporterId: "m-1",
        reportedAt: AT,
        note,
      });
    }
    const cleared = decisionValues({ decision: "cleared", reporterId: "m-1", reportedAt: AT, note: null });
    expect(cleared.newValue).toBe("cleared");
    expect(parseDecision(cleared.oldValue, cleared.newValue)?.decision).toBe("cleared");
  });

  it("reads nothing out of values it did not write", () => {
    expect(parseDecision(null, "confirmed")).toBeNull();
    expect(parseDecision("m-1|abc", "confirmed")).toBeNull();
    expect(parseDecision("m-1|1", "deleted")).toBeNull();
    expect(parseDecision("|1", "confirmed")).toBeNull();
  });
});

describe("the two notifications", () => {
  it("are keyed by task and report time, so a new report is a new notification", () => {
    expect(reportArrivedKey("t-1", AT)).toBe(`report:t-1:${AT.getTime()}`);
    expect(reportArrivedKey("t-1", AT)).not.toBe(reportArrivedKey("t-1", new Date(AT.getTime() + 1)));
    expect(reportArrivedKey("t-1", AT)).not.toBe(reportArrivedKey("t-2", AT));
    expect(reportedAtOfKey(reportArrivedKey("t-1", AT))).toEqual(AT);
    expect(reportedAtOfKey(reportDecidedKey("t-1", AT))).toEqual(AT);
    expect(reportedAtOfKey("assign:t-1:m-1:3")).toBeNull();
  });

  it("have their own kinds and words", () => {
    expect(noticeKind("REPORT_ARRIVED", null)).toBe("reportArrived");
    expect(noticeKind("REPORT_DECIDED", null, "confirmed")).toBe("reportConfirmed");
    expect(noticeKind("REPORT_DECIDED", null, "dismissed")).toBe("reportDismissed");
    expect(isReportNotice("reportArrived")).toBe(true);
    expect(isReportNotice("assigned")).toBe(false);
    expect(reportWords("reportArrived").after).toBe("done by email. Needs your confirmation.");
  });

  it("are tied to no preference (in the app only for now; no email is queued, see the integration test)", () => {
    for (const event of ["REPORT_ARRIVED", "REPORT_DECIDED"] as const) {
      expect(channelsFor([], event)).toEqual({ IN_APP: true, EMAIL: true, WHATSAPP: true });
    }
  });
});
