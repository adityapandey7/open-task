// E11 S93: the rules of personal data requests that need no database.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BACKUPS_TEXT,
  BACKUP_KEPT_DAYS,
  ERASED_NAME,
  REDACTED_TEXT,
  WRITTEN_FIELDS,
  accessJobKey,
  accessJobPrefix,
  accessReadme,
  accessZipName,
  choiceLabel,
  choiceMatches,
  choiceValue,
  emailMatches,
  emptySummary,
  erasedEmail,
  keptLines,
  LINK_REMOVED,
  readChoice,
  readPayload,
  readSummary,
  referenceOf,
  removedLines,
  roleText,
  summaryText,
  withoutPersonalLinks,
} from "../../src/lib/data-requests";

describe("what an erasure writes in place of a person", () => {
  it("makes an address that can never be delivered, holds nothing of the person and differs for each id", () => {
    const a = erasedEmail("5f3c1a7e-1111-4222-8333-444455556666");
    const b = erasedEmail("6f3c1a7e-1111-4222-8333-444455556666");
    expect(a).toMatch(/^erased-[0-9a-f]{16}@erased\.invalid$/);
    expect(a).not.toBe(b);
    expect(a).toBe(a.toLowerCase());
  });

  it("uses one removal marker, and the text fields it covers are the ones people type", () => {
    expect(REDACTED_TEXT).toBe("[Removed on request]");
    expect(ERASED_NAME).toBe("Erased person");
    expect([...WRITTEN_FIELDS]).toEqual(["description", "checklist", "review"]);
  });

  it("promises the days that the backups are really kept (S139)", () => {
    const kept = /^KEEP=(\d+)d$/m.exec(readFileSync("deploy/backup.sh", "utf8"))?.[1];
    expect(kept).toBe(String(BACKUP_KEPT_DAYS));
    expect(BACKUPS_TEXT).toContain(`about ${kept} days`);
  });

  it("names a request DR-0007", () => {
    expect(referenceOf(7)).toBe("DR-0007");
    expect(referenceOf(12345)).toBe("DR-12345");
  });

  it("takes the typed email as the person's own, in any case and with spaces around it", () => {
    expect(emailMatches("priya@x.example", "priya@x.example")).toBe(true);
    expect(emailMatches("  Priya@X.example ", "priya@x.example")).toBe(true);
    expect(emailMatches("priya@x.example.", "priya@x.example")).toBe(false);
    expect(emailMatches("priya", "priya@x.example")).toBe(false);
    expect(emailMatches("", "priya@x.example")).toBe(false);
    expect(emailMatches(undefined, "priya@x.example")).toBe(false);
    expect(emailMatches(["priya@x.example"], "priya@x.example")).toBe(false);
  });
});

describe("the summary of an erasure", () => {
  it("round-trips through the text that is stored", () => {
    const summary = emptySummary();
    summary.removed.comments = 41;
    summary.removed.descriptions = 17;
    summary.removed.notifications = 23;
    summary.removed.sessions = 2;
    summary.removed.whatsapp = 3;
    summary.kept = { tasks: 12, history: 114, mentions: 9, files: ["brief.pdf", "logo.png"] };
    summary.extra = [{ key: "email-text", label: "Stored inbound email text", count: 5 }];
    expect(readSummary(summaryText(summary))).toEqual(summary);
  });

  it("reads anything that is not ours as all zeros, never as a crash", () => {
    const zero = emptySummary();
    for (const text of [null, "", "not json", "null", "[]", "42", '{"removed":"x","kept":7}']) {
      expect(readSummary(text), String(text)).toEqual(zero);
    }
    const odd = readSummary(
      JSON.stringify({
        removed: { comments: -3, descriptions: 1.5, history: "9", sessions: 4 },
        kept: { files: ["a.pdf", 3, null], tasks: 2 },
        extra: [{ key: "k", label: "L", count: 2 }, { key: 1 }, "x"],
      }),
    );
    expect(odd.removed).toMatchObject({ comments: 0, descriptions: 0, history: 0, sessions: 4 });
    expect(odd.kept).toMatchObject({ tasks: 2, files: ["a.pdf"] });
    expect(odd.extra).toEqual([{ key: "k", label: "L", count: 2 }]);
  });

  it("says in words what was removed and what stays, with the file names the person uploaded", () => {
    const summary = emptySummary();
    summary.removed = {
      comments: 41,
      descriptions: 1,
      history: 0,
      approvalNotes: 0,
      notifications: 23,
      sessions: 2,
      whatsapp: 3,
      invitations: 1,
      emails: 12,
      cells: 4,
    };
    summary.kept = { tasks: 12, history: 114, mentions: 9, files: ["brief.pdf"] };
    expect(removedLines(summary)).toEqual([
      "Account: name, email, phone",
      "41 comments, 1 task description redacted",
      "23 notifications and 2 sessions deleted",
      "3 queued WhatsApp messages skipped",
      "1 invitation, 12 sent-email records and 4 imported cells cleared",
    ]);
    expect(keptLines(summary)).toEqual([
      '12 tasks and 114 history entries, now showing "Erased person"',
      "9 comments by other people that mention them",
      "Uploaded files (1): brief.pdf",
      "This audit record, with no personal data",
    ]);
  });

  it("lists what a registered eraser removed", () => {
    const summary = emptySummary();
    summary.extra = [{ key: "e", label: "Stored inbound email text", count: 1 }];
    expect(removedLines(summary)).toContain("Stored inbound email text: 1 item removed");
  });
});

describe("words and file names", () => {
  it("says a role with its company or as an invitation", () => {
    expect(roleText("MEMBER")).toBe("Member");
    expect(roleText("CLIENT", { company: "Kapoor Interiors" })).toBe("Client, Kapoor Interiors");
    expect(roleText("CLIENT")).toBe("Client");
    expect(roleText("MANAGER", { invited: true })).toBe("Invited manager");
  });

  it("names the zip after the person and the day", () => {
    // Half an hour after midnight in India, still the day before in UTC.
    const day = new Date("2026-12-20T19:00:00Z");
    expect(accessZipName({ name: "Meera Kapoor", email: "m@x.example" }, day)).toBe(
      "meera-kapoor-access-2026-12-21.zip",
    );
    expect(accessZipName({ name: null, email: "jonas.weber@x.example" }, day)).toBe(
      "jonas-weber-access-2026-12-21.zip",
    );
    expect(accessZipName({ name: "Zoë Müller/..\\x", email: "z@x.example" }, day)).toBe(
      "zoe-muller-x-access-2026-12-21.zip",
    );
    expect(accessZipName({ name: "   ", email: "@" }, day)).toBe("person-access-2026-12-21.zip");
  });

  it("explains each file of an access copy", () => {
    const text = accessReadme({
      workspaceName: "Brightside Studio",
      person: "Meera Kapoor",
      madeAt: new Date("2026-12-21T11:24:00Z"),
      requestedBy: "Anita Rao",
      tables: [{ file: "comments", label: "Comments they wrote", count: 2 }],
    });
    expect(text).toContain("Access copy for Meera Kapoor from Brightside Studio");
    // A file for machines: its times stay in UTC and it says so (S136).
    expect(text).toContain("Made on 21 Dec 2026, 11:24 UTC by Anita Rao.");
    expect(text).toContain("Times are in UTC (ISO 8601).");
    expect(text).toContain("csv/comments.csv   Comments they wrote (2 records)");
    expect(text).toContain("Nothing from any other workspace");
  });
});

describe("personal links in a copy (S143)", () => {
  it("are taken out of a text, and other links stay", () => {
    expect(
      withoutPersonalLinks(
        [
          "Decide here:",
          "https://tasks.example.test/approve/9f3a5c0e7b21",
          "or join: http://localhost:3000/invite?token=abc&x=1 today.",
          "https://tasks.example.test/confirm-email?x=1&token=abc",
          "Task: https://tasks.example.test/tasks/T-1",
          "Improve the token=5 text and /approve/ it",
        ].join("\n"),
      ),
    ).toBe(
      [
        "Decide here:",
        LINK_REMOVED,
        `or join: ${LINK_REMOVED} today.`,
        LINK_REMOVED,
        "Task: https://tasks.example.test/tasks/T-1",
        "Improve the token=5 text and /approve/ it",
      ].join("\n"),
    );
  });

  it("are taken out of the values of a WhatsApp message, however deep", () => {
    const link = "https://tasks.example.test/approve/9f3a";
    expect(withoutPersonalLinks({ name: "Anita", link, more: [link, 3, null, { link }] })).toEqual({
      name: "Anita",
      link: LINK_REMOVED,
      more: [LINK_REMOVED, 3, null, { link: LINK_REMOVED }],
    });
  });
});

describe("jobs and choices", () => {
  it("keys a retried access copy as a new job, found by the request's prefix", () => {
    const first = accessJobKey("r1", new Date(1000));
    const second = accessJobKey("r1", new Date(2000));
    expect(first).not.toBe(second);
    expect(first.startsWith(accessJobPrefix("r1"))).toBe(true);
    expect(accessJobKey("r10", new Date(1000)).startsWith(`${accessJobPrefix("r1")}:`)).toBe(false);
  });

  it("reads a job's payload only when it is ours", () => {
    expect(readPayload({ requestId: "r1" })).toEqual({ requestId: "r1" });
    for (const bad of [null, undefined, "x", 4, {}, { requestId: "" }, { requestId: 3 }]) {
      expect(readPayload(bad)).toBeNull();
    }
  });

  it("reads a chosen person as a kind and an id, nothing else", () => {
    expect(readChoice(choiceValue("member", "abc"))).toEqual({ kind: "member", id: "abc" });
    expect(readChoice(choiceValue("invited", "x:y"))).toEqual({ kind: "invited", id: "x:y" });
    for (const bad of ["", "abc", "user:abc", "member:", ":abc", 7, null, `member:${"x".repeat(101)}`]) {
      expect(readChoice(bad), String(bad)).toBeNull();
    }
  });

  it("finds a person by part of the name or email, in any case, and shows email to tell namesakes apart", () => {
    const priya = { name: "Priya Nair", email: "priya.nair@brightside.example", you: false };
    expect(choiceMatches(priya, "")).toBe(true);
    expect(choiceMatches(priya, "NAIR")).toBe(true);
    expect(choiceMatches(priya, "brightside")).toBe(true);
    expect(choiceMatches(priya, "karan")).toBe(false);
    expect(choiceMatches({ name: null, email: "x@y.example" }, "x@y")).toBe(true);
    expect(choiceLabel(priya)).toBe("Priya Nair (priya.nair@brightside.example)");
    expect(choiceLabel({ ...priya, you: true })).toBe("Priya Nair (priya.nair@brightside.example) - you");
    expect(choiceLabel({ name: null, email: "x@y.example", you: false })).toBe("x@y.example");
  });
});
