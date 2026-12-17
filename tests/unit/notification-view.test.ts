// E07 S58: what each event tells and to whom, and how the bell and the rows are
// worded and counted. Pure.
import { describe, expect, it } from "vitest";
import {
  assignKey,
  chooseRecipients,
  decisionKey,
  mentionKey,
  told,
} from "../../src/lib/notification";
import {
  alertTail,
  badgeText,
  bellName,
  dueOfKey,
  isAlert,
  noticeKind,
  pagerText,
  pageSummary,
  panelSub,
  quoteOf,
  QUOTE_MAX,
  whenInList,
  whenInPanel,
} from "../../src/lib/notification-view";

describe("event to recipient mapping", () => {
  it("tells the new owner of an assignment, keyed by task, person and version", () => {
    const plan = told({ kind: "assigned", taskId: "t1", ownerId: "m1", version: 3 });
    expect(plan.event).toBe("ASSIGNED");
    expect(plan.recipientIds).toEqual(["m1"]);
    expect(plan.keyFor("m1")).toBe(assignKey("t1", "m1", 3));
    // Giving it away and taking it back is a new assignment: another version.
    expect(told({ kind: "assigned", taskId: "t1", ownerId: "m1", version: 5 }).keyFor("m1")).not.toBe(
      plan.keyFor("m1"),
    );
  });

  it("tells each person a comment names once, keyed by comment and person", () => {
    const plan = told({ kind: "mentioned", commentId: "c1", mentionIds: ["m1", "m2", "m1"] });
    expect(plan.event).toBe("MENTIONED");
    expect(plan.recipientIds).toEqual(["m1", "m2"]);
    expect(plan.keyFor("m2")).toBe(mentionKey("c1", "m2"));
    expect(plan.keyFor("m1")).not.toBe(plan.keyFor("m2"));
  });

  it("tells the task's owner of a decision, keyed by the approval alone", () => {
    const plan = told({ kind: "decided", approvalId: "a1", ownerId: "m9" });
    expect(plan.event).toBe("APPROVAL_DECIDED");
    expect(plan.recipientIds).toEqual(["m9"]);
    expect(plan.keyFor("m9")).toBe(decisionKey("a1"));
  });

  it("then leaves out the actor, Clients, the deactivated and those who cannot see it", () => {
    const plan = told({ kind: "mentioned", commentId: "c1", mentionIds: ["me", "client", "gone", "blind", "ok"] });
    const chosen = chooseRecipients(
      "me",
      plan.recipientIds.map((id) => ({
        id,
        role: id === "client" ? "CLIENT" : "MEMBER",
        deactivatedAt: id === "gone" ? new Date() : null,
        canSeeTask: id !== "blind",
      })),
    );
    expect(chosen.recipients).toEqual(["ok"]);
    expect(chosen.skipped.map((one) => one.reason)).toEqual([
      "own-action",
      "client",
      "deactivated",
      "cannot-see-task",
    ]);
  });

  it("a decision by a client is not the owner's own action", () => {
    const plan = told({ kind: "decided", approvalId: "a1", ownerId: "owner" });
    const owner = { id: "owner", role: "MEMBER", deactivatedAt: null, canSeeTask: true };
    expect(chooseRecipients("client-user", [owner]).recipients).toEqual(["owner"]);
    // A decision the owner makes themselves is.
    expect(chooseRecipients("owner", [owner]).recipients).toEqual([]);
    expect(plan.recipientIds).toEqual(["owner"]);
  });
});

describe("noticeKind", () => {
  it("words a decision by how it was decided", () => {
    expect(noticeKind("APPROVAL_DECIDED", "APPROVED")).toBe("approved");
    expect(noticeKind("APPROVAL_DECIDED", "CHANGES_REQUESTED")).toBe("changes");
    expect(noticeKind("ASSIGNED", null)).toBe("assigned");
    expect(noticeKind("MENTIONED", null)).toBe("mentioned");
  });

  it("gives the two overdue alerts their own kinds (S62)", () => {
    expect(noticeKind("OVERDUE_OWNER", null)).toBe("overdue");
    expect(noticeKind("OVERDUE_MANAGER", null)).toBe("escalated");
  });
});

describe("overdue alert wording (S62 mockup)", () => {
  it("says the owner's row is overdue, the manager's row names the owner or nobody", () => {
    expect(alertTail("overdue", 1, "Neha Iyer")).toBe("is overdue");
    expect(alertTail("escalated", 2, "Neha Iyer")).toBe(
      "is still overdue after 2 days. Owner: Neha Iyer",
    );
    expect(alertTail("escalated", 2, null)).toBe(
      "is still overdue after 2 days. Nobody is assigned",
    );
  });

  it("reads the due date from the once-only key, and from nothing else", () => {
    const task = "11111111-2222-3333-4444-555555555555";
    expect(dueOfKey(`escalate:owner:${task}:2026-12-10`)?.toISOString()).toBe("2026-12-10T00:00:00.000Z");
    expect(dueOfKey(`escalate:mgr:${task}:2026-12-10`)?.toISOString()).toBe("2026-12-10T00:00:00.000Z");
    expect(dueOfKey(`assign:${task}:m1:3`)).toBeNull();
    expect(dueOfKey(`escalate:owner:${task}:soon`)).toBeNull();
  });

  it("only the two overdue kinds are alerts", () => {
    expect(isAlert("overdue")).toBe(true);
    expect(isAlert("escalated")).toBe(true);
    expect(isAlert("assigned")).toBe(false);
    expect(isAlert("changes")).toBe(false);
  });
});

describe("the bell", () => {
  it("shows no badge for none or for a count that could not be read", () => {
    expect(badgeText(0)).toBeNull();
    expect(badgeText(null)).toBeNull();
    expect(bellName(0)).toBe("Notifications");
    expect(bellName(null)).toBe("Notifications");
  });

  it("counts to 99 and then says 99+", () => {
    expect(badgeText(1)).toBe("1");
    expect(badgeText(99)).toBe("99");
    expect(badgeText(100)).toBe("99+");
    expect(bellName(1)).toBe("Notifications, 1 unread");
    expect(bellName(99)).toBe("Notifications, 99 unread");
    expect(bellName(100)).toBe("Notifications, more than 99 unread");
  });

  it("says what the panel holds", () => {
    expect(panelSub(0, 0)).toBe("Nothing yet");
    expect(panelSub(0, 4)).toBe("You are all caught up");
    expect(panelSub(3, 9)).toBe("3 unread");
    expect(panelSub(100, 214)).toBe("More than 99 unread");
  });
});

describe("the list's summary", () => {
  it("counts unread of all, and says when you are caught up", () => {
    expect(pageSummary(3, 8, 1)).toEqual({ strong: "3 unread", rest: " of 8 notifications" });
    expect(pageSummary(0, 8, 1)).toEqual({
      strong: "0 unread",
      rest: " of 8 notifications. You are all caught up.",
    });
    expect(pageSummary(1, 1, 1).rest).toBe(" of 1 notification");
  });

  it("does not print a number it cannot be sure of past 99", () => {
    expect(pageSummary(100, 214, 1)).toEqual({
      strong: "More than 99 unread",
      rest: ". Showing the newest 25.",
    });
  });

  it("words the pager", () => {
    expect(pagerText(1, 1, 8, 8)).toBe("1 to 8 of 8 notifications. Page 1 of 1.");
    expect(pagerText(2, 9, 214, 25)).toBe("26 to 50 of 214 notifications. Page 2 of 9.");
    expect(pagerText(1, 1, 1, 1)).toBe("1 to 1 of 1 notification. Page 1 of 1.");
  });

  it("keeps the start of a long comment, on one line", () => {
    expect(quoteOf("  Check\nthe   bleed  ")).toBe("Check the bleed");
    const long = quoteOf("x".repeat(QUOTE_MAX + 50));
    expect(long).toHaveLength(QUOTE_MAX + 3);
    expect(long.endsWith("...")).toBe(true);
  });
});

describe("when, in the workspace's own day", () => {
  // 12 Dec 2026, 11:05 in Asia/Kolkata (UTC+5:30).
  const now = new Date("2026-12-12T05:35:00Z");

  it("words the full list by day", () => {
    expect(whenInList(new Date("2026-12-12T05:22:00Z"), now)).toBe("Today, 10:52");
    expect(whenInList(new Date("2026-12-11T11:35:00Z"), now)).toBe("Yesterday, 17:05");
    expect(whenInList(new Date("2026-12-10T10:02:00Z"), now)).toBe("10 Dec, 15:32");
    expect(whenInList(new Date("2025-12-10T10:02:00Z"), now)).toBe("10 Dec 2025, 15:32");
  });

  it("uses the workspace's midnight, not the server's", () => {
    // 18:45 UTC on the 11th is already 00:15 on the 12th in India.
    expect(whenInList(new Date("2026-12-11T18:45:00Z"), now)).toBe("Today, 00:15");
    expect(whenInList(new Date("2026-12-11T18:25:00Z"), now)).toBe("Yesterday, 23:55");
  });

  it("words the panel by how long ago", () => {
    expect(whenInPanel(new Date("2026-12-12T05:35:00Z"), now)).toBe("Just now");
    expect(whenInPanel(new Date("2026-12-12T05:34:00Z"), now)).toBe("1 minute ago");
    expect(whenInPanel(new Date("2026-12-12T05:22:00Z"), now)).toBe("13 minutes ago");
    expect(whenInPanel(new Date("2026-12-12T02:30:00Z"), now)).toBe("3 hours ago");
    expect(whenInPanel(new Date("2026-12-12T04:30:00Z"), now)).toBe("1 hour ago");
    expect(whenInPanel(new Date("2026-12-11T11:35:00Z"), now)).toBe("Yesterday");
    expect(whenInPanel(new Date("2026-12-10T10:02:00Z"), now)).toBe("10 Dec");
  });
});
