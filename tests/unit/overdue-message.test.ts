// E07 S62: what the two overdue alerts say by email and WhatsApp. Pure. Subject
// carries [#T-233] first (title cut at 70), the WhatsApp title is cut at 60; the
// owner is told who hears next and when; the manager is told who owns it, or that
// nobody does; an alert is not a setting, so there is no "change what you get".
import { describe, expect, it } from "vitest";
import {
  managerOverdueMessage,
  ownerOverdueMessage,
  type ManagerOverdueFacts,
  type OverdueFacts,
} from "../../src/lib/overdue-message";

const day = (text: string) => new Date(`${text}T00:00:00Z`);
const TITLE = "Update GST details on the Kapoor Interiors site";
const LONG =
  "Acme Retail spring campaign: homepage hero, category banners, the three email headers and every size of the festive sale social posts";

const owner: OverdueFacts = {
  recipientName: "Neha Iyer",
  key: "T-233",
  title: TITLE,
  client: "Kapoor Interiors",
  statusName: "In progress",
  due: day("2026-12-10"),
  today: day("2026-12-11"),
  taskUrl: "https://app.example.test/tasks/T-233",
};
const manager: ManagerOverdueFacts = {
  ...owner,
  recipientName: "Rahul Verma",
  today: day("2026-12-12"),
  ownerName: "Neha Iyer",
  ownerAlertedOn: day("2026-12-11"),
  toAdmin: false,
};
const next = { names: ["Rahul Verma"], toAdmin: false };

describe("the owner's alert", () => {
  const message = ownerOverdueMessage(owner, next);

  it("has the key first in the subject, then Overdue: and the title", () => {
    expect(message.email.subject).toBe(`[#T-233] Overdue: ${TITLE}`);
  });

  it("says what is late, what to do, and who hears next and when", () => {
    const body = message.email.body;
    expect(body.startsWith("Hello Neha,\n")).toBe(true);
    expect(body).toContain("T-233 was due on Thu 10 Dec 2026 and is not done yet.");
    expect(body).toContain("Task: T-233 Update GST details on the Kapoor Interiors site");
    expect(body).toContain("Client: Kapoor Interiors");
    expect(body).toContain("Due: Thu 10 Dec 2026 (1 day ago)");
    expect(body).toContain("Status: In progress");
    expect(body).toContain("Owner: You");
    expect(body).toContain("Finish it, or change the due date if the plan has changed.");
    expect(body).toContain("https://app.example.test/tasks/T-233");
    expect(body).toContain("You must sign in to open the task. This email has no approval link in it.");
    expect(body).toContain(
      "You get this because you own T-233. This is the only alert you will get for this due date. If it is still overdue on Sat 12 Dec, Rahul Verma, the Manager for Kapoor Interiors, will be told. Replies to this email are not read.",
    );
  });

  it("is not a setting: no address to change what you get", () => {
    expect(message.email.body).not.toContain("/profile");
    expect(message.email.body).not.toMatch(/change what you get/i);
  });

  it("names the Admins when no Manager is assigned, and says nothing when nobody is left", () => {
    expect(ownerOverdueMessage(owner, { names: ["Priya Sharma", "Anil Rao"], toAdmin: true }).email.body).toContain(
      "If it is still overdue on Sat 12 Dec, Priya Sharma and Anil Rao, the Admins, will be told.",
    );
    expect(ownerOverdueMessage(owner, null).email.body).not.toContain("will be told");
  });

  it("does not promise a future date that has passed: a task created already late", () => {
    const late = ownerOverdueMessage({ ...owner, due: day("2026-12-01") }, next).email.body;
    expect(late).toContain("Due: Tue 1 Dec 2026 (10 days ago)");
    expect(late).toContain("Rahul Verma, the Manager for Kapoor Interiors, will be told as well.");
    expect(late).not.toContain("If it is still overdue on");
  });

  it("has a short WhatsApp message: slots only, a cut title, no link to a private page", () => {
    expect(message.whatsapp).toEqual({
      template: "overdue_owner",
      params: {
        name: "Neha",
        key: "T-233",
        title: TITLE,
        client: "Kapoor Interiors",
        due: "Thu 10 Dec",
        link: "https://app.example.test/tasks/T-233",
      },
    });
    const long = ownerOverdueMessage({ ...owner, title: LONG }, next);
    expect(Array.from(long.whatsapp.params.title).length).toBeLessThanOrEqual(60);
    expect(long.whatsapp.params.title.endsWith("…")).toBe(true);
    expect(Array.from(long.email.subject.replace("[#T-233] Overdue: ", "")).length).toBeLessThanOrEqual(70);
  });

  it("calls work with no client Internal in WhatsApp and leaves the Client row out of the email", () => {
    const internal = ownerOverdueMessage({ ...owner, client: null }, null);
    expect(internal.whatsapp.params.client).toBe("Internal");
    expect(internal.email.body).not.toContain("Client:");
  });

  it("addresses a person with no name without a name", () => {
    const nameless = ownerOverdueMessage({ ...owner, recipientName: null }, null);
    expect(nameless.email.body.startsWith("Hello,\n")).toBe(true);
    expect(nameless.whatsapp.params.name).toBe("there");
  });
});

describe("the manager's alert", () => {
  const message = managerOverdueMessage(manager);

  it("has the key first, then Still overdue after 2 days: and the title", () => {
    expect(message.email.subject).toBe(`[#T-233] Still overdue after 2 days: ${TITLE}`);
  });

  it("names the owner and when they were alerted, and says this is the only escalation", () => {
    const body = message.email.body;
    expect(body).toContain(
      "T-233 for Kapoor Interiors has been overdue for 2 days. Neha Iyer owns it and was alerted on Fri 11 Dec.",
    );
    expect(body).toContain("Owner: Neha Iyer");
    expect(body).toContain("Due: Thu 10 Dec 2026 (2 days overdue)");
    expect(body).toContain("Owner alerted: Fri 11 Dec 2026");
    expect(body).toContain("You get this because you are the Manager assigned to Kapoor Interiors.");
    expect(body).toContain("This is the only escalation for this due date; no more are planned");
    expect(body).not.toContain("/profile");
  });

  it("tells an Admin why they are told", () => {
    const body = managerOverdueMessage({ ...manager, toAdmin: true, recipientName: "Priya Sharma" }).email.body;
    expect(body).toContain("no Manager is assigned to Kapoor Interiors, so every Admin is told instead");
    expect(body).toContain("Assign a Manager on the client page");
  });

  it("says nobody is assigned when there is no owner", () => {
    const nobody = managerOverdueMessage({ ...manager, ownerName: null, ownerAlertedOn: null });
    expect(nobody.email.body).toContain("Nobody is assigned to it.");
    expect(nobody.email.body).toContain("Owner: Nobody is assigned");
    expect(nobody.email.body).toContain("Owner alerted: Not applicable");
    expect(nobody.whatsapp.params.owner).toBe("which nobody owns");
  });

  it("has a short WhatsApp message with the owner and the days", () => {
    expect(message.whatsapp).toEqual({
      template: "overdue_manager",
      params: {
        name: "Rahul",
        key: "T-233",
        title: TITLE,
        client: "Kapoor Interiors",
        owner: "owned by Neha Iyer",
        days: "2",
        link: "https://app.example.test/tasks/T-233",
      },
    });
  });

  it("counts the real days when the check ran late", () => {
    const late = managerOverdueMessage({ ...manager, today: day("2026-12-15") });
    expect(late.email.subject).toContain("Still overdue after 5 days");
    expect(late.whatsapp.params.days).toBe("5");
  });
});
