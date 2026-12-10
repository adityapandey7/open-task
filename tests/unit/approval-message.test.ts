// S42: the words of the request message, and when its reminder is due. The
// message is built only from the facts a client may see; these tests pin that
// and the shape of the link.
import { describe, expect, it } from "vitest";
import {
  APPROVAL_REMINDER_AFTER_HOURS,
  APPROVAL_REMINDER_JOB,
  approvalReminderKey,
  approvalReminderRunAt,
  approvalRequestEmail,
  approvalRequestWhatsApp,
  firstName,
  type RequestFacts,
} from "../../src/lib/approval-message";

const URL_ = `https://app.example.test/approve/${"a1".repeat(32)}`;
const facts: RequestFacts = {
  agency: "Brightlane Studio",
  recipientName: "Anita Rao",
  company: "Acme Retail",
  taskTitle: "Homepage design, round 2",
  version: 3,
  url: URL_,
};

describe("approvalRequestEmail", () => {
  it("names the agency and the task in the subject, and greets by first name", () => {
    const { subject, body } = approvalRequestEmail(facts);
    expect(subject).toBe("Brightlane Studio needs your approval: Homepage design, round 2");
    expect(body.split("\n")[0]).toBe("Hi Anita,");
    expect(body).toContain('"Homepage design, round 2" (version 3)');
  });

  it("holds the personal link on a line of its own, with the token in the path", () => {
    const { body } = approvalRequestEmail(facts);
    expect(body.split("\n")).toContain(URL_);
    expect(body).not.toContain("?token");
    expect(body).not.toMatch(/approve\/[0-9a-f]{64}\?/);
  });

  it("says how long the link works and asks not to forward it", () => {
    const { body } = approvalRequestEmail(facts);
    expect(body).toContain("This link works for 14 days");
    expect(body).toContain("withdraws the request");
    expect(body).toContain("please do not forward it");
    expect(body).toContain("Anyone who has it can decide as you");
  });

  it("holds nothing but the facts it was given", () => {
    const { subject, body } = approvalRequestEmail(facts);
    const text = `${subject}\n${body}`;
    // Exactly these words and numbers, and nothing else of the task or people.
    for (const allowed of ["Brightlane Studio", "Anita", "Acme Retail", "Homepage design, round 2"]) {
      expect(text).toContain(allowed);
    }
    for (const never of ["Rao", "@", "+91", "Internal", "owner", "priority", "due"]) {
      expect(text, never).not.toContain(never);
    }
  });

  it("cannot be made to add a header or a line to the subject", () => {
    const { subject } = approvalRequestEmail({
      ...facts,
      taskTitle: "Plan\r\nBcc: attacker@example.test\n  more",
      agency: "Bright\nlane",
    });
    expect(subject).not.toMatch(/[\r\n]/);
    expect(subject).toBe("Bright lane needs your approval: Plan Bcc: attacker@example.test more");
  });

  it("greets without a name when the person has none", () => {
    for (const name of [null, "", "   "]) {
      expect(approvalRequestEmail({ ...facts, recipientName: name }).body.split("\n")[0]).toBe("Hi,");
    }
  });
});

describe("approvalRequestWhatsApp", () => {
  it("gives the approved template its facts as text, and no number", () => {
    const params = approvalRequestWhatsApp(facts);
    expect(params).toEqual({
      agency: "Brightlane Studio",
      name: "Anita",
      task: "Homepage design, round 2",
      version: "3",
      link: URL_,
      days: "14",
    });
    for (const value of Object.values(params)) expect(typeof value).toBe("string");
  });

  it("falls back to 'there' for a nameless person", () => {
    expect(approvalRequestWhatsApp({ ...facts, recipientName: null }).name).toBe("there");
  });
});

describe("firstName", () => {
  it.each([
    ["Anita Rao", "Anita"],
    ["  Karan   Malhotra ", "Karan"],
    ["Cher", "Cher"],
    [null, null],
    ["", null],
  ])("%j -> %j", (name, expected) => {
    expect(firstName(name)).toBe(expected);
  });
});

describe("the reminder", () => {
  it("is due 48 hours after the request, a constant and not a setting", () => {
    expect(APPROVAL_REMINDER_AFTER_HOURS).toBe(48);
    const requested = new Date("2026-12-10T10:30:00Z");
    expect(approvalReminderRunAt(requested)).toEqual(new Date("2026-12-12T10:30:00Z"));
  });

  it("has one job per request", () => {
    expect(APPROVAL_REMINDER_JOB).toBe("approval.reminder");
    expect(approvalReminderKey("abc")).toBe("approval-reminder:abc");
    expect(approvalReminderKey("abc")).not.toBe(approvalReminderKey("abd"));
  });
});
