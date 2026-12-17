// E07 S62: the rules of the overdue escalation. Pure. Overdue is "due before the
// workspace's today" (as My Work); the owner is told the first morning, the
// manager when it has been overdue 2 calendar days (weekends count); a key holds
// the due date so that a re-dated task is a new cycle; Done, Parked and not yet
// overdue tasks reach no stage.
import { describe, expect, it } from "vitest";
import {
  daysOverdue,
  ESCALATION_DAYS,
  isOverdueTask,
  managerDay,
  stagesDue,
} from "../../src/lib/escalation";
import { stageTwoTargets } from "../../src/lib/escalation-target";
import { escalationKey } from "../../src/lib/notification";

const day = (text: string) => new Date(`${text}T00:00:00Z`);
const open = (due: string | null, category = "ACTIVE") => ({
  dueDate: due ? day(due) : null,
  category,
});

describe("timing", () => {
  it("N is 2 calendar days", () => {
    expect(ESCALATION_DAYS).toBe(2);
  });

  it("a task due today or later is not overdue and reaches no stage", () => {
    for (const due of ["2026-12-11", "2026-12-12", "2027-01-01"]) {
      expect(isOverdueTask(open(due), day("2026-12-11"))).toBe(false);
      expect(stagesDue(open(due), day("2026-12-11"))).toEqual({ owner: false, manager: false });
    }
    expect(stagesDue(open(null), day("2026-12-11"))).toEqual({ owner: false, manager: false });
  });

  it("the owner is told the first morning it is overdue, the manager two days after the due date", () => {
    const due = "2026-12-10"; // a Thursday
    expect(stagesDue(open(due), day("2026-12-10"))).toEqual({ owner: false, manager: false });
    expect(stagesDue(open(due), day("2026-12-11"))).toEqual({ owner: true, manager: false });
    // Saturday: weekends count.
    expect(stagesDue(open(due), day("2026-12-12"))).toEqual({ owner: true, manager: true });
    expect(daysOverdue(day(due), day("2026-12-12"))).toBe(2);
    expect(managerDay(day(due)).toISOString().slice(0, 10)).toBe("2026-12-12");
  });

  it("a due date on a Friday reaches the manager on a Sunday", () => {
    expect(stagesDue(open("2026-12-11"), day("2026-12-13"))).toEqual({ owner: true, manager: true });
  });

  it("every later day still has both stages due, so the once-only key is what stops repeats", () => {
    expect(stagesDue(open("2026-12-10"), day("2026-12-25"))).toEqual({ owner: true, manager: true });
  });

  it("a task created already overdue by 2 days or more has both due at once", () => {
    expect(stagesDue(open("2026-12-01"), day("2026-12-11"))).toEqual({ owner: true, manager: true });
  });
});

describe("completion and parking", () => {
  it.each(["DONE", "PARKED"])("a %s task is never overdue, however late its date", (category) => {
    expect(isOverdueTask(open("2026-01-01", category), day("2026-12-11"))).toBe(false);
    expect(stagesDue(open("2026-01-01", category), day("2026-12-11"))).toEqual({
      owner: false,
      manager: false,
    });
  });

  it.each(["NOT_STARTED", "ACTIVE", "WAITING"])("a %s task is live work", (category) => {
    expect(isOverdueTask(open("2026-12-10", category), day("2026-12-11"))).toBe(true);
  });
});

describe("reset on re-dating", () => {
  const task = "11111111-2222-3333-4444-555555555555";

  it("keys hold the stage, the task and the due date", () => {
    expect(escalationKey("owner", task, day("2026-12-10"))).toBe(`escalate:owner:${task}:2026-12-10`);
    expect(escalationKey("mgr", task, day("2026-12-10"))).toBe(`escalate:mgr:${task}:2026-12-10`);
  });

  it("a new due date, future or past, is a new cycle; the same date is the same key", () => {
    const first = escalationKey("owner", task, day("2026-12-10"));
    expect(escalationKey("owner", task, day("2026-12-10"))).toBe(first);
    expect(escalationKey("owner", task, day("2026-12-16"))).not.toBe(first);
    expect(escalationKey("owner", task, day("2026-12-09"))).not.toBe(first);
    expect(escalationKey("mgr", task, day("2026-12-10"))).not.toBe(first);
  });

  it("a task re-dated into the future is not overdue until the new date has passed", () => {
    expect(stagesDue(open("2026-12-16"), day("2026-12-12"))).toEqual({ owner: false, manager: false });
    expect(stagesDue(open("2026-12-16"), day("2026-12-17"))).toEqual({ owner: true, manager: false });
    expect(stagesDue(open("2026-12-16"), day("2026-12-18"))).toEqual({ owner: true, manager: true });
  });
});

describe("who the manager stage tells", () => {
  const person = (id: string, role: string, deactivated = false) => ({
    id,
    role,
    deactivatedAt: deactivated ? new Date() : null,
    name: id,
    email: `${id}@example.test`,
  });
  const manager = (id: string, deactivated = false) => ({
    membershipId: id,
    role: "MANAGER",
    deactivatedAt: deactivated ? new Date() : null,
    name: id,
    email: `${id}@example.test`,
  });
  const everyone = [
    person("admin1", "ADMIN"),
    person("admin2", "ADMIN"),
    person("gone", "ADMIN", true),
    person("rahul", "MANAGER"),
    person("neha", "MEMBER"),
  ];

  it("is the client's assigned Manager", () => {
    expect(stageTwoTargets([manager("rahul")], everyone, "neha")).toMatchObject({
      toAdmin: false,
      targets: [{ id: "rahul" }],
    });
  });

  it("is every active Admin when no Manager is assigned or the one assigned is deactivated", () => {
    for (const managers of [[], [manager("rahul", true)]]) {
      const found = stageTwoTargets(managers, everyone, "neha");
      expect(found.toAdmin).toBe(true);
      expect(found.targets.map((one) => one.id)).toEqual(["admin1", "admin2"]);
    }
  });

  it("is the Admins when the owner is the client's only Manager", () => {
    const found = stageTwoTargets([manager("rahul")], everyone, "rahul");
    expect(found.toAdmin).toBe(true);
    expect(found.targets.map((one) => one.id)).toEqual(["admin1", "admin2"]);
  });

  it("keeps the other Managers when the owner is one of several", () => {
    const found = stageTwoTargets([manager("rahul"), manager("arjun")], everyone, "rahul");
    expect(found).toMatchObject({ toAdmin: false, targets: [{ id: "arjun" }] });
  });

  it("never includes the owner, even as an Admin", () => {
    expect(stageTwoTargets([], everyone, "admin1").targets.map((one) => one.id)).toEqual(["admin2"]);
    // The only Admin owns it and there is no Manager: nobody is left to tell.
    expect(stageTwoTargets([], [person("solo", "ADMIN")], "solo")).toEqual({
      toAdmin: true,
      targets: [],
    });
  });
});
