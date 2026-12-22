// E10 S89: the pure parts of a WhatsApp photo: the made-up name, the reasons and
// words, how the adapter reads media, and the two paths a photo can take (attached
// or discarded) as far as pure code decides them.
import { describe, expect, it } from "vitest";
import { reasonLabel } from "../../src/lib/capture";
import { decideReply, reasonOf, readAs } from "../../src/lib/email-reply";
import { ignoreReason, type InboundMessage } from "../../src/lib/inbound";
import { createInboundWhatsAppProvider } from "../../src/server/inbound/whatsapp-provider";
import {
  decodeFileNote,
  encodeFileNote,
  fileNoteWords,
  madeUpFileName,
  PHOTO_REASONS,
  photoReasonOf,
  photoReplyText,
  whatsappReasonLabel,
  WHATSAPP_REASONS,
} from "../../src/lib/whatsapp-reply";

const MB = 1024 * 1024;
const NOW = new Date("2026-12-22T03:44:00Z");

describe("madeUpFileName", () => {
  it("is 'WhatsApp photo' plus the workspace-local day and time, with the type's extension", () => {
    // 03:44 UTC is 09:14 in Asia/Kolkata.
    expect(madeUpFileName(NOW, "image/jpeg")).toBe("WhatsApp photo 2026-12-22 0914.jpg");
    expect(madeUpFileName(NOW, "image/png")).toBe("WhatsApp photo 2026-12-22 0914.png");
    expect(madeUpFileName(NOW, "image/webp; charset=x")).toBe("WhatsApp photo 2026-12-22 0914.webp");
  });

  it("pads the time and moves past midnight with the zone", () => {
    expect(madeUpFileName(new Date("2026-12-22T19:00:00Z"), "image/jpeg")).toBe(
      "WhatsApp photo 2026-12-23 0030.jpg",
    );
  });

  it("numbers the later files of one message", () => {
    expect(madeUpFileName(NOW, "image/jpeg", 1)).toBe("WhatsApp photo 2026-12-22 0914 (2).jpg");
  });

  it("keeps an unusual type's own extension (the upload rules turn it away) and says 'file' for non-images", () => {
    expect(madeUpFileName(NOW, "image/heic")).toBe("WhatsApp photo 2026-12-22 0914.heic");
    expect(madeUpFileName(NOW, "video/mp4")).toBe("WhatsApp file 2026-12-22 0914.mp4");
    expect(madeUpFileName(NOW, "")).toBe("WhatsApp file 2026-12-22 0914");
  });
});

describe("the words", () => {
  it("one short reply for a file that is too large uses the real size and the limit enforced", () => {
    expect(photoReplyText({ key: "T-322", problem: "too_large", size: String(31 * MB) })).toBe(
      "That file is 31 MB. The limit is 25 MB, so it was not added to T-322. Add a link on the task instead.",
    );
    expect(photoReplyText({ key: "T-322", problem: "too_large" })).toContain("The limit is 25 MB");
  });

  it("one short reply for a type that is not allowed lists the allowed types", () => {
    expect(photoReplyText({ key: "T-322", problem: "type" })).toBe(
      "That type of file is not allowed, so it was not added to T-322. Allowed: PDF, PNG, JPG, GIF, WebP, Word, Excel, PowerPoint, CSV, text or MP4.",
    );
  });

  it("the S80 list words every photo reason", () => {
    const text = (reason: string) => reasonLabel("UNMATCHED", reason).text;
    expect(text(WHATSAPP_REASONS.photoNoTask)).toBe("Photo not stored: no task identified");
    expect(text(WHATSAPP_REASONS.photoTooLarge)).toBe("Photo not stored: too large (limit 25 MB)");
    expect(text(WHATSAPP_REASONS.photoType)).toBe("Photo not stored: file type not allowed");
    expect(text(WHATSAPP_REASONS.photoNoRights)).toBe("Photo not stored: sender cannot edit this task");
    expect(text(WHATSAPP_REASONS.photoClosed)).toBe("Photo not stored: task already completed");
    expect(text(WHATSAPP_REASONS.photoUnreadable)).toBe("Photo not stored: the file could not be read");
    for (const reason of PHOTO_REASONS) {
      expect(whatsappReasonLabel(reason)?.tone).toBe("warn");
    }
    expect(PHOTO_REASONS).toHaveLength(6);
  });

  it("History notes of a refused file round-trip, with a name that holds a bar", () => {
    const value = encodeFileNote("too_large", 31 * MB + 5, "a|b.mp4");
    expect(decodeFileNote(value)).toEqual({ problem: "too_large", size: 31 * MB + 5, name: "a|b.mp4" });
    expect(decodeFileNote("closed")).toBeNull();
    expect(decodeFileNote("file|bogus|1|x")).toBeNull();
    expect(fileNoteWords("too_large")).toBe("WhatsApp file not added: too large");
    expect(fileNoteWords("type")).toBe("WhatsApp file not added: file type not allowed");
  });

  it("each problem maps to its reason", () => {
    expect(photoReasonOf("too_large")).toBe("wa_photo_too_large");
    expect(photoReasonOf("type")).toBe("wa_photo_type");
    expect(photoReasonOf("no_rights")).toBe("wa_photo_no_rights");
    expect(photoReasonOf("unreadable")).toBe("wa_photo_unreadable");
  });

  it("a photo sent with no words is 'Photo added', never an Internal comment", () => {
    expect(reasonOf({ kind: "filesOnly" })).toBe("wa_photo_stored");
    expect(readAs("wa_photo_stored")).toBe("Photo added");
  });
});

describe("what a photo can do on a task (the attach and discard paths)", () => {
  const facts = { mayEdit: true, closed: false, dueDate: null, alreadyReported: false };
  it("is attached for someone who may edit an open task: the caption decides the rest", () => {
    expect(decideReply({ kind: "unclear" }, facts).kind).toBe("comment");
    expect(decideReply({ kind: "completion" }, facts).kind).toBe("report");
  });

  it("is discarded for no rights or a finished task, whatever the caption says", () => {
    expect(decideReply({ kind: "completion" }, { ...facts, mayEdit: false })).toEqual({
      kind: "refused",
      reason: "no_rights",
    });
    expect(decideReply({ kind: "unclear" }, { ...facts, closed: true })).toEqual({
      kind: "refused",
      reason: "closed",
    });
  });
});

describe("a message with only a photo is not 'empty'", () => {
  const base = (over: Partial<InboundMessage>): InboundMessage => ({
    channel: "WHATSAPP",
    externalId: "x",
    to: "",
    from: "+919000000000",
    subject: "",
    text: "",
    threadRef: null,
    attachments: [],
    authenticated: true,
    messageIdHeader: null,
    autoSubmitted: false,
    bulk: false,
    emptyReturnPath: false,
    ownNotification: false,
    receivedAt: NOW,
    ...over,
  });

  it("is read when it carries a file, and still empty without one", () => {
    expect(ignoreReason(base({}))).toBe("empty");
    expect(ignoreReason(base({ attachments: [{ name: "a.jpg", size: 1 }] }))).toBeNull();
  });

  it("an empty email with a file stays ignored (only WhatsApp is carved out)", () => {
    expect(
      ignoreReason(base({ channel: "EMAIL", attachments: [{ name: "a.jpg", size: 1 }] })),
    ).toBe("empty");
  });
});

describe("the fake adapter reads media", () => {
  const provider = createInboundWhatsAppProvider("fake");
  const from = "+919012345678";

  it("turns a photo with content into an attachment with a made-up name; the caption is the text", () => {
    const message = provider.normalise(
      {
        from,
        text: "T-322",
        media: [{ mimeType: "image/jpeg", contentBase64: Buffer.from("hello-photo").toString("base64") }],
      },
      NOW,
    );
    expect(message?.text).toBe("T-322");
    expect(message?.attachments).toHaveLength(1);
    expect(message?.attachments[0]).toMatchObject({
      name: "WhatsApp photo 2026-12-22 0914.jpg",
      size: 11,
    });
    expect(Buffer.from(message!.attachments[0].content!).toString()).toBe("hello-photo");
  });

  it("keeps a given name, takes a declared size when there is no content, and names later files", () => {
    const message = provider.normalise(
      {
        from,
        media: [
          { name: "walk.mp4", size: 31 * MB },
          { mimeType: "image/png", size: 5 },
          { mimeType: "image/png", size: 6 },
        ],
      },
      NOW,
    );
    expect(message?.attachments.map((a) => [a.name, a.size, a.content === undefined])).toEqual([
      ["walk.mp4", 31 * MB, true],
      ["WhatsApp photo 2026-12-22 0914 (2).png", 5, true],
      ["WhatsApp photo 2026-12-22 0914 (3).png", 6, true],
    ]);
  });

  it("refuses a media list that is not the right shape; no media is no attachment", () => {
    expect(provider.normalise({ from, media: "x" }, NOW)).toBeNull();
    expect(provider.normalise({ from, media: [1] }, NOW)).toBeNull();
    expect(provider.normalise({ from, media: [{ size: "big" }] }, NOW)).toBeNull();
    expect(provider.normalise({ from, text: "hi" }, NOW)?.attachments).toEqual([]);
  });
});
