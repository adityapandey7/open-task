// The words of the emails about a new address, and what the forms accept (S142).
import { describe, expect, it } from "vitest";
import {
  addressInUseEmail,
  addressWarningEmail,
  checkNewAddress,
  confirmAddressEmail,
  EMAIL_CHANGE_SUBJECTS,
} from "../../src/lib/email-change";

const own = { businessName: "Brightside Studio", byAdmin: false };
const admin = { ...own, byAdmin: true };
const LINK = "https://app.example.test/confirm-email?token=abc";

describe("a new address", () => {
  it("is kept as it would be stored", () => {
    expect(checkNewAddress("  Neha.Iyer@Example.TEST ")).toEqual({
      status: "ok",
      email: "neha.iyer@example.test",
    });
  });

  it("is refused with the reason when it cannot be one", () => {
    const full = "Enter a full email address, like you@company.com.";
    expect(checkNewAddress("")).toEqual({ status: "invalid", error: "Enter your email address." });
    for (const typed of ["neha", "neha@example", "a@b.test, c@d.test", `${"n".repeat(250)}@b.test`]) {
      expect(checkNewAddress(typed), typed).toEqual({ status: "invalid", error: full });
    }
    for (const typed of [undefined, null, 4, {}, ["a@b.test"]]) {
      expect(checkNewAddress(typed).status).toBe("invalid");
    }
  });
});

describe("the emails", () => {
  it("to the new address hold the link on a line of its own, and say who asked", () => {
    const mine = confirmAddressEmail(own, LINK).body;
    expect(mine.split("\n")).toContain(LINK);
    expect(mine).toContain("Someone, probably you, wants to sign in to Brightside Studio");
    expect(mine).toContain("expires in 24 hours");
    expect(confirmAddressEmail(admin, LINK).body).toContain(
      "An Admin of Brightside Studio entered this email address",
    );
  });

  it("to an address in use hold no link", () => {
    for (const asked of [own, admin]) {
      expect(addressInUseEmail(asked).body).not.toMatch(/https?:/);
      expect(addressInUseEmail(asked).body).toContain("nothing was changed");
    }
  });

  it("to the old address say how to stop it", () => {
    const { subject, body } = addressWarningEmail(own, "https://app.example.test/sign-in");
    expect(body).toContain("choose Keep my old address");
    expect(body).toContain("https://app.example.test/sign-in");
    expect(addressWarningEmail(admin, "x").body).toContain("An Admin of Brightside Studio asked");
    // An erasure removes the other two by their subject; this one by its address.
    expect(EMAIL_CHANGE_SUBJECTS).not.toContain(subject);
  });
});
