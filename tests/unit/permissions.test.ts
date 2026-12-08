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
  ["project.view", "A C O S -"],
  ["task.view", "A C O S O"],
  // Create/assign tasks (client requests are V2)
  ["task.create", "A C O - -"],
  ["task.assign", "A C O - -"],
  // Edit status/dates
  ["task.editStatus", "A C O - O"],
  ["task.editDates", "A C O - O"],
  // Approve/request changes
  ["approval.decide", "A C - S -"],
  // See internal comments
  ["comment.viewInternal", "A C O - -"],
  // Manage users/settings
  ["users.manage", "A - - - -"],
  ["settings.manage", "A - - - -"],
  // Invite client users
  ["clientUser.invite", "A C - K -"],
];

const COLUMNS: Role[] = ["ADMIN", "MANAGER", "MEMBER", "CLIENT", "GUEST"];
const FACT_NAMES = [
  "inAssignedClient",
  "isTaskOwner",
  "ownCompany",
  "sharedWithClient",
] as const;
const NEEDS: Record<string, readonly (typeof FACT_NAMES)[number][] | null> = {
  A: [],
  C: ["inAssignedClient"],
  O: ["isTaskOwner"],
  S: ["ownCompany", "sharedWithClient"],
  K: ["ownCompany"],
  "-": null,
};

// All 16 combinations of the four facts.
const COMBINATIONS: Facts[] = Array.from({ length: 16 }, (_, bits) =>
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
    expect(cases).toHaveLength(60);
  });

  it("uses the same roles as the database", () => {
    expect([...ROLES].sort()).toEqual(Object.values($Enums.Role).sort());
  });

  it.each(cases)("$role $action is $code", ({ role, action, code }) => {
    const needs = NEEDS[code];
    for (const facts of COMBINATIONS) {
      const expected = needs !== null && needs.every((name) => facts[name]);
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
