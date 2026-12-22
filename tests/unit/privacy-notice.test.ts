// E11 S92: the privacy notice's version and the one rule for who must accept it.
import { describe, expect, it } from "vitest";
import {
  changeSummary,
  DEFAULT_CHANGE,
  effectiveLabel,
  isCurrentVersion,
  needsNotice,
  noticeSections,
  PRIVACY_NOTICE_EFFECTIVE,
  PRIVACY_NOTICE_VERSION,
} from "../../src/lib/privacy-notice";

describe("needsNotice", () => {
  it("is true for someone who never accepted", () => {
    expect(needsNotice(null)).toBe(true);
    expect(needsNotice(undefined)).toBe(true);
  });

  it("is false once the version in force was accepted", () => {
    expect(needsNotice(PRIVACY_NOTICE_VERSION)).toBe(false);
  });

  it("is true again when a newer version is in force", () => {
    expect(needsNotice(1, 2)).toBe(true);
    expect(needsNotice(2, 2)).toBe(false);
    expect(needsNotice(3, 2)).toBe(false);
  });

  it.each([0, -1, 1.5, Number.NaN, Infinity, "1", {}, [], true])(
    "counts %j as never accepted",
    (value) => {
      expect(needsNotice(value as never)).toBe(true);
    },
  );
});

describe("the notice version", () => {
  it("is a positive whole number", () => {
    expect(Number.isInteger(PRIVACY_NOTICE_VERSION)).toBe(true);
    expect(PRIVACY_NOTICE_VERSION).toBeGreaterThanOrEqual(1);
  });

  it("only the version in force can be accepted", () => {
    expect(isCurrentVersion(PRIVACY_NOTICE_VERSION)).toBe(true);
    expect(isCurrentVersion(PRIVACY_NOTICE_VERSION + 1)).toBe(false);
    expect(isCurrentVersion(PRIVACY_NOTICE_VERSION - 1)).toBe(false);
    expect(isCurrentVersion("1")).toBe(false);
    expect(isCurrentVersion(null)).toBe(false);
    expect(isCurrentVersion(2, 2)).toBe(true);
  });

  it("has an effective date that reads as a day", () => {
    expect(PRIVACY_NOTICE_EFFECTIVE).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(effectiveLabel("2026-12-20")).toBe("20 Dec 2026");
    expect(effectiveLabel("2027-03-04")).toBe("4 Mar 2027");
  });

  it("says something generic when a version has no summary of changes", () => {
    expect(changeSummary(99)).toBe(DEFAULT_CHANGE);
  });
});

describe("the notice text", () => {
  it.each(["staff", "client"] as const)("has sections for %s", (audience) => {
    const sections = noticeSections(audience);
    expect(sections.length).toBeGreaterThan(0);
    for (const { heading, body } of sections) {
      expect(heading).not.toBe("");
      expect(body).not.toBe("");
    }
  });

  it("tells a portal Client nothing about staff WhatsApp reminders", () => {
    const text = noticeSections("client")
      .map((section) => section.body)
      .join(" ");
    expect(text).not.toMatch(/WhatsApp/);
  });
});
