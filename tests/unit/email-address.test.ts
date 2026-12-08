import { describe, expect, it } from "vitest";
import { emailError, normalizeEmail } from "../../src/lib/email-address";

describe("emailError", () => {
  it.each(["", "   "])("asks for an address when given %j", (value) => {
    expect(emailError(value)).toBe("Enter your email address.");
  });

  it.each([
    "priya@brightlane",
    "priya",
    "@brightlane.in",
    "priya@@brightlane.in",
    "priya @brightlane.in",
    "a@brightlane.in,b@evil.test",
    '"a@evil.test"@brightlane.in',
    "priya@brightlane.",
    "pri\0ya@brightlane.in",
    `${"x".repeat(250)}@a.in`,
  ])("rejects %j", (value) => {
    expect(emailError(value)).toBe(
      "Enter a full email address, like you@company.com.",
    );
  });

  it("accepts an ordinary address", () => {
    expect(emailError(" Priya@Brightlane.IN ")).toBeNull();
    expect(normalizeEmail(" Priya@Brightlane.IN ")).toBe("priya@brightlane.in");
  });
});
