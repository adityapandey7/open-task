// E10 S88: how a WhatsApp message names its task, what the registered-number rule
// is, and how the adapter turns a webhook body into the channel-agnostic message.
import { describe, expect, it } from "vitest";
import { createInboundWhatsAppProvider } from "../../src/server/inbound/whatsapp-provider";
import { parseReply } from "../../src/lib/reply-parser";
import { mayReadReplies } from "../../src/lib/whatsapp-consent";
import {
  extractTextTaskRef,
  maskPhone,
  whatsappReasonLabel,
  WHATSAPP_REASONS,
} from "../../src/lib/whatsapp-reply";
import { reasonLabel } from "../../src/lib/capture";

describe("extractTextTaskRef", () => {
  it("reads 'T-322 Done' as task 322 and the words Done", () => {
    expect(extractTextTaskRef("T-322 Done")).toEqual({ number: 322, rest: "Done" });
    expect(parseReply(extractTextTaskRef("T-322 Done")!.rest)).toEqual({ kind: "completion" });
  });

  it("finds the ID in front, behind or inside the words, with a # or a colon", () => {
    expect(extractTextTaskRef("done T-5")?.number).toBe(5);
    expect(extractTextTaskRef("#t-12: Need 2 more days")).toEqual({
      number: 12,
      rest: "Need 2 more days",
    });
    expect(extractTextTaskRef("please T-9, need two more days")?.rest).toBe(
      "please need two more days",
    );
  });

  it("takes the first ID only", () => {
    expect(extractTextTaskRef("T-1 and T-2 done")?.number).toBe(1);
  });

  it("is not fooled by lookalikes", () => {
    expect(extractTextTaskRef("Done")).toBeNull();
    expect(extractTextTaskRef("sent to AT-322")).toBeNull();
    expect(extractTextTaskRef("T-0 done")).toBeNull();
    expect(extractTextTaskRef("T-322abc done")).toBeNull();
    expect(extractTextTaskRef("T- done")).toBeNull();
  });
});

describe("the words WhatsApp adds", () => {
  it("names the three reasons the S80 list shows", () => {
    expect(whatsappReasonLabel(WHATSAPP_REASONS.notRegistered)?.text).toBe("Number not registered");
    expect(whatsappReasonLabel(WHATSAPP_REASONS.idRequested)?.text).toBe(
      "No task identified: ID requested",
    );
    expect(whatsappReasonLabel(WHATSAPP_REASONS.idNoReply)?.text).toBe(
      "No task identified, no reply sent",
    );
    expect(whatsappReasonLabel("no_match")).toBeNull();
  });

  it("reuses the email reasons for everything else", () => {
    expect(reasonLabel("REJECTED_SENDER", WHATSAPP_REASONS.notRegistered).text).toBe(
      "Number not registered",
    );
    expect(reasonLabel("REJECTED_SENDER", "rate_sender").text).toBe(
      "Too many messages (limit 20 an hour)",
    );
    expect(reasonLabel("UNMATCHED", "reply_closed").text).toBe(
      "Reply not applied: task already completed",
    );
  });

  it("masks a number to its last four digits", () => {
    expect(maskPhone("+919876543210")).toBe("+91 \u2022\u2022\u2022\u2022\u2022 \u20223210");
    expect(maskPhone("+442079460958")).toBe("\u2022\u2022\u2022\u2022\u2022 \u20220958");
    expect(maskPhone("+919876543210")).not.toContain("98765");
  });
});

describe("mayReadReplies", () => {
  const on = {
    phone: "+919876543210",
    whatsappOptInAt: new Date("2026-12-14T10:00:00Z"),
    whatsappOptOutAt: null,
  };

  it("needs WhatsApp on AND the replies text reviewed", () => {
    expect(mayReadReplies({ ...on, whatsappRepliesReviewedAt: new Date() })).toBe(true);
    // Opted in under the old text: not reviewed yet.
    expect(mayReadReplies({ ...on, whatsappRepliesReviewedAt: null })).toBe(false);
    expect(mayReadReplies(on)).toBe(false);
  });

  it("is a no for an opt-out, a missing number and nobody", () => {
    const reviewed = new Date();
    expect(
      mayReadReplies({
        ...on,
        whatsappOptOutAt: new Date("2026-12-20T10:00:00Z"),
        whatsappRepliesReviewedAt: reviewed,
      }),
    ).toBe(false);
    expect(mayReadReplies({ ...on, phone: null, whatsappRepliesReviewedAt: reviewed })).toBe(false);
    expect(mayReadReplies(null)).toBe(false);
  });
});

describe("the inbound WhatsApp adapter", () => {
  const adapter = createInboundWhatsAppProvider("fake");
  const now = new Date("2026-12-22T09:00:00Z");

  it("normalises the fake body to the channel-agnostic message", () => {
    const message = adapter.normalise(
      { from: "98765 43210", text: "Done", messageId: "wamid.in-1", quotedMessageId: "wamid.out-1" },
      now,
    );
    expect(message).toMatchObject({
      channel: "WHATSAPP",
      externalId: "wamid.in-1",
      from: "+919876543210",
      text: "Done",
      threadRef: "wamid.out-1",
      subject: "",
      attachments: [],
      authenticated: true,
      receivedAt: now,
    });
  });

  it("refuses a body of the wrong shape", () => {
    expect(adapter.normalise(null, now)).toBeNull();
    expect(adapter.normalise([], now)).toBeNull();
    expect(adapter.normalise({ text: "Done" }, now)).toBeNull();
    expect(adapter.normalise({ from: "not a number" }, now)).toBeNull();
    expect(adapter.normalise({ from: "+919876543210", text: 5 }, now)).toBeNull();
  });

  it("knows only the fake provider", () => {
    expect(() => createInboundWhatsAppProvider("other")).toThrow(/WHATSAPP_PROVIDER/);
  });
});
