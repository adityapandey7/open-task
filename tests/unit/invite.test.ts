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
    };
    const rows = toRows(
      {
        invitations: [
          invitation(9, 16),
          invitation(8, 15),
          invitation(1, 8),
        ],
        people: [
          { ...person, id: "1", deactivatedAt: null },
          { ...person, id: "2", name: "Vikram", deactivatedAt: at(2) },
          { ...person, id: "3", name: "Neha", deactivatedAt: at(9) },
        ],
      },
      at(9),
    );

    expect(rows.invitations.map((row) => row.when)).toEqual([
      "Invited today. Expires 16 Dec.",
      "Invited 8 Dec. Expires 15 Dec.",
      "Invited 1 Dec. Expired 8 Dec.",
    ]);
    expect(rows.active).toMatchObject([{ id: "1", name: "n@example.test" }]);
    expect(rows.deactivated).toMatchObject([
      { id: "2", name: "Vikram", deactivated: "2 Dec" },
      { id: "3", deactivated: "today" },
    ]);
  });
});
