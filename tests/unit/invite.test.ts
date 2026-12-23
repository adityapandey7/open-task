import { describe, expect, it } from "vitest";
import { toRows } from "../../src/app/(app)/people/rows";
import {
  inviteEmailError,
  isInviteRole,
  isTeamRole,
  withArticle,
} from "../../src/lib/invite";
import { checkPersonName } from "../../src/lib/sign-up";

describe("what can be offered", () => {
  it("invites as Manager, Member or Guest only", () => {
    expect(["MANAGER", "MEMBER", "GUEST"].every(isInviteRole)).toBe(true);
    expect(["ADMIN", "CLIENT", "", undefined].some(isInviteRole)).toBe(false);
    expect(isTeamRole("ADMIN")).toBe(true);
    expect(isTeamRole("CLIENT")).toBe(false);
  });

  it("words the address errors", () => {
    expect(inviteEmailError("  ")).toBe("Enter an email address.");
    expect(inviteEmailError("a@b")).toBe(
      "Enter a full email address, like name@company.com.",
    );
    expect(inviteEmailError(" A@B.Co ")).toBeNull();
  });

  it("picks the article and checks the name", () => {
    expect(withArticle("Admin")).toBe("an Admin");
    expect(withArticle("Member")).toBe("a Member");
    expect(checkPersonName("  Rohan ")).toEqual({
      status: "ok",
      name: "Rohan",
    });
    expect(checkPersonName("")).toEqual({
      status: "invalid",
      error: "Enter your name.",
    });
    expect(checkPersonName(null)).toEqual({ status: "malformed" });
  });
});

describe("the People rows", () => {
  const at = (day: number) => new Date(Date.UTC(2026, 11, day, 12));
  const invitation = (created: number, expires: number) => ({
    id: String(created),
    email: "r@example.test",
    role: "MEMBER" as const,
    createdAt: at(created),
    expires: at(expires),
    emailFailed: false,
  });

  it("words invitation dates and separates the deactivated", () => {
    const person = {
      role: "MEMBER" as const,
      email: "n@example.test",
      name: null,
      erased: false,
      pending: null,
    };
    // 04:42 UTC is 10:12 in India (S142).
    const pending = {
      membershipId: "1",
      email: "new@example.test",
      expires: new Date("2026-12-10T04:42:00Z"),
      emailFailed: false,
    };
    const rows = toRows(
      {
        invitations: [
          invitation(9, 16),
          invitation(8, 15),
          invitation(1, 8),
        ],
        people: [
          { ...person, id: "1", deactivatedAt: null, pending },
          { ...person, id: "2", name: "Vikram", deactivatedAt: at(2) },
          { ...person, id: "3", name: "Neha", deactivatedAt: at(9), erased: true },
        ],
      },
      at(9),
    );

    expect(rows.invitations.map((row) => row.when)).toEqual([
      "Invited today. Expires 16 Dec.",
      "Invited 8 Dec. Expires 15 Dec.",
      "Invited 1 Dec. Expired 8 Dec.",
    ]);
    expect(rows.active).toMatchObject([
      {
        id: "1",
        name: "n@example.test",
        pending: { email: "new@example.test", until: "Thu 10 Dec 2026, 10:12 am", failed: false },
      },
    ]);
    expect(rows.deactivated).toMatchObject([
      { id: "2", name: "Vikram", deactivated: "2 Dec", erased: false, pending: null },
      { id: "3", deactivated: "today", erased: true },
    ]);
  });

  it("takes today, and every day, from the workspace's clock (S106)", () => {
    // 02:00 on 9 Dec in India; still 8 Dec in UTC.
    const late = new Date("2026-12-08T20:30:00Z");
    const person = { id: "1", role: "MEMBER" as const, email: "n@example.test", name: "Neha", erased: false, pending: null };
    const list = (deactivatedAt: Date) => ({
      invitations: [
        { ...invitation(1, 1), createdAt: late, expires: new Date("2026-12-15T20:30:00Z") },
      ],
      people: [{ ...person, deactivatedAt }],
    });
    // Read the same local morning, when UTC has moved on to 9 Dec as well.
    const today = toRows(list(late), new Date("2026-12-09T05:00:00Z"));
    expect(today.invitations[0].when).toBe("Invited today. Expires 16 Dec.");
    expect(today.deactivated[0].deactivated).toBe("today");
    // 8 Dec, 23:59 in India is the same UTC date as `late`, but was yesterday.
    const before = toRows(list(new Date("2026-12-08T18:29:00Z")), late);
    expect(before.deactivated[0].deactivated).toBe("8 Dec");
    const nextDay = toRows(list(late), new Date("2026-12-10T05:00:00Z"));
    expect(nextDay.invitations[0].when).toBe("Invited 9 Dec. Expires 16 Dec.");
  });
});
