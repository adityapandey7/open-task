import { describe, expect, it } from "vitest";
import { consentMoment } from "../../src/lib/profile";
import {
  E164,
  formatPhone,
  parsePhone,
  phoneError,
  PHONE_ERROR,
} from "../../src/lib/phone";

describe("parsePhone", () => {
  it.each([
    ["9876543210", "+919876543210"],
    ["98765 43210", "+919876543210"],
    ["98765-43210", "+919876543210"],
    [" 98765 43210 ", "+919876543210"],
    ["(98765) 43210", "+919876543210"],
    ["+91 98765 43210", "+919876543210"],
    ["+44 20 7946 0958", "+442079460958"],
    ["+971 50 123 4567", "+971501234567"],
    ["+1 (415) 555-0132", "+14155550132"],
    ["+123456789012345", "+123456789012345"],
    // Full-width digits are read as the digits they are.
    ["９８７６５４３２１０", "+919876543210"],
  ])("reads %j as %s", (typed, stored) => {
    expect(parsePhone(typed)).toEqual({ status: "ok", phone: stored });
  });

  it.each(["", "   ", "\n"])("treats %j as no number", (typed) => {
    expect(parsePhone(typed)).toEqual({ status: "empty" });
  });

  it.each([
    "98765 4321", // nine digits
    "98765 432101", // eleven digits, no +
    "919876543210", // a country code without +
    "+0 98765 43210", // country codes do not start with 0
    "+1234567", // too short
    "+1234567890123456", // sixteen digits
    "+91 98765 4321a",
    "+",
    "++919876543210",
    "98765+43210",
    "abc",
    "tel:+919876543210",
    "+91\0 98765 43210",
  ])("rejects %j", (typed) => {
    expect(parsePhone(typed)).toEqual({ status: "invalid" });
    expect(phoneError(typed)).toBe(PHONE_ERROR);
  });

  it.each([undefined, null, 9876543210, {}, [], true])(
    "rejects a value that is not text: %j",
    (typed) => {
      expect(parsePhone(typed)).toEqual({ status: "invalid" });
    },
  );

  it("has no error for an empty box or a good number", () => {
    expect(phoneError("")).toBeNull();
    expect(phoneError("98765 43210")).toBeNull();
  });

  it("only ever returns something the database would accept", () => {
    for (const typed of ["9876543210", "+44 20 7946 0958", "+971501234567"]) {
      const result = parsePhone(typed);
      expect(result.status === "ok" && E164.test(result.phone)).toBe(true);
    }
  });
});

describe("formatPhone", () => {
  it.each([
    ["+919876543210", "+91 98765 43210"],
    ["+971501234567", "+971 501 234 567"],
    ["+442079460958", "+44 207 946 0958"],
    ["+14155550132", "+1 415 555 0132"],
  ])("shows %s as %s", (stored, shown) => {
    expect(formatPhone(stored)).toBe(shown);
  });

  it("shows what it cannot read as it is", () => {
    expect(formatPhone("98765")).toBe("98765");
  });

  it("reads back as the same number", () => {
    for (const stored of ["+919876543210", "+971501234567", "+442079460958"]) {
      expect(parsePhone(formatPhone(stored))).toEqual({
        status: "ok",
        phone: stored,
      });
    }
  });
});

describe("consentMoment", () => {
  it("words a time in the workspace's zone", () => {
    // 10:42 UTC is 4:12 pm in India.
    expect(consentMoment(new Date("2026-12-08T10:42:00Z"))).toBe(
      "Tue 8 Dec 2026, 4:12 pm",
    );
    expect(consentMoment(new Date("2026-12-10T05:35:00Z"))).toBe(
      "Thu 10 Dec 2026, 11:05 am",
    );
  });
});
