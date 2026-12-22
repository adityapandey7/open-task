// S32: the wording and ordering of the portal's People page, and who may use it.
import { describe, expect, it } from "vitest";
import {
  CANCELLED_LINE,
  expiredLine,
  invitedLine,
  joinedLine,
  NAMELESS,
  orderColleagues,
  RESENT_LINE,
  SENT_LINE,
} from "../../src/lib/portal-people";
import { can } from "../../src/server/policy/permissions";
import { PORTAL_AREAS, PORTAL_TEAM } from "../../src/server/policy/areas";

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe("the colleagues' order", () => {
  it("puts the viewer first, then names A to Z ignoring case", () => {
    const people = [
      { name: "meera Pillai", you: false, joinedAt: day("2026-11-23") },
      { name: "Rohit Bansal", you: false, joinedAt: day("2026-12-03") },
      { name: "Zoya", you: true, joinedAt: day("2026-11-03") },
      { name: "Karan Malhotra", you: false, joinedAt: day("2026-11-18") },
    ];
    expect(orderColleagues(people).map((p) => p.name)).toEqual([
      "Zoya",
      "Karan Malhotra",
      "meera Pillai",
      "Rohit Bansal",
    ]);
  });

  it("breaks a tie by who joined first, and does not change its input", () => {
    const later = { name: "Sam", you: false, joinedAt: day("2026-12-03") };
    const earlier = { name: "sam", you: false, joinedAt: day("2026-11-03") };
    const input = [later, earlier];
    expect(orderColleagues(input)).toEqual([earlier, later]);
    expect(input).toEqual([later, earlier]);
  });

  it("names a colleague with no name without showing an address", () => {
    expect(NAMELESS).toBe("A colleague");
  });
});

describe("the page's wording", () => {
  it("words the day somebody joined", () => {
    expect(joinedLine(day("2026-11-03"))).toBe("Joined Tue 3 Nov");
  });

  it("words an invitation, and an expired one", () => {
    const expires = day("2026-12-14");
    expect(invitedLine(expires, false)).toBe(
      "Invited Mon 7 Dec. Expires Mon 14 Dec.",
    );
    expect(expiredLine(expires, false)).toBeNull();
    const gone = day("2026-12-07");
    expect(invitedLine(gone, true)).toBe("Invited Mon 30 Nov.");
    expect(expiredLine(gone, true)).toBe("Invitation expired Mon 7 Dec");
  });

  it("words the workspace's day, not the UTC one (S106)", () => {
    // 02:00 on Wed 9 Dec in India; still Tue 8 Dec in UTC.
    const late = new Date("2026-12-08T20:30:00Z");
    expect(joinedLine(late)).toBe("Joined Wed 9 Dec");
    expect(invitedLine(late, false)).toBe("Invited Wed 2 Dec. Expires Wed 9 Dec.");
    expect(expiredLine(late, true)).toBe("Invitation expired Wed 9 Dec");
  });

  it("refuses a date it cannot read instead of printing nonsense", () => {
    const broken = new Date("infinity");
    expect(() => joinedLine(broken)).toThrow(RangeError);
    expect(() => invitedLine(broken, false)).toThrow(RangeError);
    expect(() => expiredLine(broken, true)).toThrow(RangeError);
  });

  it("words what happened", () => {
    expect(SENT_LINE("a@b.example")).toBe(
      "Invitation sent to a@b.example. The link works for 7 days.",
    );
    expect(RESENT_LINE("a@b.example")).toBe(
      "Invitation sent again to a@b.example. The earlier link no longer works.",
    );
    expect(CANCELLED_LINE("a@b.example")).toBe(
      "Invitation to a@b.example cancelled.",
    );
  });
});

describe("who may invite colleagues", () => {
  it("is a client user, into their own company only", () => {
    expect(can({ role: "CLIENT" }, "clientUser.invite", { ownCompany: true })).toBe(
      true,
    );
    expect(can({ role: "CLIENT" }, "clientUser.invite", {})).toBe(false);
    expect(
      can({ role: "CLIENT" }, "clientUser.invite", { ownCompany: false }),
    ).toBe(false);
  });

  it("never lets a client user manage the company's client users", () => {
    expect(
      can({ role: "CLIENT" }, "clientUser.manage", {
        ownCompany: true,
        inAssignedClient: true,
      }),
    ).toBe(false);
  });

  it("is not offered to Guests or Members, whatever they claim", () => {
    for (const role of ["GUEST", "MEMBER"] as const) {
      expect(can({ role }, "clientUser.invite", { ownCompany: true })).toBe(false);
    }
  });
});

describe("the header link", () => {
  it("is a link of its own, not a fifth tab", () => {
    expect(PORTAL_TEAM).toEqual({ href: "/portal/people", label: "Your team" });
    expect(PORTAL_AREAS.map((area) => area.label)).toEqual([
      "Home",
      "Projects",
      "Approvals",
      "Activity",
    ]);
  });
});
