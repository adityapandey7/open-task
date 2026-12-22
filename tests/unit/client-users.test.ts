// S30: who may invite and manage client users, and how the list is worded.
import { describe, expect, it } from "vitest";
import type { ClientUserRow } from "../../src/server/auth/client-users";
import {
  canOpen,
  navigationFor,
  PORTAL_AREAS,
  AREAS,
  type AreaId,
} from "../../src/server/policy/areas";
import {
  can,
  ROLES,
  type Role,
} from "../../src/server/policy/permissions";
import { toClientUserViews } from "../../src/app/(app)/clients/[id]/client-user-rows";

const NOW = new Date("2026-12-09T10:00:00Z");
const at = (iso: string) => new Date(`${iso}T09:00:00Z`);

describe("who may invite a client user", () => {
  const invite = (role: Role, facts = {}) =>
    can({ role }, "clientUser.invite", facts);

  it("is an Admin anywhere", () => {
    expect(invite("ADMIN")).toBe(true);
  });

  it("is a Manager for assigned clients only", () => {
    expect(invite("MANAGER", { inAssignedClient: true })).toBe(true);
    expect(invite("MANAGER", { inAssignedClient: false })).toBe(false);
    expect(invite("MANAGER")).toBe(false);
    // Owning a task, watching or sharing is no help.
    expect(
      invite("MANAGER", { isTaskOwner: true, ownCompany: true }),
    ).toBe(false);
  });

  it("is a client user for their own company only", () => {
    expect(invite("CLIENT", { ownCompany: true })).toBe(true);
    expect(invite("CLIENT", { ownCompany: false })).toBe(false);
    expect(invite("CLIENT", { inAssignedClient: true })).toBe(false);
    expect(invite("CLIENT")).toBe(false);
  });

  it("is never a Member or a Guest, whatever is claimed", () => {
    const everything = {
      inAssignedClient: true,
      ownCompany: true,
      isTaskOwner: true,
      isWatcher: true,
      sharedWithClient: true,
    };
    expect(invite("MEMBER", everything)).toBe(false);
    expect(invite("GUEST", everything)).toBe(false);
  });
});

describe("who may deactivate and reactivate them", () => {
  const manage = (role: Role, facts = {}) =>
    can({ role }, "clientUser.manage", facts);

  it("is an Admin and the Manager of that client, nobody else", () => {
    expect(manage("ADMIN")).toBe(true);
    expect(manage("MANAGER", { inAssignedClient: true })).toBe(true);
    expect(manage("MANAGER")).toBe(false);
    for (const role of ["MEMBER", "GUEST", "CLIENT"] as const) {
      expect(
        manage(role, {
          inAssignedClient: true,
          ownCompany: true,
          isTaskOwner: true,
        }),
      ).toBe(false);
    }
  });
});

describe("the staff areas and the portal", () => {
  it("opens no staff area to a client user", () => {
    for (const area of Object.keys(AREAS) as AreaId[]) {
      expect(canOpen("CLIENT", area)).toBe(false);
    }
    expect(navigationFor("CLIENT")).toEqual([]);
  });

  it("still gives every other role its areas", () => {
    for (const role of ROLES.filter((role) => role !== "CLIENT")) {
      expect(canOpen(role, "home")).toBe(true);
    }
  });

  it("has only Home, Projects, Approvals and Activity in the portal", () => {
    expect(PORTAL_AREAS.map((area) => area.label)).toEqual([
      "Home",
      "Projects",
      "Approvals",
      "Activity",
    ]);
    expect(PORTAL_AREAS.every((area) => area.href.startsWith("/portal"))).toBe(
      true,
    );
  });
});

describe("the list of client users, worded", () => {
  const rows: ClientUserRow[] = [
    {
      kind: "active",
      id: "m1",
      name: "Anita Rao",
      email: "anita@acme.example",
      joinedAt: at("2026-11-03"),
    },
    {
      kind: "invited",
      id: "i1",
      email: "sana@acme.example",
      invitedAt: at("2026-12-09"),
      expires: at("2026-12-16"),
      expired: false,
      emailFailed: false,
    },
    {
      kind: "invited",
      id: "i2",
      email: "mohit@acme.example",
      invitedAt: at("2026-12-01"),
      expires: at("2026-12-08"),
      expired: true,
      emailFailed: true,
    },
    {
      kind: "deactivated",
      id: "m2",
      name: "Dev Shah",
      email: "dev@acme.example",
      deactivatedAt: at("2026-12-02"),
      erased: false,
    },
    {
      kind: "deactivated",
      id: "m3",
      name: "Karan Malhotra",
      email: "karan@acme.example",
      deactivatedAt: at("2026-12-09"),
      erased: true,
    },
  ];

  it("words each kind of row as the mockup does", () => {
    const views = toClientUserViews(rows, NOW);
    expect(views.map((view) => view.when)).toEqual([
      "Joined 3 Nov",
      "Invited today. Expires 16 Dec.",
      "Invited 1 Dec.",
      "Deactivated 2 Dec",
      "Deactivated today",
    ]);
    expect(views.map((view) => "erased" in view && view.erased)).toEqual([
      false, false, false, false, true,
    ]);
    expect(views[1]).toMatchObject({ expired: null, emailFailed: false });
    expect(views[2]).toMatchObject({
      expired: "Invitation expired 8 Dec",
      emailFailed: true,
    });
  });

  it("takes today, and every day, from the workspace's clock (S106)", () => {
    // 02:00 on 9 Dec in India; still 8 Dec in UTC.
    const late = new Date("2026-12-08T20:30:00Z");
    const [joined, invited, expired, gone] = rows;
    const words = (now: string) =>
      toClientUserViews(
        [
          { ...joined, joinedAt: late } as ClientUserRow,
          { ...invited, invitedAt: late, expires: new Date("2026-12-15T20:30:00Z") } as ClientUserRow,
          { ...expired, invitedAt: late, expires: late } as ClientUserRow,
          { ...gone, deactivatedAt: new Date("2026-12-08T18:29:00Z") } as ClientUserRow,
        ],
        new Date(now),
      );
    expect(words("2026-12-09T05:00:00Z").map((view) => view.when)).toEqual([
      "Joined today",
      "Invited today. Expires 16 Dec.",
      "Invited today.",
      "Deactivated 8 Dec",
    ]);
    expect(words("2026-12-10T05:00:00Z").map((view) => view.when)).toEqual([
      "Joined 9 Dec",
      "Invited 9 Dec. Expires 16 Dec.",
      "Invited 9 Dec.",
      "Deactivated 8 Dec",
    ]);
    expect(words("2026-12-10T05:00:00Z")[2]).toMatchObject({
      expired: "Invitation expired 9 Dec",
    });
  });

  it("carries only what is shown", () => {
    for (const view of toClientUserViews(rows, NOW)) {
      expect(Object.keys(view).sort()).toEqual(
        view.kind === "invited"
          ? ["emailFailed", "email", "expired", "id", "kind", "when"].sort()
          : ["email", "erased", "id", "kind", "name", "when"],
      );
    }
  });
});
