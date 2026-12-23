// E10 S81: the pure parts of the inbound pipeline.
import { describe, expect, it } from "vitest";
import {
  addressOf,
  dedupeKey,
  hashSender,
  htmlToText,
  ignoreReason,
  rateLimit,
  tokenFromAddress,
  type InboundMessage,
} from "../../src/lib/inbound";
import { newCaptureToken } from "../../src/lib/capture";
import { isInboundAuthorized, readLimited } from "../../src/server/inbound/auth";
import {
  createInboundProvider,
  FakeInboundProvider,
} from "../../src/server/inbound/provider";

const NOW = new Date("2026-12-21T09:00:00Z");
const message = (over: Partial<InboundMessage> = {}): InboundMessage => ({
  channel: "EMAIL",
  externalId: "m-1",
  to: "capture+x@in.example.test",
  from: "a@b.example",
  subject: "Hello",
  text: "Body",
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

describe("dedupeKey", () => {
  it("is the same for the same provider id and differs by workspace", () => {
    expect(dedupeKey("w1", message())).toBe(dedupeKey("w1", message({ text: "other" })));
    expect(dedupeKey("w1", message())).not.toBe(dedupeKey("w2", message()));
    expect(dedupeKey("w1", message())).not.toBe(dedupeKey("w1", message({ externalId: "m-2" })));
  });
  it("falls back to the Message-ID header, then to sender, subject, date and body", () => {
    const header = message({ externalId: null, messageIdHeader: "<a@x>" });
    expect(dedupeKey("w", header)).toBe(dedupeKey("w", { ...header, text: "different" }));
    const bare = message({ externalId: null });
    expect(dedupeKey("w", bare)).toBe(dedupeKey("w", { ...bare }));
    expect(dedupeKey("w", bare)).not.toBe(dedupeKey("w", { ...bare, text: "different" }));
    expect(dedupeKey("w", bare)).not.toBe(dedupeKey("w", { ...bare, subject: "Else" }));
  });
});

describe("rateLimit", () => {
  it("limits a sender at 20 and a workspace at 60 an hour", () => {
    expect(rateLimit({ workspace: 59, sender: 19 })).toBeNull();
    expect(rateLimit({ workspace: 10, sender: 20 })).toBe("rate_sender");
    expect(rateLimit({ workspace: 60, sender: 1 })).toBe("rate_workspace");
  });
});

describe("helpers", () => {
  it("reads an address out of a From header and hashes it case-insensitively", () => {
    expect(addressOf('"Ann" <Ann@Client.Example>')).toBe("ann@client.example");
    expect(addressOf("nonsense")).toBeNull();
    expect(hashSender(" A@B.example ")).toBe(hashSender("a@b.example"));
    expect(hashSender("a@b.example")).toMatch(/^[0-9a-f]{64}$/);
  });
  it("finds the token only in a well-formed capture address", () => {
    const token = newCaptureToken();
    expect(tokenFromAddress(`Capture <capture+${token}@in.x.example>`)).toBe(token);
    expect(tokenFromAddress(`capture+${token.toUpperCase()}@in.x.example`)).toBe(token);
    expect(tokenFromAddress("capture+short@in.x.example")).toBeNull();
    expect(tokenFromAddress("someone@in.x.example")).toBeNull();
  });
  it("strips HTML to text without keeping scripts or links", () => {
    expect(htmlToText("<p>Hi &amp; bye</p><script>alert(1)</script><a href='http://x'>go</a>")).toBe(
      "Hi & bye\ngo",
    );
    expect(
      htmlToText("<STYLE>p{}</style ><script>x</style>y</script>a \t<br/>\t b<div>c</div>\n \n\n\nd <script>1 < 2"),
    ).toBe("a\nbc\n\nd 1 < 2");
  });
  it("is quick with HTML made to be slow (E11 S97)", () => {
    const started = Date.now();
    for (const part of ["<script", "<style><script", "<", "</p", " ", "\t \n", "<br ", "&nbsp;"]) {
      htmlToText(`${part.repeat(300_000)}x`);
    }
    // It was minutes; a second or so on a slow machine now.
    expect(Date.now() - started).toBeLessThan(10_000);
  });
  it("ignores automatic, bulk, bounce, own and empty mail", () => {
    expect(ignoreReason(message())).toBeNull();
    expect(ignoreReason(message({ autoSubmitted: true }))).toBe("auto_mail");
    expect(ignoreReason(message({ bulk: true }))).toBe("auto_mail");
    expect(ignoreReason(message({ emptyReturnPath: true }))).toBe("auto_mail");
    expect(ignoreReason(message({ ownNotification: true }))).toBe("own_mail");
    expect(ignoreReason(message({ subject: " ", text: "" }))).toBe("empty");
  });
});

describe("the fake provider", () => {
  const provider = new FakeInboundProvider();
  it("normalises a request", () => {
    const got = provider.normalise(
      {
        to: "capture+x@in.example.test",
        from: "Ann <ANN@b.example>",
        subject: "S",
        html: "<b>Hi</b>",
        messageId: "id-1",
        authenticated: false,
        inReplyTo: "<t@x>",
        headers: { "Auto-Submitted": "auto-replied", Precedence: "bulk", "Return-Path": "<>" },
        attachments: [{ name: "a.pdf", size: 5 }],
      },
      NOW,
    );
    expect(got).toMatchObject({
      channel: "EMAIL",
      externalId: "id-1",
      from: "ann@b.example",
      text: "Hi",
      threadRef: "<t@x>",
      authenticated: false,
      autoSubmitted: true,
      bulk: true,
      emptyReturnPath: true,
      attachments: [{ name: "a.pdf", size: 5 }],
    });
  });
  it("is authenticated unless told otherwise, and Auto-Submitted: no is not automatic", () => {
    const got = provider.normalise(
      { to: "t", from: "a@b.example", headers: { "auto-submitted": "no" } },
      NOW,
    );
    expect(got?.authenticated).toBe(true);
    expect(got?.autoSubmitted).toBe(false);
  });
  it("refuses a bad shape", () => {
    for (const body of [null, [], "x", {}, { to: "t" }, { to: "t", from: "nope" }, { to: 1, from: "a@b.example" }, { to: "t", from: "a@b.example", authenticated: "yes" }, { to: "t", from: "a@b.example", attachments: "x" }]) {
      expect(provider.normalise(body, NOW)).toBeNull();
    }
  });
  it("is the default provider and unknown names throw", () => {
    expect(createInboundProvider()).toBeInstanceOf(FakeInboundProvider);
    expect(() => createInboundProvider("nope")).toThrow(/INBOUND_PROVIDER/);
  });
});

describe("the secret", () => {
  it("accepts only the exact bearer value, and never an unset secret", () => {
    expect(isInboundAuthorized("Bearer s3cret", "s3cret")).toBe(true);
    expect(isInboundAuthorized("Bearer s3cret!", "s3cret")).toBe(false);
    expect(isInboundAuthorized("s3cret", "s3cret")).toBe(false);
    expect(isInboundAuthorized(null, "s3cret")).toBe(false);
    expect(isInboundAuthorized("Bearer ", "")).toBe(false);
    expect(isInboundAuthorized("Bearer x", undefined)).toBe(false);
  });
  it("reads at most the limit", async () => {
    const make = (n: number) =>
      new Request("http://x.test/", { method: "POST", body: "a".repeat(n) });
    expect(await readLimited(make(10), 10)).toBe("a".repeat(10));
    expect(await readLimited(make(11), 10)).toBeNull();
  });
});
