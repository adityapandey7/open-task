// E11 S98: which of Meta's webhook calls are believed, what a payload becomes, and
// how a photo is fetched. The payloads have the shape of the examples in Meta's
// documentation. Nothing here opens a connection.
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchMetaMedia,
  handshakeAnswer,
  isSignedByMeta,
  readMetaPayload,
} from "../../src/server/inbound/whatsapp-meta";
import { ingestWhatsApp } from "../../src/server/inbound/whatsapp";
import { messageRef } from "../../src/server/whatsapp/meta";
import { POST } from "../../src/app/api/inbound/whatsapp/route";

// Only the last test calls the route; what the rules do is in the integration tests.
vi.mock("../../src/server/inbound/whatsapp", () => ({ ingestWhatsApp: vi.fn() }));

const OURS = "106540352242922";
const FROM = "16505551234";
const NOW = new Date("2026-12-23T10:00:00Z");
const SENT_AT = 1766458260; // 2025-12-23T02:51:00Z

const payload = (value: Record<string, unknown>, id = OURS, field = "messages") => ({
  object: "whatsapp_business_account",
  entry: [
    {
      id: "102290129340398",
      changes: [
        {
          field,
          value: {
            messaging_product: "whatsapp",
            metadata: { display_phone_number: "15550783881", phone_number_id: id },
            ...value,
          },
        },
      ],
    },
  ],
});
const item = (over: Record<string, unknown>) => ({
  from: FROM,
  id: "wamid.in-1",
  timestamp: String(SENT_AT),
  ...over,
});
const read = (...messages: Record<string, unknown>[]) =>
  readMetaPayload(payload({ messages }), NOW, OURS).messages;
const one = (over: Record<string, unknown>) => read(item(over))[0]!;

describe("the signature", () => {
  const secret = "app-secret";
  const body = '{"object":"whatsapp_business_account","text":"caf\u00e9"}';
  const sign = (text: string, key = secret) =>
    `sha256=${createHmac("sha256", key).update(text).digest("hex")}`;

  it("accepts the body as it was signed", () => {
    expect(isSignedByMeta(sign(body), body, secret)).toBe(true);
  });

  it("refuses another body, another secret, and a missing or malformed signature", () => {
    expect(isSignedByMeta(sign(body), `${body} `, secret)).toBe(false);
    const good = sign(body);
    for (const bad of [
      null,
      "",
      "sha256=",
      good.slice(7),
      good.replace("sha256=", "sha1="),
      good.slice(0, -1),
      `${good}0`,
      sign(body, "another"),
    ]) {
      expect(isSignedByMeta(bad, body, secret)).toBe(false);
    }
  });

  it("an unset or empty secret accepts nothing, not even a body signed with an empty key", () => {
    vi.stubEnv("WHATSAPP_APP_SECRET", undefined);
    expect(isSignedByMeta(sign(body, ""), body)).toBe(false);
    vi.unstubAllEnvs();
    expect(isSignedByMeta(sign(body, ""), body, "")).toBe(false);
  });
});

describe("the check of the address", () => {
  const query = (over: Record<string, string> = {}) =>
    new URLSearchParams({
      "hub.mode": "subscribe",
      "hub.challenge": "1158201444",
      "hub.verify_token": "chosen",
      ...over,
    });

  it("answers the challenge for our token only", () => {
    expect(handshakeAnswer(query(), "chosen")).toBe("1158201444");
    expect(handshakeAnswer(query({ "hub.verify_token": "other" }), "chosen")).toBeNull();
    expect(handshakeAnswer(query({ "hub.mode": "unsubscribe" }), "chosen")).toBeNull();
    expect(handshakeAnswer(new URLSearchParams(), "chosen")).toBeNull();
    expect(handshakeAnswer(query({ "hub.verify_token": "" }), "")).toBeNull();
  });
});

describe("messages", () => {
  it("a reply becomes the message that the rules of S88 read", () => {
    const made = one({
      type: "text",
      text: { body: "Done" },
      context: { from: "15550783881", id: "wamid.out-1" },
    });
    expect(made).toEqual({
      media: null,
      message: {
        channel: "WHATSAPP",
        externalId: messageRef("wamid.in-1"),
        to: "",
        from: `+${FROM}`,
        fromName: null,
        subject: "",
        text: "Done",
        threadRef: messageRef("wamid.out-1"),
        attachments: [],
        authenticated: true,
        messageIdHeader: null,
        autoSubmitted: false,
        bulk: false,
        emptyReturnPath: false,
        ownNotification: false,
        receivedAt: new Date(SENT_AT * 1000),
      },
    });
  });

  it("takes the sender with a plus sign too, and no quote from a forwarded message", () => {
    const { message } = one({
      from: `+${FROM}`,
      type: "text",
      text: { body: "x" },
      context: { forwarded: true },
    });
    expect(message).toMatchObject({ from: `+${FROM}`, threadRef: null });
  });

  it("a tapped button counts as its words", () => {
    expect(one({ type: "button", button: { payload: "p", text: "Done" } }).message.text).toBe("Done");
    for (const kind of ["button_reply", "list_reply"]) {
      const interactive = { type: kind, [kind]: { id: "1", title: "Need 2 more days" } };
      expect(one({ type: "interactive", interactive }).message.text).toBe("Need 2 more days");
    }
  });

  it("a photo or file has its caption as text and a name; the file is only named, not fetched", () => {
    const image = one({
      type: "image",
      image: { id: "1003383421387256", mime_type: "image/jpeg", sha256: "x", caption: "T-9 Done" },
    });
    expect(image.message.text).toBe("T-9 Done");
    expect(image.media).toEqual({
      id: "1003383421387256",
      name: expect.stringMatching(/^WhatsApp photo 2025-12-23 \d{4}\.jpg$/),
    });
    expect(image.message.attachments).toEqual([{ name: image.media!.name, size: 0 }]);
    const document = one({
      type: "document",
      document: { id: "5", mime_type: "application/pdf", filename: "brief.pdf" },
    });
    expect(document.media).toEqual({ id: "5", name: "brief.pdf" });
    expect(document.message.text).toBe("");
  });

  it("leaves out what it does not know or cannot use, and keeps the rest", () => {
    const text = { type: "text", text: { body: "x" } };
    expect(
      read(
        item({ type: "sticker", sticker: { id: "1" } }),
        item({ type: "reaction", reaction: { message_id: "wamid.1", emoji: "x" } }),
        item({ type: "location", location: {} }),
        item({ type: "unsupported", errors: [{ code: 131051 }] }),
        item({ type: "system", system: {} }),
        item({ type: "interactive", interactive: { type: "nfm_reply" } }),
        item({ type: "toString" }),
        item({}),
        // A person with a WhatsApp username: the number is not told.
        { ...item(text), from: undefined, from_user_id: "US.1" },
        { ...item(text), from: "abc" },
        { ...item(text), id: undefined },
        { ...item(text), group_id: "g" },
        item({ ...text, id: "wamid.good" }),
      ).map(({ message }) => message.externalId),
    ).toEqual([messageRef("wamid.good")]);
  });

  it("reads every message of a batch, and nothing for another number or field", () => {
    const messages = [item({ type: "text", text: { body: "x" } })];
    const batch = payload({ messages });
    const twice = { ...batch, entry: [...batch.entry, ...batch.entry] };
    expect(readMetaPayload(twice, NOW, OURS).messages).toHaveLength(2);
    expect(readMetaPayload(payload({ messages }, "another"), NOW, OURS).messages).toEqual([]);
    expect(readMetaPayload(payload({ messages }, OURS, "history"), NOW, OURS).messages).toEqual([]);
    expect(readMetaPayload(batch, NOW, "").messages).toEqual([]);
    for (const body of [null, 4, "x", [], {}, { entry: 4 }, { entry: [null, { changes: [4, {}] }] }]) {
      expect(readMetaPayload(body, NOW, OURS)).toEqual({ messages: [], reports: [] });
    }
  });

  it("a time that is no time is now", () => {
    for (const timestamp of [undefined, "x", "-5", "99999999999999"]) {
      expect(one({ timestamp, type: "text", text: { body: "x" } }).message.receivedAt).toEqual(NOW);
    }
  });
});

it("when one message cannot be taken in, the rest still is, and a 500 asks Meta to send it again", async () => {
  vi.stubEnv("WHATSAPP_PROVIDER", "meta");
  vi.stubEnv("WHATSAPP_APP_SECRET", "app-secret");
  vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", OURS);
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.mocked(ingestWhatsApp)
    .mockRejectedValueOnce(new Error(`no database for +${FROM}`))
    .mockResolvedValue({ status: "ignored" });
  const text = { type: "text", text: { body: "x" } };
  const body = JSON.stringify(payload({ messages: [item(text), item({ ...text, id: "wamid.in-2" })] }));
  const call = () =>
    POST(
      new Request("http://app.example.test/api/inbound/whatsapp", {
        method: "POST",
        headers: {
          "x-hub-signature-256": `sha256=${createHmac("sha256", "app-secret").update(body).digest("hex")}`,
        },
        body,
      }),
    );
  try {
    expect((await call()).status).toBe(500);
    expect(ingestWhatsApp).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(log.mock.calls)).not.toContain(FROM);
    expect((await call()).status).toBe(200);
  } finally {
    vi.unstubAllEnvs();
    log.mockRestore();
  }
});

describe("statuses", () => {
  const reports = (...statuses: Record<string, unknown>[]) =>
    readMetaPayload(payload({ statuses }), NOW, OURS).reports;
  const status = (over: Record<string, unknown>) => ({
    id: "wamid.out-1",
    timestamp: String(SENT_AT),
    recipient_id: FROM,
    biz_opaque_callback_data: "row_1",
    ...over,
  });

  it("a failure has its reason, without a number", () => {
    const errors = [
      {
        code: 131026,
        title: "Message undeliverable",
        message: "Message undeliverable",
        error_data: { details: "Not to 16505551234." },
      },
    ];
    expect(reports(status({ status: "failed", errors }))).toEqual([
      {
        key: "row_1",
        messageId: messageRef("wamid.out-1"),
        failure: "Not delivered. 131026: Message undeliverable: Not to [number].",
      },
    ]);
    expect(reports(status({ status: "failed" }))[0]!.failure).toBe("Not delivered.");
  });

  it("sent, delivered and read say that it went out; anything else says nothing", () => {
    for (const known of ["sent", "delivered", "read"]) {
      expect(reports(status({ status: known }))[0]).toMatchObject({ failure: null });
    }
    expect(reports(status({ status: "played" }), status({}), { status: "failed" })).toEqual([]);
  });
});

describe("fetching a photo", () => {
  const URL_AT_META = "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=5&hash=x";
  const media = { id: "5", name: "photo.jpg" };
  const info = (over: Record<string, unknown> = {}) =>
    Response.json({ messaging_product: "whatsapp", url: URL_AT_META, file_size: "3", id: "5", ...over });
  const bytes = new Uint8Array([1, 2, 3]);
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("asks for its address and downloads it there, with the token and without following a redirect", async () => {
    fetchMock.mockResolvedValueOnce(info()).mockResolvedValueOnce(new Response(bytes));
    expect(await fetchMetaMedia(media, "token")).toEqual({ name: "photo.jpg", size: 3, content: bytes });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://graph.facebook.com/v27.0/5",
      URL_AT_META,
    ]);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init).toMatchObject({ redirect: "error", headers: { Authorization: "Bearer token" } });
    }
  });

  it.each([
    "https://lookaside.fbsbx.com.evil.test/x",
    "https://evil.test/lookaside.fbsbx.com",
    "https://lookaside.fbsbx.com@evil.test/x",
    "https://lookaside.fbsbx.com:8443/x",
    "http://lookaside.fbsbx.com/x",
    "http://169.254.169.254/",
    "file:///etc/passwd",
    "",
  ])("never sends the token to %s", async (url) => {
    fetchMock.mockImplementation(async () => info({ url }));
    expect(await fetchMetaMedia(media, "token")).toEqual({ name: "photo.jpg", size: 0 });
    for (const [asked] of fetchMock.mock.calls) {
      expect(asked).toBe("https://graph.facebook.com/v27.0/5");
    }
  });

  it("an id cannot lead to another address", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 404 }));
    await fetchMetaMedia({ id: "../me?x=", name: "a.jpg" }, "token");
    expect(fetchMock.mock.calls[0]![0]).toBe("https://graph.facebook.com/v27.0/..%2Fme%3Fx%3D");
  });

  it("does not download a file that is announced as too large, and stops at one that turns out so", async () => {
    const tooMuch = 25 * 1024 * 1024 + 1;
    fetchMock.mockResolvedValueOnce(info({ file_size: tooMuch }));
    expect(await fetchMetaMedia(media, "token")).toEqual({ name: "photo.jpg", size: tooMuch });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    let chunks = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunks += 1;
        controller.enqueue(new Uint8Array(1024 * 1024));
      },
    });
    fetchMock.mockResolvedValueOnce(info()).mockResolvedValueOnce(new Response(endless));
    const file = await fetchMetaMedia(media, "token");
    expect(file.size).toBeGreaterThan(25 * 1024 * 1024);
    expect(file).not.toHaveProperty("content");
    expect(chunks).toBeLessThan(30);
  });

  it("asks for a new address once when the first no longer works, then says that it could not be read", async () => {
    fetchMock
      .mockResolvedValueOnce(info())
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(info())
      .mockResolvedValueOnce(new Response(bytes));
    expect(await fetchMetaMedia(media, "token")).toMatchObject({ size: 3 });

    fetchMock.mockReset();
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    expect(await fetchMetaMedia(media, "token")).toEqual({ name: "photo.jpg", size: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
