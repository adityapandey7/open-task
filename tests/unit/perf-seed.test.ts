// S57: the performance seed produces the counts and the spread it claims.
import { describe, expect, it } from "vitest";
import { median, PERF_BUDGET, PERF_SEED } from "../../src/lib/perf-budget";
import { localToday } from "../../src/lib/work-day";
import { planPerfSeed, STATUS_MIX } from "../support/perf-seed";

const NOW = new Date("2026-12-09T04:30:00Z");
const HOUR = 3_600_000;
const seed = planPerfSeed(NOW);
const { main, noise } = seed;
const today = localToday(NOW).getTime();

const share = (count: number, of: number) => count / of;

describe("perf seed counts", () => {
  it("makes the claimed numbers in the measured workspace", () => {
    expect(main.tasks).toHaveLength(5000);
    expect(main.workspace.lastTaskNumber).toBe(5000);
    expect(main.clients).toHaveLength(50);
    expect(main.projects).toHaveLength(150);
    expect(main.memberships).toHaveLength(20);
    expect(main.approvals).toHaveLength(200);
    expect(main.deliverables).toHaveLength(200);
    expect(main.statuses).toHaveLength(STATUS_MIX.length);
    expect(main.tags.length).toBeGreaterThan(5);
    expect(main.taskTags.length).toBeGreaterThan(1000);
  });

  it("budgets are measured at the size the seed makes", () => {
    expect(PERF_SEED.main.tasks).toBe(main.tasks.length);
    expect(PERF_BUDGET.dashboardLoadMs).toBe(2000);
    expect(PERF_BUDGET.filterChangeMs).toBe(500);
  });

  it("numbers the tasks 1 to 5000 with no repeat", () => {
    expect(new Set(main.tasks.map((t) => t.number)).size).toBe(5000);
    expect(Math.min(...main.tasks.map((t) => t.number))).toBe(1);
    expect(Math.max(...main.tasks.map((t) => t.number))).toBe(5000);
  });

  it("has a second workspace with its own smaller data", () => {
    expect(noise.workspace.id).not.toBe(main.workspace.id);
    expect(noise.tasks).toHaveLength(PERF_SEED.noise.tasks);
    const ids = new Set(main.tasks.map((t) => t.id));
    expect(noise.tasks.some((t) => ids.has(t.id))).toBe(false);
    const emails = new Set(main.users.map((u) => u.email));
    expect(noise.users.some((u) => emails.has(u.email))).toBe(false);
  });
});

describe("perf seed references", () => {
  it("only names rows of its own workspace", () => {
    for (const plan of [main, noise]) {
      const members = new Set(plan.memberships.map((m) => m.id));
      const clients = new Set(plan.clients.map((c) => c.id));
      const projects = new Map(plan.projects.map((p) => [p.id, p.clientId]));
      const statuses = new Set(plan.statuses.map((s) => s.id));
      for (const task of plan.tasks) {
        expect(members.has(task.ownerId)).toBe(true);
        expect(members.has(task.assignedById)).toBe(true);
        expect(statuses.has(task.statusId)).toBe(true);
        if (task.clientId) expect(clients.has(task.clientId)).toBe(true);
        // A project always belongs to the task's own client.
        if (task.projectId) expect(projects.get(task.projectId)).toBe(task.clientId);
      }
    }
  });

  it("has 20 people: one Admin, the managers and the members", () => {
    const roles = main.memberships.map((m) => m.role);
    expect(roles.filter((r) => r === "ADMIN")).toHaveLength(1);
    expect(roles.filter((r) => r === "MANAGER")).toHaveLength(PERF_SEED.main.managers);
    expect(new Set(main.tasks.map((t) => t.ownerId)).size).toBe(20);
  });

  it("spreads tasks over every client and most projects", () => {
    expect(new Set(main.tasks.map((t) => t.clientId).filter(Boolean)).size).toBe(50);
    expect(new Set(main.tasks.map((t) => t.projectId).filter(Boolean)).size).toBeGreaterThan(140);
    expect(main.tasks.some((t) => t.clientId === null)).toBe(true);
  });
});

describe("perf seed distribution", () => {
  const count = (test: (t: (typeof main.tasks)[number]) => boolean) =>
    main.tasks.filter(test).length;

  it("mixes statuses by the claimed weights", () => {
    const total = STATUS_MIX.reduce((sum, s) => sum + s.weight, 0);
    for (const status of STATUS_MIX) {
      const found = share(count((t) => t.status === status.name), 5000);
      expect(Math.abs(found - status.weight / total)).toBeLessThan(0.03);
    }
  });

  it("uses every priority, mostly Medium", () => {
    const by = (p: string) => count((t) => t.priority === p);
    for (const p of ["LOW", "MEDIUM", "HIGH", "URGENT"]) expect(by(p)).toBeGreaterThan(200);
    expect(by("MEDIUM")).toBeGreaterThan(by("HIGH"));
  });

  it("has overdue, undated and upcoming due dates", () => {
    const open = (t: (typeof main.tasks)[number]) =>
      t.status !== "Completed" && t.status !== "Parked";
    const overdue = count((t) => open(t) && !!t.dueDate && t.dueDate.getTime() < today);
    expect(overdue).toBeGreaterThan(300);
    expect(count((t) => t.dueDate === null)).toBeGreaterThan(300);
    expect(count((t) => !!t.dueDate && t.dueDate.getTime() >= today)).toBeGreaterThan(1000);
  });

  it("has tasks in review for more than 72 hours and tasks not updated for 7 days", () => {
    const old = count(
      (t) => t.status === "Under review" && NOW.getTime() - t.statusChangedAt.getTime() > 72 * HOUR,
    );
    const fresh = count(
      (t) => t.status === "Under review" && NOW.getTime() - t.statusChangedAt.getTime() <= 72 * HOUR,
    );
    expect(old).toBeGreaterThan(10);
    expect(fresh).toBeGreaterThan(10);
    const stale = count((t) => NOW.getTime() - t.updatedAt.getTime() > 7 * 24 * HOUR);
    expect(share(stale, 5000)).toBeGreaterThan(0.1);
    expect(share(stale, 5000)).toBeLessThan(0.25);
    expect(count((t) => t.statusChangedAt.getTime() > NOW.getTime())).toBe(0);
    expect(count((t) => t.updatedAt.getTime() > NOW.getTime())).toBe(0);
  });

  it("keeps each task's approval state equal to its latest approval", () => {
    const byTask = new Map(main.approvals.map((a) => [a.taskId, a.status]));
    for (const task of main.tasks) {
      expect(task.approvalState).toBe(byTask.get(task.id) ?? "NONE");
    }
    const states = main.approvals.map((a) => a.status);
    expect(states.filter((s) => s === "PENDING").length).toBeGreaterThan(20);
    expect(states.filter((s) => s === "APPROVED").length).toBeGreaterThan(20);
    expect(states.filter((s) => s === "CHANGES_REQUESTED").length).toBeGreaterThan(0);
    for (const a of main.approvals) {
      expect(a.decidedAt === null).toBe(a.status === "PENDING");
    }
  });

  it("is the same spread every time", () => {
    const again = planPerfSeed(NOW).main;
    const summary = (plan: typeof main) =>
      plan.tasks.map((t) => `${t.status}|${t.priority}|${t.dueDate?.getTime()}`).join();
    expect(summary(again)).toBe(summary(main));
  });
});

describe("median", () => {
  it("takes the middle of an odd count and the mean of an even one", () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([9])).toBe(9);
  });

  it("refuses nothing", () => {
    expect(() => median([])).toThrow();
  });
});
