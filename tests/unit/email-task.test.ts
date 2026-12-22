// E10 S82: the pure parts of a task made from a forwarded email.
import { describe, expect, it } from "vitest";
import {
  attachmentSkip,
  chooseOwner,
  decodeSkipped,
  descriptionFromText,
  DESCRIPTION_CUT_NOTE,
  encodeSkipped,
  needsTriage,
  NO_SUBJECT,
  resolveClient,
  senderName,
  senderText,
  skippedHeading,
  skipWords,
  titleFromSubject,
} from "../../src/lib/email-task";
import { MAX_FILE_BYTES } from "../../src/lib/deliverable";
import { DESCRIPTION_MAX_LENGTH, TITLE_MAX_LENGTH } from "../../src/lib/task";
import { FakeInboundProvider } from "../../src/server/inbound/provider";

describe("titleFromSubject", () => {
  it("is the subject, on one line", () => {
    expect(titleFromSubject("  Homepage banner\n still wrong ")).toBe("Homepage banner still wrong");
  });
  it("cuts at 200 characters with an ellipsis, counting characters not code units", () => {
    const long = "x".repeat(500);
    const title = titleFromSubject(long);
    expect([...title]).toHaveLength(TITLE_MAX_LENGTH);
    expect(title.endsWith("\u2026")).toBe(true);
    const emoji = titleFromSubject("\u{1F600}".repeat(300));
    expect([...emoji]).toHaveLength(TITLE_MAX_LENGTH);
    expect(titleFromSubject("y".repeat(200))).toBe("y".repeat(200));
  });
  it("is never empty, never has a control character", () => {
    expect(titleFromSubject("")).toBe(NO_SUBJECT);
    expect(titleFromSubject(" \t\n ")).toBe(NO_SUBJECT);
    expect(titleFromSubject("a\u0000b")).toBe("a b");
  });
});

describe("descriptionFromText", () => {
  it("keeps the body whole, normalising line ends", () => {
    expect(descriptionFromText("Hi\r\n\r\nThanks")).toBe("Hi\n\nThanks");
  });
  it("cuts a body over 10,000 characters with a note", () => {
    const out = descriptionFromText("a".repeat(DESCRIPTION_MAX_LENGTH + 500));
    expect([...out].length).toBeLessThanOrEqual(DESCRIPTION_MAX_LENGTH);
    expect(out.endsWith(DESCRIPTION_CUT_NOTE)).toBe(true);
  });
});

describe("client resolution", () => {
  it("a project address gives the project's client, whoever the sender is", () => {
    expect(resolveClient({ projectClientId: "c1", senderClientId: "c2" })).toBe("c1");
    expect(resolveClient({ projectClientId: "c1", senderClientId: null })).toBe("c1");
  });
  it("the workspace address gives the sender's client, else none", () => {
    expect(resolveClient({ projectClientId: null, senderClientId: "c2" })).toBe("c2");
    expect(resolveClient({ projectClientId: null, senderClientId: null })).toBeNull();
  });
  it("Needs triage is created from email and no client", () => {
    expect(needsTriage({ fromEmail: true, clientId: null })).toBe(true);
    expect(needsTriage({ fromEmail: true, clientId: "c1" })).toBe(false);
    expect(needsTriage({ fromEmail: false, clientId: null })).toBe(false);
  });
});

describe("chooseOwner", () => {
  const active = { deactivatedAt: null };
  const people = [
    { id: "a1", role: "ADMIN", ...active },
    { id: "m1", role: "MANAGER", ...active },
    { id: "m2", role: "MANAGER", deactivatedAt: new Date() },
    { id: "a2", role: "ADMIN", ...active },
    { id: "u1", role: "MEMBER", ...active },
  ];
  it("is the client's active Manager", () => {
    expect(chooseOwner({ managerIds: ["m1"], people })).toBe("m1");
  });
  it("skips a deactivated Manager and a non-Manager, then falls back to the first Admin", () => {
    expect(chooseOwner({ managerIds: ["m2"], people })).toBe("a1");
    expect(chooseOwner({ managerIds: ["u1"], people })).toBe("a1");
    expect(chooseOwner({ managerIds: [], people })).toBe("a1");
  });
  it("is null when nobody can own it", () => {
    expect(chooseOwner({ managerIds: [], people: [people[2], people[4]] })).toBeNull();
    expect(chooseOwner({ managerIds: [], people: [] })).toBeNull();
  });
});

describe("the sender", () => {
  it("reads a display name and writes the sender as it came", () => {
    expect(senderName('"Dana Whitfield" <orders@northwind.example>')).toBe("Dana Whitfield");
    expect(senderName("orders@northwind.example")).toBeNull();
    expect(senderName("<orders@northwind.example>")).toBeNull();
    expect(senderText("Dana", "d@x.example")).toBe("Dana <d@x.example>");
    expect(senderText(null, "d@x.example")).toBe("d@x.example");
  });
  it("the fake provider carries the name and the content of an attachment", () => {
    const body = Buffer.from("%PDF-1.4 hello").toString("base64");
    const message = new FakeInboundProvider().normalise(
      {
        to: "capture+x@in.example.test",
        from: "Dana W <d@x.example>",
        subject: "S",
        text: "T",
        attachments: [{ name: "a.pdf", contentBase64: body }, { name: "b.pdf", size: 9 }],
      },
      new Date(),
    );
    expect(message?.fromName).toBe("Dana W");
    expect(message?.attachments[0]).toMatchObject({ name: "a.pdf", size: 14 });
    expect(message?.attachments[0].content).toBeInstanceOf(Uint8Array);
    expect(message?.attachments[1]).toEqual({ name: "b.pdf", size: 9 });
    expect(
      new FakeInboundProvider().normalise(
        { to: "t", from: "a@b.example", attachments: [{ name: "a", contentBase64: 5 }] },
        new Date(),
      ),
    ).toBeNull();
  });
});

describe("attachments follow the upload rules", () => {
  it("skips an over-size, an empty, a blocked type and one with no content", () => {
    expect(attachmentSkip({ name: "a.pdf", size: MAX_FILE_BYTES + 1, hasContent: false })).toBe("too_large");
    expect(attachmentSkip({ name: "a.pdf", size: MAX_FILE_BYTES + 1, hasContent: true })).toBe("too_large");
    expect(attachmentSkip({ name: "a.pdf", size: 0, hasContent: true })).toBe("empty");
    expect(attachmentSkip({ name: "a.exe", size: 10, hasContent: true })).toBe("type");
    expect(attachmentSkip({ name: "noextension", size: 10, hasContent: true })).toBe("type");
    expect(attachmentSkip({ name: "a.pdf", size: 10, hasContent: false })).toBe("no_content");
    expect(attachmentSkip({ name: "a.pdf", size: 10, hasContent: true })).toBeNull();
    expect(attachmentSkip({ name: "A.PNG", size: MAX_FILE_BYTES, hasContent: true })).toBeNull();
  });
  it("records a skipped file as reason and name, and reads it back", () => {
    expect(decodeSkipped(encodeSkipped("type", "bad|name.exe"))).toEqual({
      reason: "type",
      name: "bad|name.exe",
    });
    expect(decodeSkipped("nonsense")).toEqual({ reason: "type", name: "nonsense" });
    expect(skipWords("too_large", null)).toContain("25 MB");
    expect(skippedHeading(1)).toBe("1 attachment was not added.");
    expect(skippedHeading(2)).toBe("2 attachments were not added.");
  });
});
