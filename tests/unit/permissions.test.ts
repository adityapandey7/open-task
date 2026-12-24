import { describe, expect, it } from "vitest";
import { $Enums } from "../../src/generated/prisma/client";
import {
  ACTIONS,
  assertCan,
  can,
  ForbiddenError,
  ROLES,
  scopeFor,
  type Action,
  type Facts,
  type Role,
} from "../../src/server/policy/permissions";

// Transcribed from the role table in the E01 epic and the plan's S06 notes, not
// from the implementation. Columns: Admin, Manager, Member, Client, Guest.
//   A = any record      C = assigned clients only      O = task owner only
//   S = own company and shared      K = own company    - = never
const EXPECTED: [Action, string][] = [
  // See clients/projects/tasks
  ["client.view", "A C O S -"],
  // Who may change them: the E02 delegated decisions
  ["client.manage", "A - - - -"],
  ["project.view", "A C O S -"],
  ["project.manage", "A C - - -"],
  ["task.view", "A C W S W"],
  // Create/assign tasks (client requests are V2)
  ["task.create", "A C O - -"],
  ["task.assign", "A C O - -"],
  // Title, description, priority, visibility: the E02 delegated decisions
  ["task.editDetails", "A C - - -"],
  // Edit status/dates
  ["task.editStatus", "A C O - O"],
  ["task.editDates", "A C O - O"],
  // Checklist items (E08 S63): the same scope as the dates
  ["checklist.edit", "A C O - O"],
  // Subtasks (E08 S64): add and edit them where the task can be edited
  ["subtask.edit", "A C O - -"],
  // Recurring rules (E08 S65): Admin and the client's Manager only
  ["recurrence.manage", "A C - - -"],
  // Custom field definitions (E08 S68): Admin only
  ["customfield.manage", "A - - - -"],
  // Custom field values (E08 S69): whoever can edit the task
  ["customvalue.edit", "A C O - O"],
  // Watchers, tags, history and posting: the E02 delegated decisions
  ["task.editWatchersTags", "A C - - -"],
  ["task.viewHistory", "A C W - -"],
  // Attach, replace, remove: a Guest who owns the task may too
  ["task.editDeliverable", "A C O - O"],
  // A client user may comment on their company's shared tasks (S33).
  ["comment.post", "A C W S -"],
  // Approve/request changes
  ["approval.decide", "A C - S -"],
  // Send to the client, withdraw the request: an Admin or an assigned Manager,
  // owner or not (S35)
  ["approval.send", "A C - - -"],
  // See internal comments
  ["comment.viewInternal", "A C W - -"],
  // Manage users/settings
  ["users.manage", "A - - - -"],
  ["settings.manage", "A - - - -"],
  // Applying an industry template (E09 S70): Admin only
  ["template.apply", "A - - - -"],
  // Importing tasks from a file (E09 S74): Admin, and a Manager for assigned clients
  ["import.manage", "A C - - -"],
  // Exporting a view to CSV or Excel (E09 S78): Admin, and a Manager for assigned clients
  ["export.manage", "A C - - -"],
  // Forwarding addresses and allowed senders (E10 S80): Admin only
  ["capture.manage", "A - - - -"],
  // Exporting everything in the workspace and downloading it (E11 S91): Admin only
  ["workspaceExport.manage", "A - - - -"],
  // Access copy and erasure of one person's data (E11 S93): Admin only
  ["dataRequest.access", "A - - - -"],
  ["dataRequest.erase", "A - - - -"],
  // Asking for the deletion of the workspace and cancelling it (E11 S146): Admin only
  ["workspace.delete", "A - - - -"],
  // Invite client users
  ["clientUser.invite", "A C - K -"],
  // Deactivate and reactivate them, resend and cancel their invitations (S30)
  ["clientUser.manage", "A C - - -"],
  // The workspace dashboard: Admin, and a Manager for assigned clients (S47)
  ["dashboard.view", "A C - - -"],
];

const COLUMNS: Role[] = ["ADMIN", "MANAGER", "MEMBER", "CLIENT", "GUEST"];
const FACT_NAMES = [
  "inAssignedClient",
  "isTaskOwner",
  "isWatcher",
  "ownCompany",
  "sharedWithClient",
] as const;
const NEEDS: Record<string, readonly (typeof FACT_NAMES)[number][] | null> = {
  A: [],
  C: ["inAssignedClient"],
  O: ["isTaskOwner"],
  S: ["ownCompany", "sharedWithClient"],
  K: ["ownCompany"],
  // Owner or watcher: handled below, as either is enough.
  W: ["isTaskOwner", "isWatcher"],
  "-": null,
};

// All 32 combinations of the five facts.
const COMBINATIONS: Facts[] = Array.from({ length: 32 }, (_, bits) =>
  Object.fromEntries(
    FACT_NAMES.map((name, i) => [name, Boolean(bits & (1 << i))]),
  ),
);

const cases = EXPECTED.flatMap(([action, row]) =>
  row.split(" ").map((code, i) => ({ role: COLUMNS[i], action, code })),
);

describe("permission matrix", () => {
  it("covers every role and action", () => {
    expect([...ROLES]).toEqual(COLUMNS);
    expect(EXPECTED.map(([action]) => action)).toEqual([...ACTIONS]);
    expect(cases).toHaveLength(175);
  });

  it("uses the same roles as the database", () => {
    expect([...ROLES].sort()).toEqual(Object.values($Enums.Role).sort());
  });

  it.each(cases)("$role $action is $code", ({ role, action, code }) => {
    const needs = NEEDS[code];
    for (const facts of COMBINATIONS) {
      const expected =
        needs !== null &&
        (code === "W"
          ? needs.some((name) => facts[name])
          : needs.every((name) => facts[name]));
      expect(can({ role }, action, facts), JSON.stringify(facts)).toBe(expected);
    }
    expect(can({ role }, action)).toBe(code === "A");
    expect(scopeFor(role, action) === "none").toBe(code === "-");
  });
});

describe("denied by default", () => {
  const everything: Facts = {
    inAssignedClient: true,
    isTaskOwner: true,
    isWatcher: true,
    ownCompany: true,
    sharedWithClient: true,
  };

  it.each(["task.delete", "", "toString", "__proto__", "constructor"])(
    "denies the unknown action %j",
    (action) => {
      for (const role of ROLES) {
        expect(scopeFor(role, action as Action)).toBe("none");
        expect(can({ role }, action as Action, everything)).toBe(false);
      }
    },
  );

  it.each(["OWNER", "admin", "toString", "__proto__", undefined, ["ADMIN"]])(
    "denies the unknown role %j",
    (role) => {
      expect(can({ role: role as Role }, "task.view", everything)).toBe(false);
    },
  );

  it("denies a missing actor", () => {
    expect(can(undefined as never, "task.view", everything)).toBe(false);
  });

  it("counts only an explicit own `true` as a fact", () => {
    const actor = { role: "GUEST" as const };
    for (const facts of [
      null,
      { isTaskOwner: "yes" },
      { isTaskOwner: 1 },
      Object.create({ isTaskOwner: true }),
    ]) {
      expect(can(actor, "task.view", facts as Facts)).toBe(false);
    }
  });

  it("throws from assertCan only when denied", () => {
    expect(() => assertCan({ role: "ADMIN" }, "users.manage")).not.toThrow();
    expect(() => assertCan({ role: "MEMBER" }, "users.manage")).toThrow(
      ForbiddenError,
    );
  });
});
