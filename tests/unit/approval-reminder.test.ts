// S46: the words of the reminder, the manager alert and the History rows, and
// when the one reminder is due. Pure; the handler itself is in the integration
// tests. A client message holds only the facts it was given, and an alert holds
// no link at all.
import { describe, expect, it } from "vitest";
import {
  APPROVAL_REMINDER_AFTER_HOURS,
  approvalReminderKey,
  approvalReminderRunAt,
} from "../../src/lib/approval-message";
import {
  alertEmail,
  ALERT_FIELD,
  askedOn,
  describeReminder,
  isReminderFailure,
  joinNames,
  REMINDER_FIELD,
  reminderEmail,
  reminderWhatsApp,
  weekdayTime,
  type AlertFacts,
  type ReminderFacts,
  type Words,
} from "../../src/lib/approval-reminder";

const URL_ = `https://app.example.test/approve/${"b2".repeat(32)}`;
const ASKED = new Date("2026-12-09T05:00:00Z");
const facts: ReminderFacts = {
  agency: "Brightlane Studio",
  recipientName: "Anita Rao",
  company: "Acme Retail",
  taskKey: "T-48",
  taskTitle: "Homepage redesign round 2",
  version: 3,
  file: "homepage-round2-v3.pdf",
  askedAt: ASKED,
  expiresAt: new Date("2026-12-23T05:00:00Z"),
  url: URL_,
};
const alertFacts: AlertFacts = {
  recipientName: "Rahul Verma",
  company: "Acme Retail",
  taskKey: "T-48",
  taskTitle: "Homepage redesign round 2",
  version: 3,
  file: "homepage-round2-v3.pdf",
  askedAt: ASKED,
  requestedBy: "Arjun Mehta",
  remindedAt: new Date("2026-12-11T05:00:00Z"),
  reminded: ["Anita Rao", "Karan Malhotra", "Meera Pillai"],
  taskUrl: "https://app.example.test/tasks/T-48",
  toAdmin: false,
};

const text = (words: Words | null) =>
  (words ?? []).map((w) => (typeof w === "string" ? w : w.strong)).join("");

describe("when the one reminder is due", () => {
  it("is 48 hours after the request, a constant and not a setting", () => {
    expect(APPROVAL_REMINDER_AFTER_HOURS).toBe(48);
    expect(approvalReminderRunAt(ASKED).toISOString()).toBe("2026-12-11T05:00:00.000Z");
  });

  it("is one job per request", () => {
    expect(approvalReminderKey("abc")).toBe("approval-reminder:abc");
  });
});

describe("the dates in a message", () => {
  it("are told in local time with the weekday", () => {
    expect(askedOn(ASKED)).toBe("Wed 9 Dec 2026");
    expect(weekdayTime(new Date("2026-12-11T05:00:00Z"))).toBe("Fri 11 Dec 10:30");
  });

  it("name the workspace's day when UTC is still on the day before (S106)", () => {
    // 02:00 on Wed 9 Dec in India; still Tue 8 Dec in UTC.
    const late = new Date("2026-12-08T20:30:00Z");
    expect(weekdayTime(late)).toBe("Wed 9 Dec 02:00");
    const expiresAt = new Date("2026-12-22T20:30:00Z");
    const mail = reminderEmail({ ...facts, askedAt: late, expiresAt }).body;
    expect(mail).toContain("On Wed 9 Dec 2026 Brightlane Studio asked you");
    expect(mail).toContain("Asked on: Wed 9 Dec 2026");
    expect(mail).toContain("It works until Wed 23 Dec 2026,");
    expect(reminderWhatsApp({ ...facts, expiresAt }).expires).toBe("Wed 23 Dec 2026");
    const alert = alertEmail({
      ...alertFacts,
      askedAt: late,
      remindedAt: new Date("2026-12-10T20:30:00Z"),
    }).body;
    expect(alert).toContain("Requested: Wed 9 Dec 2026 by Arjun Mehta");
    expect(alert).toContain("Reminder sent: Fri 11 Dec 2026 to");
  });

  it("join names as a person would say them", () => {
    expect(joinNames([])).toBe("");
    expect(joinNames(["A"])).toBe("A");
    expect(joinNames(["A", "B"])).toBe("A and B");
    expect(joinNames(["A", "B", "C"])).toBe("A, B and C");
  });
});

describe("reminderEmail", () => {
  const { subject, body } = reminderEmail(facts);

  it("says it is a reminder, for which version, and the only one", () => {
    expect(subject).toBe(
      'Reminder: version 3 of "Homepage redesign round 2" is waiting for your approval',
    );
    expect(body.split("\n")[0]).toBe("Hello Anita,");
    expect(body).toContain("This is a reminder. On Wed 9 Dec 2026 Brightlane Studio asked you to approve a file");
    expect(body).toContain("File: homepage-round2-v3.pdf (version 3)");
    expect(body).toContain("This is the only reminder we will send.");
  });

  it("holds the personal link on a line of its own, in the path", () => {
    expect(body.split("\n")).toContain(URL_);
    expect(body).not.toContain("token=");
    expect(body).not.toMatch(/approve\/[0-9a-f]{64}\?/);
  });

  it("ends the link with the request's 14 days and asks not to forward it", () => {
    expect(body).toContain("It works until Wed 23 Dec 2026");
    expect(body).toContain("please do not forward it");
    expect(body).toContain("Anita Rao of Acme Retail");
  });

  it("names nobody else and nothing internal", () => {
    for (const word of ["Arjun", "Rahul", "Karan", "Meera", "internal", "Internal", "@"]) {
      expect(body, word).not.toContain(word);
    }
  });

  it("cannot be bent by a title with a line break", () => {
    const evil = reminderEmail({ ...facts, taskTitle: "Hi\r\nBcc: x@evil.test" });
    expect(evil.subject).not.toMatch(/[\r\n]/);
  });
});

describe("reminderWhatsApp", () => {
  it("fills the approval_reminder template with facts a client may see", () => {
    expect(reminderWhatsApp(facts)).toEqual({
      agency: "Brightlane Studio",
      name: "Anita",
      task: "Homepage redesign round 2",
      version: "3",
      file: "homepage-round2-v3.pdf",
      link: URL_,
      expires: "Wed 23 Dec 2026",
    });
  });

  it("has no phone number or staff name in it", () => {
    const params = JSON.stringify(reminderWhatsApp({ ...facts, recipientName: null }));
    expect(params).toContain('"name":"there"');
    expect(params).not.toMatch(/\+\d{6,}/);
  });
});

describe("alertEmail", () => {
  it("tells a Manager who was reminded, with a sign-in page and no approval link", () => {
    const { subject, body } = alertEmail(alertFacts);
    expect(subject).toBe("No reply yet: Acme Retail has not decided T-48 (waiting 2 days)");
    expect(body).toContain("Hello Rahul,");
    expect(body).toContain("Requested: Wed 9 Dec 2026 by Arjun Mehta");
    expect(body).toContain(
      "Reminder sent: Fri 11 Dec 2026 to Anita Rao, Karan Malhotra and Meera Pillai",
    );
    expect(body).toContain("https://app.example.test/tasks/T-48");
    expect(body).toContain("You get this because you are the Manager assigned to Acme Retail.");
    // No token, no approval path, no phone number.
    expect(body).not.toContain("/approve/");
    expect(body).not.toMatch(/[0-9a-f]{64}/);
    expect(body).not.toMatch(/\+\d{6,}/);
  });

  it("tells an Admin why they are told instead", () => {
    const { body } = alertEmail({ ...alertFacts, recipientName: "Priya Sharma", toAdmin: true });
    expect(body).toContain("no Manager is assigned to Acme Retail, so every Admin is told instead");
    expect(body).not.toContain("/approve/");
  });
});

describe("the History rows", () => {
  const who = {
    name: (id: string) => ({ a: "Anita Rao", k: "Karan Malhotra", m: "Meera Pillai", r: "Rahul Verma", p: "Priya Sharma" })[id] ?? "Someone",
    isAdmin: (id: string) => id === "p",
  };
  const row = (field: string, value: object) =>
    text(describeReminder(field, JSON.stringify(value), who, 5));

  it("lists who was reminded by email and who on WhatsApp", () => {
    expect(row(REMINDER_FIELD, { k: "sent", email: ["a", "k", "m"], whatsapp: ["a"] })).toBe(
      "Reminder sent to Anita Rao, Karan Malhotra and Meera Pillai by email, and to Anita Rao on WhatsApp",
    );
    expect(row(REMINDER_FIELD, { k: "sent", email: ["a", "k"], whatsapp: [] })).toBe(
      "Reminder sent to Anita Rao and Karan Malhotra by email",
    );
  });

  it("says who was alerted, and why an Admin was", () => {
    expect(row(ALERT_FIELD, { k: "sent", ids: ["r"], company: "Acme Retail" })).toBe(
      "Account manager alerted: Rahul Verma, by email",
    );
    expect(row(ALERT_FIELD, { k: "sent", ids: ["p"], company: "Acme Retail" })).toBe(
      "Account manager alerted: Priya Sharma (Admin), by email. No Manager is assigned to Acme Retail.",
    );
  });

  it("explains a skipped person and an empty client", () => {
    expect(row(REMINDER_FIELD, { k: "skipped", id: "m" })).toBe(
      "Reminder not sent to Meera Pillai: their access was deactivated",
    );
    expect(row(REMINDER_FIELD, { k: "none", company: "Acme Retail" })).toBe(
      "Reminder not sent: no active client user is left at Acme Retail",
    );
  });

  it("says a failure in words, trying again or given up", () => {
    expect(
      row(REMINDER_FIELD, { k: "failed", channel: "email", id: "k", attempt: 2, final: false }),
    ).toBe("Reminder email to Karan Malhotra could not be sent (attempt 2 of 5). Trying again.");
    expect(
      row(REMINDER_FIELD, { k: "failed", channel: "whatsapp", id: "a", attempt: 5, final: true }),
    ).toBe("Reminder WhatsApp message to Anita Rao could not be delivered after 5 attempts");
    expect(row(ALERT_FIELD, { k: "failed", id: "r", attempt: 5, final: true })).toBe(
      "Account manager alert to Rahul Verma could not be delivered after 5 attempts",
    );
    expect(isReminderFailure(REMINDER_FIELD, JSON.stringify({ k: "failed" }))).toBe(true);
    expect(isReminderFailure(REMINDER_FIELD, JSON.stringify({ k: "sent" }))).toBe(false);
    expect(isReminderFailure("status", JSON.stringify({ k: "failed" }))).toBe(false);
  });

  it("does not trust what it cannot read", () => {
    expect(describeReminder(REMINDER_FIELD, "not json", who, 5)).toBeNull();
    expect(describeReminder(REMINDER_FIELD, null, who, 5)).toBeNull();
    expect(describeReminder(REMINDER_FIELD, JSON.stringify({ k: "mystery" }), who, 5)).toBeNull();
  });
});
