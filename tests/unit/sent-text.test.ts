// What an erasure takes out of a message that was sent to somebody else (S141).
// The messages are the real ones, so a change of their layout that hides a name
// or a quote from the eraser fails here.
import { describe, expect, it } from "vitest";
import { alertEmail } from "../../src/lib/approval-reminder";
import { ERASED_NAME, REDACTED_TEXT } from "../../src/lib/data-requests";
import { assignedMessage, decidedMessage, mentionedMessage } from "../../src/lib/instant-message";
import { managerOverdueMessage, ownerOverdueMessage } from "../../src/lib/overdue-message";
import { withoutPerson } from "../../src/lib/sent-text";

const day = (text: string) => new Date(`${text}T00:00:00Z`);
const PRIYA = { name: "Priya Nair", email: "priya@example.test", phone: "+919876500001" };
const SECRET = 'I am ill, call me at home. "Really"';

const facts = {
  recipientName: "Rahul Shah",
  key: "T-245",
  title: "Homepage",
  client: "Acme Retail",
  taskUrl: "https://tasks.example.test/tasks/T-245",
  settingsUrl: "https://tasks.example.test/profile#notifications",
};
const overdue = { ...facts, statusName: "In progress", due: day("2026-12-01"), today: day("2026-12-05") };

const every = (message: {
  email: { subject: string; body: string };
  whatsapp: { params: Record<string, string> };
}) => [message.email.subject, message.email.body, ...Object.values(message.whatsapp.params)];

const cleaned = (texts: string[], person = PRIYA) =>
  texts.map((text) => withoutPerson(text, person)).join("\n");

const expectClean = (text: string) => {
  expect(text).not.toMatch(/Priya|priya|Nair/);
  expect(text).not.toContain("call me at home");
};

describe("a message to a colleague", () => {
  it("says Erased person for the one who assigned it, and keeps the rest", () => {
    const text = cleaned(every(assignedMessage({ ...facts, actorName: PRIYA.name, due: null })));
    expectClean(text);
    expect(text).toContain(`${ERASED_NAME} assigned you a task.`);
    expect(text).toContain("Hello Rahul,");
    expect(text).toContain(facts.taskUrl);
  });

  it("loses the comment they wrote", () => {
    const text = cleaned(
      every(
        mentionedMessage({
          ...facts,
          actorName: PRIYA.name,
          comment: SECRET,
          commentedAt: day("2026-12-05"),
          due: null,
        }),
      ),
    );
    expectClean(text);
    expect(text).toContain(`"${REDACTED_TEXT}"\n  ${ERASED_NAME}, `);
  });

  it("keeps a comment that somebody else wrote about them, without the name", () => {
    const text = cleaned(
      every(
        mentionedMessage({
          ...facts,
          actorName: "Neha Iyer",
          comment: "Thanks Priya Nair, and ask priya@example.test or +919876500001",
          commentedAt: day("2026-12-05"),
          due: null,
        }),
      ),
    );
    expect(text).not.toMatch(/Priya|priya|9876500001/);
    expect(text).toContain(`"Thanks ${ERASED_NAME}, and ask `);
    expect(text).toContain("Neha Iyer mentioned you in a comment.");
  });

  it("loses the note a client left with a decision", () => {
    for (const deciderIsClient of [true, false]) {
      const text = cleaned(
        every(
          decidedMessage({
            ...facts,
            deciderName: PRIYA.name,
            deciderIsClient,
            outcome: "changes",
            file: "home.pdf",
            version: 2,
            decidedAt: day("2026-12-05"),
            note: SECRET,
          }),
        ),
      );
      expectClean(text);
      expect(text).toContain(`"${REDACTED_TEXT}"`);
    }
  });

  it("does not name them as the owner or as the Manager told next", () => {
    expectClean(
      cleaned(
        every(managerOverdueMessage({ ...overdue, ownerName: PRIYA.name, ownerAlertedOn: null, toAdmin: false })),
      ),
    );
    expectClean(cleaned(every(ownerOverdueMessage(overdue, { names: ["Neha Iyer", PRIYA.name], toAdmin: false }))));
  });

  it("does not name them in the alert about an approval", () => {
    const { subject, body } = alertEmail({
      recipientName: "Rahul Shah",
      company: "Acme Retail",
      taskKey: "T-245",
      taskTitle: "Homepage",
      version: 1,
      file: "home.pdf",
      askedAt: day("2026-12-05"),
      requestedBy: PRIYA.name,
      remindedAt: day("2026-12-07"),
      reminded: ["Anita Rao", PRIYA.name],
      taskUrl: facts.taskUrl,
      toAdmin: false,
    });
    const text = cleaned([subject, body]);
    expectClean(text);
    expect(text).toContain("Anita Rao");
  });

  it("finds a person without a name by their email address", () => {
    const text = cleaned(
      every(
        mentionedMessage({
          ...facts,
          actorName: PRIYA.email,
          comment: SECRET,
          commentedAt: day("2026-12-05"),
          due: null,
        }),
      ),
      { ...PRIYA, name: "" },
    );
    expectClean(text);
  });
});

describe("what is not them", () => {
  it("stays: a longer name or address, a link, and a text without them", () => {
    const al = { name: "Al", email: "al@example.test", phone: null };
    for (const text of [
      "Also call Alan about the final file",
      "Write to pal@example.test or al@example.test.in",
      "https://al.example.test/tasks/T-1",
      "Al-Noor Traders",
      "",
    ]) {
      expect(withoutPerson(text, al)).toBe(text);
    }
    expect(withoutPerson("Ask Al. Al, please; (Al)", al)).toBe(
      `Ask ${ERASED_NAME}. ${ERASED_NAME}, please; (${ERASED_NAME})`,
    );
  });

  it("loses a former name and address too, the longest first (S142)", () => {
    const now = { name: "Priya Rao", email: "rao@example.test", phone: null };
    const former = { names: ["Priya", "Priya Rao Nair"], emails: ["priya@example.test"] };
    expect(
      withoutPerson("Priya Rao Nair, Priya Rao, Priya; priya@example.test, rao@example.test", { ...now, former }),
    ).toBe(`${ERASED_NAME}, ${ERASED_NAME}, ${ERASED_NAME}; ${ERASED_NAME}, ${ERASED_NAME}`);
    expect(withoutPerson("Priya Rao Nair", now)).toBe(`${ERASED_NAME} Nair`);
  });

  it("treats the signs in a name as signs, and spaces as the messages do", () => {
    expect(withoutPerson("From J. (Jo) $& Rao", { name: "J.  (Jo) $& Rao", email: "j@example.test", phone: null })).toBe(
      `From ${ERASED_NAME}`,
    );
    const anne = { name: "Anne-Marie O'Neil", email: "anne-marie.o+x@my-site.test", phone: "+91 98765-43210" };
    expect(withoutPerson("Anne-Marie O'Neil, anne-marie.o+x@my-site.test, +91 98765-43210", anne)).toBe(
      `${ERASED_NAME}, ${ERASED_NAME}, ${ERASED_NAME}`,
    );
    expect(withoutPerson("प्रिया ने लिखा", { name: "प्रिया", email: "p@example.test", phone: null })).toBe(
      `${ERASED_NAME} ने लिखा`,
    );
  });
});
