// E07 S124: who is told, the once-only keys and the tick moments. Pure.
import { describe, expect, it } from "vitest";
import {
  assignKey,
  chooseRecipients,
  dailyWorkDue,
  decisionKey,
  digestJobKey,
  escalationJobKey,
  escalationKey,
  mentionKey,
  minuteStart,
  nextTickAt,
  suppression,
  tickKey,
  type Candidate,
} from "../../src/lib/notification";
import { escalationTargets } from "../../src/lib/escalation-target";

const person = (over: Partial<Candidate> = {}): Candidate => ({
  id: "m-1",
  role: "MEMBER",
  deactivatedAt: null,
  canSeeTask: true,
  ...over,
});

describe("suppression", () => {
  it("tells an ordinary person who can see the task", () => {
    expect(suppression("m-actor", person())).toBeNull();
  });

  it("skips the person who acted", () => {
    expect(suppression("m-1", person())).toBe("own-action");
  });

  it("does not treat a scheduled event (no actor) as anyone's own action", () => {
    expect(suppression(null, person())).toBeNull();
  });

  it("skips Clients, even one who could see the task", () => {
    expect(suppression("m-actor", person({ role: "CLIENT" }))).toBe("client");
  });

  it("skips someone deactivated", () => {
    expect(
      suppression("m-actor", person({ deactivatedAt: new Date("2026-12-01") })),
    ).toBe("deactivated");
  });

  it("skips someone who cannot see the task", () => {
    expect(suppression("m-actor", person({ canSeeTask: false }))).toBe(
      "cannot-see-task",
    );
  });

  it("gives the first reason when several apply", () => {
    expect(
      suppression("m-1", person({ role: "CLIENT", canSeeTask: false })),
    ).toBe("own-action");
    expect(suppression("m-actor", person({ role: "CLIENT", canSeeTask: false }))).toBe(
      "client",
    );
  });
});

describe("chooseRecipients", () => {
  it("keeps each person once, in order, and says who was left out and why", () => {
    const chosen = chooseRecipients("m-a", [
      person({ id: "m-b" }),
      person({ id: "m-a" }),
      person({ id: "m-b" }),
      person({ id: "m-c", role: "CLIENT" }),
      person({ id: "m-d", canSeeTask: false }),
      person({ id: "m-e" }),
    ]);
    expect(chosen.recipients).toEqual(["m-b", "m-e"]);
    expect(chosen.skipped).toEqual([
      { id: "m-a", reason: "own-action" },
      { id: "m-c", reason: "client" },
      { id: "m-d", reason: "cannot-see-task" },
    ]);
  });

  it("is empty for no candidates", () => {
    expect(chooseRecipients("m-a", [])).toEqual({ recipients: [], skipped: [] });
  });
});

describe("once-only keys", () => {
  it("name the source, so the same event has the same key", () => {
    expect(assignKey("t1", "m1", 4)).toBe("assign:t1:m1:4");
    expect(assignKey("t1", "m1", 4)).toBe(assignKey("t1", "m1", 4));
    expect(mentionKey("c1", "m1")).toBe("mention:c1:m1");
    expect(decisionKey("a1")).toBe("decision:a1");
  });

  it("differ for a different version, person or comment", () => {
    expect(assignKey("t1", "m1", 5)).not.toBe(assignKey("t1", "m1", 4));
    expect(assignKey("t1", "m2", 4)).not.toBe(assignKey("t1", "m1", 4));
    expect(mentionKey("c2", "m1")).not.toBe(mentionKey("c1", "m1"));
  });

  it("make a re-dated task a new escalation cycle", () => {
    const first = escalationKey("owner", "t1", new Date("2026-12-10T00:00:00Z"));
    expect(first).toBe("escalate:owner:t1:2026-12-10");
    expect(escalationKey("owner", "t1", new Date("2026-12-12T00:00:00Z"))).not.toBe(first);
    expect(escalationKey("mgr", "t1", new Date("2026-12-10T00:00:00Z"))).not.toBe(first);
  });
});

describe("the tick", () => {
  const at = new Date("2026-12-12T05:17:42.250Z");

  it("floors to the minute", () => {
    expect(minuteStart(at).toISOString()).toBe("2026-12-12T05:17:00.000Z");
  });

  it("has one key per workspace and minute", () => {
    expect(tickKey("w1", at)).toBe("notify.tick:w1:2026-12-12T05:17:00.000Z");
    expect(tickKey("w1", new Date("2026-12-12T05:17:59.999Z"))).toBe(tickKey("w1", at));
    expect(tickKey("w1", new Date("2026-12-12T05:18:00.000Z"))).not.toBe(tickKey("w1", at));
    expect(tickKey("w2", at)).not.toBe(tickKey("w1", at));
  });

  it("schedules the next tick for the start of the next minute, also at a boundary", () => {
    expect(nextTickAt(at).toISOString()).toBe("2026-12-12T05:18:00.000Z");
    expect(nextTickAt(new Date("2026-12-12T05:18:00.000Z")).toISOString()).toBe(
      "2026-12-12T05:19:00.000Z",
    );
  });
});

describe("the day's work (08:00 Asia/Kolkata, every day)", () => {
  it("is not due at 07:59 local (02:29 UTC)", () => {
    expect(dailyWorkDue(new Date("2026-12-12T02:29:59Z"))).toBeNull();
  });

  it("is due from 08:00 local (02:30 UTC) on that local day", () => {
    const due = dailyWorkDue(new Date("2026-12-12T02:30:00Z"));
    expect(due?.day.toISOString()).toBe("2026-12-12T00:00:00.000Z");
    expect(due?.runAt.toISOString()).toBe("2026-12-12T02:30:00.000Z");
  });

  it("stays the same day's work until local midnight (18:29 UTC)", () => {
    const due = dailyWorkDue(new Date("2026-12-12T18:29:00Z"));
    expect(due?.day.toISOString()).toBe("2026-12-12T00:00:00.000Z");
  });

  it("belongs to the next local day from 00:00 local (18:30 UTC), and is not due yet", () => {
    expect(dailyWorkDue(new Date("2026-12-12T18:30:00Z"))).toBeNull();
    const morning = dailyWorkDue(new Date("2026-12-13T02:30:00Z"));
    expect(morning?.day.toISOString()).toBe("2026-12-13T00:00:00.000Z");
  });

  it("includes weekends", () => {
    // 2026-12-13 is a Sunday.
    expect(dailyWorkDue(new Date("2026-12-13T03:00:00Z"))).not.toBeNull();
  });

  it("keys one digest per person and day and one escalation check per day", () => {
    const day = new Date("2026-12-12T00:00:00Z");
    expect(digestJobKey("w1", "m1", day)).toBe("notify.digest:w1:m1:2026-12-12");
    expect(digestJobKey("w1", "m2", day)).not.toBe(digestJobKey("w1", "m1", day));
    expect(escalationJobKey("w1", day)).toBe("notify.escalation:w1:2026-12-12");
  });
});

describe("escalationTargets: the client's Manager, else the Admin", () => {
  const manager = (id: string, over: Record<string, unknown> = {}) => ({
    membershipId: id,
    role: "MANAGER",
    deactivatedAt: null as Date | null,
    name: id,
    email: `${id}@example.test`,
    ...over,
  });
  const everyone = [
    { id: "a1", role: "ADMIN", deactivatedAt: null, name: "A1", email: "a1@example.test" },
    {
      id: "a2",
      role: "ADMIN",
      deactivatedAt: new Date("2026-12-01"),
      name: "A2",
      email: "a2@example.test",
    },
    { id: "m9", role: "MEMBER", deactivatedAt: null, name: "M9", email: "m9@example.test" },
  ];

  it("returns the assigned active Managers", () => {
    const result = escalationTargets([manager("m1"), manager("m2")], everyone);
    expect(result.toAdmin).toBe(false);
    expect(result.targets.map((t) => t.id)).toEqual(["m1", "m2"]);
  });

  it("returns the active Admins when no Manager is assigned or the task has no client", () => {
    const result = escalationTargets([], everyone);
    expect(result.toAdmin).toBe(true);
    expect(result.targets.map((t) => t.id)).toEqual(["a1"]);
  });

  it("ignores a deactivated Manager and falls back to the Admin", () => {
    const result = escalationTargets(
      [manager("m1", { deactivatedAt: new Date("2026-12-01") })],
      everyone,
    );
    expect(result.toAdmin).toBe(true);
    expect(result.targets.map((t) => t.id)).toEqual(["a1"]);
  });

  it("does not count an assigned person who is not a Manager", () => {
    const result = escalationTargets([manager("x1", { role: "MEMBER" })], everyone);
    expect(result.toAdmin).toBe(true);
  });

  it("is empty when there is no active Admin either", () => {
    expect(escalationTargets([], []).targets).toEqual([]);
  });
});
