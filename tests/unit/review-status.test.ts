// S27: status roles, who may change a status and decide a review, and how the
// history words a review.
import { describe, expect, it } from "vitest";
import {
  removalBlock,
  roleNote,
  ROLE_DUTIES,
  type StatusRole,
} from "../../src/lib/status";
import { can, type Facts } from "../../src/server/policy/permissions";
import { returnStatus } from "../../src/server/work/client-approval";
import { describe as words } from "../../src/server/work/history";
import { DEFAULT_STATUSES, statusWithRole } from "../../src/server/work/statuses";
import type { ActivityRecord, StatusRecord } from "../../src/server/data";

const statuses = (
  list: ([string, StatusRecord["category"]] | [string, StatusRecord["category"], StatusRole])[],
): StatusRecord[] =>
  list.map(([name, category, role], index) => ({
    id: name,
    name,
    category,
    role: role ?? null,
    position: index + 1,
  }));

describe("the CHANGES status role", () => {
  it("is on the default Changes requested status", () => {
    expect(
      DEFAULT_STATUSES.find((s) => s.role === "CHANGES")?.name,
    ).toBe("Changes requested");
  });

  it("is found by role, never by name", () => {
    const list = statuses([
      ["Changes requested", "WAITING"],
      ["Back to you", "WAITING", "CHANGES"],
    ]);
    expect(statusWithRole(list, "CHANGES")?.name).toBe("Back to you");
    expect(statusWithRole(list, "REVIEW")).toBeNull();
  });

  it("keeps a status that is the last one with a role from being removed", () => {
    const list = statuses([
      ["Waiting", "WAITING"],
      ["Back to you", "WAITING", "CHANGES"],
      ["Sign-off", "ACTIVE", "REVIEW"],
      ["Doing", "ACTIVE"],
    ]);
    expect(removalBlock(list, "Back to you")).toBe("last-with-role");
    expect(removalBlock(list, "Sign-off")).toBe("last-with-role");
    expect(removalBlock(list, "Waiting")).toBeNull();
    const two = [...list, ...statuses([["Another", "WAITING", "CHANGES"]])];
    expect(removalBlock(two, "Back to you")).toBeNull();
  });

  it("says what each role is for", () => {
    expect(roleNote("REVIEW")).toBe("The status tasks are sent to for review.");
    expect(roleNote("CHANGES")).toBe(
      "The status tasks move to when changes are requested.",
    );
    expect(ROLE_DUTIES.CHANGES).toContain("changes are requested");
  });
});

describe("the CLIENT_REVIEW status role (S35)", () => {
  it("is on the default Waiting for client status, which is in the Waiting category", () => {
    const found = DEFAULT_STATUSES.find((s) => s.role === "CLIENT_REVIEW");
    expect(found).toMatchObject({ name: "Waiting for client", category: "WAITING" });
  });

  it("is found by role, never by name, and says what it is for", () => {
    const list = statuses([
      ["Waiting for client", "WAITING"],
      ["With the client", "WAITING", "CLIENT_REVIEW"],
    ]);
    expect(statusWithRole(list, "CLIENT_REVIEW")?.name).toBe("With the client");
    expect(roleNote("CLIENT_REVIEW")).toBe(
      "The status tasks move to while the client decides.",
    );
  });

  it("keeps the last status with the role from being removed", () => {
    const list = statuses([
      ["Doing", "ACTIVE"],
      ["Waiting", "WAITING"],
      ["With the client", "WAITING", "CLIENT_REVIEW"],
    ]);
    expect(removalBlock(list, "With the client")).toBe("last-with-role");
    expect(removalBlock(list, "Waiting")).toBeNull();
    const two = [...list, ...statuses([["Also", "WAITING", "CLIENT_REVIEW"]])];
    expect(removalBlock(two, "With the client")).toBeNull();
  });
});

describe("where withdrawing a request puts the task back (S35)", () => {
  const list = statuses([
    ["Not started", "NOT_STARTED"],
    ["In progress", "ACTIVE"],
    ["Waiting for client", "WAITING", "CLIENT_REVIEW"],
    ["Completed", "DONE"],
  ]);

  it("is the status it had before sending", () => {
    expect(returnStatus(list, "Not started")?.name).toBe("Not started");
  });

  it("is the first active status when that one is gone or is the client-review status", () => {
    expect(returnStatus(list, "gone")?.name).toBe("In progress");
    expect(returnStatus(list, null)?.name).toBe("In progress");
    expect(returnStatus(list, "Waiting for client")?.name).toBe("In progress");
  });

  it("is the first other status when nothing is active", () => {
    const bare = statuses([
      ["Waiting for client", "WAITING", "CLIENT_REVIEW"],
      ["Completed", "DONE"],
    ]);
    expect(returnStatus(bare, null)?.name).toBe("Completed");
    expect(
      returnStatus(statuses([["Waiting for client", "WAITING", "CLIENT_REVIEW"]]), null),
    ).toBeNull();
  });
});

describe("history wording for sending to the client (S35)", () => {
  const entry = (newValue: string): ActivityRecord => ({
    id: "1",
    entityType: "task",
    entityId: "t",
    actorId: "a",
    source: "APP",
    field: "approval",
    oldValue: null,
    newValue,
    createdAt: new Date("2026-12-10T10:42:00Z"),
  });

  it("says what was done and to which version", () => {
    expect(words(entry("sent:3"), () => "x")).toEqual([
      "sent this task to the client for approval (version 3)",
    ]);
    expect(words(entry("withdrawn:3"), () => "x")).toEqual([
      "withdrew the approval request (version 3)",
    ]);
  });

  it("leaves out an unknown version", () => {
    expect(words(entry("withdrawn:0"), () => "x")).toEqual([
      "withdrew the approval request",
    ]);
  });
});

describe("who may change a status and decide a review", () => {
  const owner: Facts = { isTaskOwner: true };
  const managed: Facts = { inAssignedClient: true };

  it("lets the owner, an Admin and the client's Manager change the status", () => {
    expect(can({ role: "MEMBER" }, "task.editStatus", owner)).toBe(true);
    expect(can({ role: "GUEST" }, "task.editStatus", owner)).toBe(true);
    expect(can({ role: "ADMIN" }, "task.editStatus", {})).toBe(true);
    expect(can({ role: "MANAGER" }, "task.editStatus", managed)).toBe(true);
  });

  it("keeps everyone else from changing it", () => {
    expect(can({ role: "MEMBER" }, "task.editStatus", {})).toBe(false);
    expect(
      can({ role: "MEMBER" }, "task.editStatus", { isWatcher: true }),
    ).toBe(false);
    expect(can({ role: "GUEST" }, "task.editStatus", managed)).toBe(false);
    expect(can({ role: "MANAGER" }, "task.editStatus", owner)).toBe(false);
    expect(can({ role: "CLIENT" }, "task.editStatus", owner)).toBe(false);
  });

  it("lets an Admin and a Manager of the client decide, and nobody else", () => {
    expect(can({ role: "ADMIN" }, "approval.decide", {})).toBe(true);
    expect(can({ role: "MANAGER" }, "approval.decide", managed)).toBe(true);
    expect(can({ role: "MANAGER" }, "approval.decide", {})).toBe(false);
    for (const role of ["MEMBER", "GUEST"] as const) {
      expect(can({ role }, "approval.decide", { ...owner, ...managed })).toBe(
        false,
      );
    }
  });
});

describe("history wording", () => {
  const entry = (newValue: string): ActivityRecord => ({
    id: "1",
    entityType: "task",
    entityId: "t",
    actorId: "m",
    source: "APP",
    field: "review",
    oldValue: null,
    newValue,
    createdAt: new Date(),
  });
  const name = () => "Someone";

  it("words sending, approving and requesting changes", () => {
    expect(words(entry("sent"), name)).toEqual(["sent this for review"]);
    expect(words(entry("approved"), name)).toEqual(["approved the review"]);
    expect(words(entry("changes"), name)).toEqual(["requested changes"]);
  });
});
