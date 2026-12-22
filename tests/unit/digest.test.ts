// E07 S61: what the daily digest says and when it is due. Pure logic: the
// content, its ordering and 10-line cap, the empty day, the WhatsApp counts, and
// the 08:00 India time boundaries of a digest's day.
import { describe, expect, it } from "vitest";
import {
  countWords,
  DIGEST_CAP,
  digestMessage,
  isEmptyDigest,
  summaryKey,
  summaryOfKey,
  type DigestFacts,
  type OverdueLine,
  type WaitingLine,
} from "../../src/lib/digest";
import { summaryLine } from "../../src/lib/notification-view";
import {
  dailyWorkDue,
  digestJobKey,
  digestKey,
} from "../../src/lib/notification";

const DAY = new Date("2026-12-12T00:00:00Z");

const facts = (over: Partial<DigestFacts> = {}): DigestFacts => ({
  recipientName: "Neha Iyer",
  workspaceName: "Brightlane Studio",
  day: DAY,
  due: [],
  overdue: [],
  waiting: [],
  myWorkUrl: "https://app.test/home",
  settingsUrl: "https://app.test/profile#notifications",
  ...over,
});

const late = (n: number, days = n): OverdueLine => ({
  key: `T-${200 + n}`,
  title: `Late task ${n}`,
  client: "Acme Retail",
  due: "Mon 7 Dec",
  daysLate: days,
});
const review = (n: number): WaitingLine => ({
  key: `T-${300 + n}`,
  title: `Review ${n}`,
  client: "Northstar Clinics",
  owner: "Neha Iyer",
});

describe("the empty day", () => {
  it("makes no message at all", () => {
    expect(isEmptyDigest(facts())).toBe(true);
    expect(digestMessage(facts())).toBeNull();
  });

  it("is not empty with any one of the three sections", () => {
    expect(isEmptyDigest(facts({ overdue: [late(1)] }))).toBe(false);
    expect(isEmptyDigest(facts({ waiting: [review(1)] }))).toBe(false);
    expect(
      isEmptyDigest(
        facts({ due: [{ key: "T-1", title: "x", client: null, priority: "LOW" }] }),
      ),
    ).toBe(false);
  });
});

describe("the email", () => {
  it("names the day and the true counts, and leaves out a section with nothing in it", () => {
    const message = digestMessage(
      facts({
        due: [
          { key: "T-252", title: "Send invoices", client: null, priority: "MEDIUM" },
          { key: "T-250", title: "Newsletter copy", client: "Acme Retail", priority: "HIGH" },
        ],
        overdue: [late(1, 5), late(2, 2)],
      }),
    )!;
    expect(message.email.subject).toBe("Your day on Sat 12 Dec: 2 due today, 2 overdue");
    expect(message.counts).toEqual({ due: 2, overdue: 2, waiting: 0 });
    const body = message.email.body;
    expect(body).toContain("Hello Neha,");
    expect(body).toContain("Here is what needs you today at Brightlane Studio.");
    expect(body).toContain("Due today (2)");
    expect(body).toContain("Overdue (2) oldest first");
    expect(body).not.toContain("Waiting on you");
    expect(body).toContain("https://app.test/home");
    expect(body).toContain("https://app.test/profile#notifications");
    expect(body).toContain("Replies to this email are not read and cannot change a task.");
    // No task link and no private link: only My Work.
    expect(body).not.toMatch(/\/tasks\//);
  });

  it("puts the most important due-today task first and the oldest overdue task first", () => {
    const body = digestMessage(
      facts({
        due: [
          { key: "T-1", title: "Low one", client: null, priority: "LOW" },
          { key: "T-2", title: "Urgent one", client: null, priority: "URGENT" },
          { key: "T-3", title: "High one", client: null, priority: "HIGH" },
        ],
        overdue: [late(1, 1), late(2, 9), late(3, 4)],
      }),
    )!.email.body;
    const order = (...needles: string[]) => needles.map((n) => body.indexOf(n));
    const [urgent, high, low] = order("Urgent one", "High one", "Low one");
    expect(urgent).toBeLessThan(high);
    expect(high).toBeLessThan(low);
    const [nine, four, one] = order("Late task 2", "Late task 3", "Late task 1");
    expect(nine).toBeLessThan(four);
    expect(four).toBeLessThan(one);
    expect(body).toContain("9 days late");
    expect(body).toContain("1 day late");
    expect(body).toContain("was due Mon 7 Dec");
  });

  it("lists 10 lines of a section and then 'and N more', with the true total in the heading", () => {
    const overdue = Array.from({ length: 14 }, (_, i) => late(i + 1, 20 - i));
    const waiting = Array.from({ length: 12 }, (_, i) => review(i + 1));
    const message = digestMessage(facts({ overdue, waiting }))!;
    expect(message.email.subject).toBe(
      "Your day on Sat 12 Dec: 14 overdue, 12 waiting on you",
    );
    const body = message.email.body;
    expect(DIGEST_CAP).toBe(10);
    expect(body).toContain("Overdue (14) oldest first, showing 10");
    expect(body).toContain("and 4 more overdue: https://app.test/home");
    expect(body).toContain("Waiting on you (12)");
    expect(body).toContain("showing 10");
    expect(body).toContain("and 2 more waiting on you: https://app.test/home");
    expect(body.match(/^T-2\d\d /gm)).toHaveLength(10);
    expect(body.match(/^T-3\d\d /gm)).toHaveLength(10);
    // The 11th, the least overdue, is the one left out.
    expect(body).not.toContain("Late task 11");
    expect(body).toContain("Late task 10");
  });

  it("does not say 'and N more' for exactly 10", () => {
    const body = digestMessage(
      facts({ overdue: Array.from({ length: 10 }, (_, i) => late(i + 1)) }),
    )!.email.body;
    expect(body).not.toMatch(/and \d+ more/);
    expect(body).not.toContain("showing");
  });

  it("shows who owns a waiting task, and no client for a Guest or an internal task", () => {
    const body = digestMessage(
      facts({
        waiting: [{ key: "T-9", title: "Brochure", client: null, owner: "Karan Malhotra" }],
      }),
    )!.email.body;
    expect(body).toContain("Karan Malhotra · under review");
    expect(body).toContain("Under review, for clients you manage");
  });

  it("flattens a title with line breaks, and greets without a name", () => {
    const body = digestMessage(
      facts({
        recipientName: null,
        due: [{ key: "T-1", title: "Two\nlines", client: null, priority: "LOW" }],
      }),
    )!.email.body;
    expect(body.startsWith("Hello,\n")).toBe(true);
    expect(body).toContain("T-1 Two lines");
  });
});

describe("the WhatsApp message", () => {
  it("is the three true counts and a link: no title, no client", () => {
    const message = digestMessage(
      facts({
        due: [{ key: "T-1", title: "Secret title", client: "Acme Retail", priority: "LOW" }],
        overdue: Array.from({ length: 14 }, (_, i) => late(i + 1)),
      }),
    )!;
    expect(message.whatsapp).toEqual({
      template: "daily_digest",
      params: {
        name: "Neha",
        date: "Sat 12 Dec",
        due: "1",
        overdue: "14",
        waiting: "0",
        link: "https://app.test/home",
      },
    });
    expect(JSON.stringify(message.whatsapp)).not.toMatch(/Secret|Acme|T-1/);
  });
});

describe("the entry in the bell (S140)", () => {
  it("says only what there is any of", () => {
    expect(countWords({ due: 3, overdue: 2, waiting: 0 })).toBe("3 due today, 2 overdue");
    expect(countWords({ due: 0, overdue: 0, waiting: 1 })).toBe("1 waiting on you");
    expect(countWords({ due: 1, overdue: 4, waiting: 2 })).toBe(
      "1 due today, 4 overdue, 2 waiting on you",
    );
  });

  it("reads back from its key the day and the counts it was made with", () => {
    const counts = { due: 3, overdue: 200, waiting: 0 };
    const key = summaryKey(DAY, counts);
    expect(key).toBe("daily-digest:2026-12-12:3:200:0");
    expect(summaryOfKey(key)).toEqual({ day: DAY, counts });
  });

  it("reads nothing from any other key", () => {
    for (const key of [
      "digest:m1:2026-12-12",
      "daily-digest:2026-12-12",
      "daily-digest:2026-13-45:1:1:1",
      "daily-digest:2026-12-12:1:1:1:1",
      "",
    ]) {
      expect(summaryOfKey(key)).toBeNull();
    }
  });

  it("names the day it is about and the local time of its counts", () => {
    expect(summaryLine(DAY, new Date("2026-12-12T02:30:00Z"))).toBe(
      "Sat 12 Dec · counts as at 08:00",
    );
  });
});

describe("a digest's day and its 08:00 India time boundary", () => {
  it("is not due at 07:59 and is due at 08:00 (02:30 UTC)", () => {
    expect(dailyWorkDue(new Date("2026-12-12T02:29:59Z"))).toBeNull();
    const due = dailyWorkDue(new Date("2026-12-12T02:30:00Z"))!;
    expect(due.day).toEqual(DAY);
    expect(due.runAt).toEqual(new Date("2026-12-12T02:30:00Z"));
  });

  it("23:59 India time is still the same day, 00:01 is the next one", () => {
    expect(dailyWorkDue(new Date("2026-12-12T18:29:00Z"))!.day).toEqual(DAY);
    expect(dailyWorkDue(new Date("2026-12-12T18:31:00Z"))).toBeNull();
    expect(dailyWorkDue(new Date("2026-12-13T02:30:00Z"))!.day).toEqual(
      new Date("2026-12-13T00:00:00Z"),
    );
  });

  it("is keyed by person and India date, so a re-run cannot be a second digest", () => {
    expect(digestKey("m1", DAY)).toBe("digest:m1:2026-12-12");
    expect(digestKey("m1", DAY)).toBe(digestKey("m1", new Date("2026-12-12T00:00:00Z")));
    expect(digestKey("m1", DAY)).not.toBe(digestKey("m2", DAY));
    expect(digestKey("m1", DAY)).not.toBe(digestKey("m1", new Date("2026-12-13T00:00:00Z")));
    expect(digestJobKey("w", "m1", DAY)).toBe("notify.digest:w:m1:2026-12-12");
  });
});
