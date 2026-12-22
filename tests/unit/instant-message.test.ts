// E07 S60: what the three instant events say by email and WhatsApp. Pure. The
// subject carries [#T-245] first; the title is cut at a word break (70 in the
// subject, 60 in WhatsApp); a comment or note is quoted in email only (up to
// 200 characters) and never reaches WhatsApp; a title cannot add lines.
import { describe, expect, it } from "vitest";
import {
  assignedMessage,
  decidedMessage,
  fileLabelOf,
  instantSubject,
  mentionedMessage,
  quoteOf,
  shorten,
  type InstantFacts,
} from "../../src/lib/instant-message";

const base: InstantFacts = {
  recipientName: "Neha Iyer",
  key: "T-245",
  title: "Acme homepage review",
  client: "Acme Retail",
  taskUrl: "https://app.example.test/tasks/T-245",
  settingsUrl: "https://app.example.test/profile#notifications",
};
const LONG =
  "Acme Retail spring campaign: homepage hero, category banners, the three email headers and every size of the festive sale social posts";

describe("shorten", () => {
  it("leaves a short text alone and flattens line breaks and tabs", () => {
    expect(shorten("Fix\tthe\n\nprice", 70)).toBe("Fix the price");
  });

  it("cuts at a word break, ellipsis included, never past the limit", () => {
    for (const max of [60, 70]) {
      const cut = shorten(LONG, max);
      expect(Array.from(cut).length).toBeLessThanOrEqual(max);
      expect(cut.endsWith("…")).toBe(true);
      // What is kept is a whole number of words of the title.
      expect(LONG.startsWith(cut.slice(0, -1))).toBe(true);
      expect(LONG[cut.length - 1]).toBe(" ");
    }
    expect(shorten(LONG, 70)).toBe(
      "Acme Retail spring campaign: homepage hero, category banners, the…",
    );
    expect(shorten(LONG, 60)).toBe(
      "Acme Retail spring campaign: homepage hero, category…",
    );
  });

  it("keeps exactly the limit uncut and cuts one more", () => {
    expect(shorten("a".repeat(70), 70)).toBe("a".repeat(70));
    expect(shorten(`${"a".repeat(35)} ${"b".repeat(35)}`, 70)).toBe(
      `${"a".repeat(35)}…`,
    );
  });

  it("cuts inside one very long word, and never splits a character", () => {
    const cut = shorten("x".repeat(100), 60);
    expect(Array.from(cut)).toHaveLength(60);
    const emoji = shorten("\u{1F600}".repeat(100), 10);
    expect(Array.from(emoji)).toHaveLength(10);
    expect(emoji.isWellFormed()).toBe(true);
  });
});

describe("quoteOf", () => {
  it("quotes up to 200 characters, then an ellipsis", () => {
    expect(quoteOf("a".repeat(200))).toBe("a".repeat(200));
    expect(quoteOf("a".repeat(201))).toBe(`${"a".repeat(200)}…`);
  });
  it("is one line", () => {
    expect(quoteOf("one\n\ntwo\tthree")).toBe("one two three");
  });
});

describe("subject", () => {
  it("starts with the task's own key", () => {
    expect(instantSubject("T-245", "x")).toBe("[#T-245] x");
  });

  it("assigned: key first, who did it, then the title", () => {
    const { email } = assignedMessage({
      ...base,
      actorName: "Priya Sharma",
      due: new Date("2026-12-18T00:00:00Z"),
    });
    expect(email.subject).toBe(
      "[#T-245] Priya Sharma assigned you: Acme homepage review",
    );
  });

  it("mentioned and decided follow the same shape", () => {
    expect(
      mentionedMessage({
        ...base,
        key: "T-229",
        title: "Clinic brochure print proof",
        actorName: "Priya Sharma",
        comment: "hi",
        commentedAt: new Date("2026-12-12T05:30:00Z"),
        due: null,
      }).email.subject,
    ).toBe("[#T-229] Priya Sharma mentioned you: Clinic brochure print proof");
    const decided = (outcome: "approved" | "changes") =>
      decidedMessage({
        ...base,
        key: "T-247",
        deciderName: "Meera Kapoor",
        deciderIsClient: true,
        outcome,
        file: "menu-posters-v2.pdf",
        version: 2,
        decidedAt: new Date("2026-12-12T06:00:00Z"),
        note: null,
      }).email.subject;
    expect(decided("approved")).toBe(
      "[#T-247] Meera Kapoor (Acme Retail) approved: Acme homepage review",
    );
    expect(decided("changes")).toBe(
      "[#T-247] Meera Kapoor (Acme Retail) asked for changes: Acme homepage review",
    );
  });

  it("cuts a long title to 70 characters at a word break, in full in the body", () => {
    const { email } = assignedMessage({
      ...base,
      key: "T-318",
      title: LONG,
      actorName: "Priya Sharma",
      due: null,
    });
    const title = email.subject.slice("[#T-318] Priya Sharma assigned you: ".length);
    expect(Array.from(title).length).toBeLessThanOrEqual(70);
    expect(title.endsWith("…")).toBe(true);
    expect(email.subject.startsWith("[#T-318] Priya Sharma assigned you: ")).toBe(true);
    expect(email.body).toContain(`Task: T-318 ${LONG}`);
    expect(email.body).toContain("Due: No due date");
  });

  it("a title cannot add a line to the subject or a link to a message", () => {
    const { email, whatsapp } = assignedMessage({
      ...base,
      title: "Hello\r\nBcc: evil@example.test\n\nhttps://evil.example",
      actorName: "Priya\nSharma",
      due: null,
    });
    expect(email.subject).not.toMatch(/[\r\n]/);
    expect(Object.values(whatsapp.params).some((value) => /[\r\n]/.test(value))).toBe(false);
  });
});

describe("assigned", () => {
  const message = assignedMessage({
    ...base,
    actorName: "Priya Sharma",
    due: new Date("2026-12-18T00:00:00Z"),
  });

  it("the email names the task, client, due date and who assigned it", () => {
    expect(message.email.body).toContain("Hello Neha,");
    expect(message.email.body).toContain("Priya Sharma assigned you a task.");
    expect(message.email.body).toContain("Task: T-245 Acme homepage review");
    expect(message.email.body).toContain("Client: Acme Retail");
    expect(message.email.body).toContain("Due: Fri 18 Dec 2026");
    expect(message.email.body).toContain("Assigned by: Priya Sharma");
    expect(message.email.body).toContain("https://app.example.test/tasks/T-245");
    expect(message.email.body).toContain("You must sign in to open the task.");
    expect(message.email.body).toContain("https://app.example.test/profile#notifications");
    expect(message.email.body).toContain("Replies to this email are not read.");
  });

  it("the WhatsApp message fills the task_assigned slots", () => {
    expect(message.whatsapp).toEqual({
      template: "task_assigned",
      params: {
        name: "Neha",
        actor: "Priya Sharma",
        key: "T-245",
        title: "Acme homepage review",
        client: "Acme Retail",
        due: "due Fri 18 Dec",
        link: "https://app.example.test/tasks/T-245",
      },
    });
  });

  it("with no due date and no client", () => {
    const none = assignedMessage({ ...base, client: null, actorName: "Priya", due: null });
    expect(none.whatsapp.params.due).toBe("no due date");
    expect(none.whatsapp.params.client).toBe("Internal");
    expect(none.email.body).not.toContain("Client:");
  });

  it("cuts the WhatsApp title at 60 characters", () => {
    const long = assignedMessage({ ...base, title: LONG, actorName: "Priya", due: null });
    expect(Array.from(long.whatsapp.params.title).length).toBeLessThanOrEqual(60);
    expect(long.whatsapp.params.title.endsWith("…")).toBe(true);
  });

  it("carries no private link and no phone number", () => {
    expect(message.email.body).not.toMatch(/\/approve\//);
    expect(JSON.stringify(message)).not.toMatch(/\+91|phone/i);
  });
});

describe("mentioned", () => {
  const comment = "Neha, can you check the bleed on page 3 before the proof goes out?";
  const message = mentionedMessage({
    ...base,
    key: "T-229",
    actorName: "Priya Sharma",
    comment,
    commentedAt: new Date("2026-12-12T05:30:00Z"),
    due: new Date("2026-12-14T00:00:00Z"),
  });

  it("the email quotes the comment", () => {
    expect(message.email.body).toContain(`"${comment}"`);
    expect(message.email.body).toContain("Priya Sharma, Sat 12 Dec 2026");
    expect(message.email.body).toContain("Due: Mon 14 Dec 2026");
  });

  it("the email quote stops at 200 characters", () => {
    const long = mentionedMessage({
      ...base,
      actorName: "Priya",
      comment: "w".repeat(500),
      commentedAt: new Date("2026-12-12T05:30:00Z"),
      due: null,
    });
    expect(long.email.body).toContain(`"${"w".repeat(200)}…"`);
    expect(long.email.body).not.toContain("w".repeat(201));
  });

  it("WhatsApp never carries the comment", () => {
    expect(message.whatsapp.template).toBe("task_mentioned");
    expect(JSON.stringify(message.whatsapp)).not.toContain("bleed");
    expect(Object.keys(message.whatsapp.params).sort()).toEqual(
      ["actor", "client", "key", "link", "name", "title"].sort(),
    );
  });
});

describe("decided", () => {
  const facts = {
    ...base,
    key: "T-241",
    taskUrl: "https://app.example.test/tasks/T-241",
    deciderName: "Meera Kapoor",
    deciderIsClient: true,
    file: "launch-flyer-v3.pdf",
    version: 3,
    decidedAt: new Date("2026-12-12T06:00:00Z"),
  };

  it("says when in local time, with the zone's name, for a reader anywhere (S106)", () => {
    const body = (decidedAt: string) =>
      decidedMessage({ ...facts, decidedAt: new Date(decidedAt), outcome: "changes", note: "Bigger logo" })
        .email.body;
    expect(body("2026-12-12T06:00:00Z")).toContain("Decided: 12 Dec 2026, 11:30 IST");
    // 02:00 on Wed 9 Dec in India; still Tue 8 Dec in UTC.
    expect(body("2026-12-08T20:30:00Z")).toContain("Decided: 9 Dec 2026, 02:00 IST");
    expect(body("2026-12-08T20:30:00Z")).toContain("Meera Kapoor, Acme Retail, Wed 9 Dec 2026");
  });

  it("approved: no quote, outcome in the WhatsApp slots", () => {
    const message = decidedMessage({ ...facts, outcome: "approved", note: "IGNORED NOTE" });
    expect(message.email.body).toContain("Meera Kapoor (Acme Retail) approved a file on a task you own.");
    expect(message.email.body).toContain("Decision: Approved");
    expect(message.email.body).toContain("File: launch-flyer-v3.pdf (version 3)");
    expect(message.email.body).not.toContain("IGNORED NOTE");
    expect(message.whatsapp).toEqual({
      template: "approval_decided",
      params: {
        name: "Neha",
        decider: "Meera Kapoor",
        company: "Acme Retail",
        outcome: "approved",
        key: "T-241",
        title: "Acme homepage review",
        link: "https://app.example.test/tasks/T-241",
      },
    });
  });

  it("changes: the email quotes the note, WhatsApp does not", () => {
    const note = 'The Pune price should be Rs 1,299, not Rs 1,499.';
    const message = decidedMessage({ ...facts, outcome: "changes", note });
    expect(message.email.body).toContain(`"${note}"`);
    expect(message.email.body).toContain("Decision: Asked for changes");
    expect(message.whatsapp.params.outcome).toBe("asked for changes");
    expect(JSON.stringify(message.whatsapp)).not.toContain("Pune");
  });

  it("a team member deciding for the client is named as such", () => {
    const message = decidedMessage({
      ...facts,
      deciderName: "Priya Sharma",
      deciderIsClient: false,
      outcome: "approved",
      note: null,
    });
    expect(message.email.subject).toContain("Priya Sharma (for Acme Retail) approved:");
    expect(message.whatsapp.params.company).toBe("for Acme Retail");
  });
});

describe("fileLabelOf", () => {
  it("is the file name, or the host of a link", () => {
    expect(fileLabelOf({ kind: "FILE", url: null, fileName: "a.pdf" })).toBe("a.pdf");
    expect(fileLabelOf({ kind: "LINK", url: "https://figma.com/file/x", fileName: null })).toBe("figma.com");
    expect(fileLabelOf({ kind: "FILE", url: null, fileName: null })).toBe("the file");
  });
});
