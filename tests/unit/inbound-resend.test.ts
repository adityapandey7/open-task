// E11 S97: what is asked of Resend for a received email, what becomes of the
// answer, and whose mail is believed. Nothing here opens a connection.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newCaptureToken } from "../../src/lib/capture";
import { MAX_FILE_BYTES } from "../../src/lib/deliverable";
import { MAX_EMAIL_BYTES } from "../../src/lib/inbound";
import { createInboundProvider } from "../../src/server/inbound/provider";
import { replyAddressFor } from "../../src/server/inbound/reply-address";
import { ResendInboundProvider } from "../../src/server/inbound/resend";
import { file, receivedEvent, resendWith, type TestMail } from "../support/resend-inbound";

const API_KEY = "re_test_not_a_key";
const NOW = new Date("2026-12-23T10:00:02Z");
const provider = new ResendInboundProvider(API_KEY);
const bytes = (text: string) => new Uint8Array(Buffer.from(text));

const fetchMock = vi.fn<typeof fetch>();
const log = vi.spyOn(console, "error");
beforeEach(() => {
  fetchMock.mockReset();
  log.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const mail = (over: Partial<TestMail> = {}): TestMail => ({
  id: randomUUID(),
  to: `capture+${newCaptureToken()}@in.example.test`,
  from: "dana@client.example",
  ...over,
});
/** Receives a mail that Resend has. */
async function receive(one: TestMail) {
  fetchMock.mockImplementation(resendWith(one));
  return (await provider.receive(receivedEvent(one), NOW))!;
}
const asked = () => fetchMock.mock.calls.map(([url]) => String(url));

describe("the mail as our own message", () => {
  it("fetches the content with the key and maps every field", async () => {
    const one = mail({
      email: {
        headers: {
          From: '"Dana Whitfield" <dana@client.example>',
          "In-Reply-To": "<earlier@mail.example>",
          "return-path": "dana@client.example",
        },
      },
    });
    expect(await receive(one)).toEqual([
      {
        channel: "EMAIL",
        externalId: `<${one.id}@mail.example>`,
        to: one.to,
        from: "dana@client.example",
        fromName: "Dana Whitfield",
        subject: "Banner for the sale",
        text: "Please make it blue.",
        threadRef: "<earlier@mail.example>",
        attachments: [],
        authenticated: true,
        messageIdHeader: `<${one.id}@mail.example>`,
        autoSubmitted: false,
        bulk: false,
        emptyReturnPath: false,
        ownNotification: false,
        receivedAt: NOW,
      },
    ]);
    const [[url, init]] = fetchMock.mock.calls;
    expect(url).toBe(`https://api.resend.com/emails/receiving/${one.id}?html_format=cid`);
    expect(init).toMatchObject({
      headers: { Authorization: `Bearer ${API_KEY}`, "User-Agent": "open-task" },
      redirect: "error",
    });
    expect(init!.signal).toBeInstanceOf(AbortSignal);
  });

  it("takes the plain text when there is some, and the references when there is no In-Reply-To", async () => {
    const [got] = await receive(mail({ email: { text: "Plain", headers: { references: "<a@x> <b@x>" } } }));
    expect(got).toMatchObject({ text: "Plain", threadRef: "<a@x> <b@x>", fromName: null });
  });

  it("sees automatic mail, bounces and our own notifications", async () => {
    const headers = {
      "auto-submitted": "auto-replied",
      precedence: "bulk",
      "return-path": "",
      "x-opentask-notification": "assigned",
    };
    expect((await receive(mail({ email: { headers } })))[0]).toMatchObject({
      autoSubmitted: true,
      bulk: true,
      emptyReturnPath: true,
      ownNotification: true,
    });
  });

  it("missing parts are empty, and a Message-ID that cannot be stored is not used", async () => {
    const one = mail({
      email: { subject: null, html: null, headers: null, message_id: "<a\u0000b@x>", attachments: null },
    });
    expect((await receive(one))[0]).toMatchObject({
      subject: "",
      text: "",
      externalId: one.id,
      messageIdHeader: null,
      attachments: [],
    });
  });
});

describe("whom it is for", () => {
  it("finds our address in to, received_for, cc and bcc, and makes one message for each", async () => {
    const [a, b] = [mail().to, mail().to];
    const list = { to: ["team@agency.example"], received_for: [a], cc: [`X <${b}>`, a], bcc: [b.toUpperCase()] };
    expect((await receive(mail({ data: list }))).map((one) => one.to)).toEqual([a, b]);
  });

  it("knows a reply address by its signature", async () => {
    vi.stubEnv("REPLY_TOKEN_SECRET", "s".repeat(40));
    const to = replyAddressFor({ workspaceId: randomUUID(), number: 7 })!;
    expect(await receive(mail({ to }))).toHaveLength(1);
    expect(await receive(mail({ to: to.replace(/[0-9a-f]{16}@/, "0123456789abcdef@") }))).toEqual([]);
  });

  it("does not even fetch mail for no address of ours, nor for another event", async () => {
    for (const to of ["team@in.example.test", "capture+short@in.example.test", `${"x".repeat(400)}@x.test`]) {
      expect(await receive(mail({ to }))).toEqual([]);
    }
    expect(await receive(mail({ data: { to: "text", received_for: 4, cc: null, bcc: [4, null] } }))).toEqual([]);
    expect(await provider.receive({ ...receivedEvent(mail()), type: "email.sent" }, NOW)).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("an event that is not what the documentation says is refused, and its id never becomes a path", async () => {
    for (const body of [
      null, 4, "text", [],
      { type: "email.received" },
      { type: "email.received", data: {} },
      receivedEvent(mail({ data: { email_id: "../domains" } })),
    ]) {
      expect(await provider.receive(body, NOW)).toBeNull();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("the sender", () => {
  const authenticated = async (email: Record<string, unknown>) =>
    (await receive(mail({ email })))[0].authenticated;

  it("is believed when DMARC passed, by SPF or by DKIM", async () => {
    expect(await authenticated({ authentication: { spf: "gray", dkim: "pass", dmarc: "pass" } })).toBe(true);
    expect(await authenticated({ authentication: { spf: "pass", dkim: "gray", dmarc: "pass" } })).toBe(true);
  });

  it.each([
    ["failed", { spf: "fail", dkim: "fail", dmarc: "fail" }],
    // SPF passed for the envelope sender, the signature was another domain's.
    ["another domain passed SPF", { spf: "pass", dkim: "gray", dmarc: "fail" }],
    ["another domain passed SPF, and From has no DMARC record", { spf: "pass", dkim: "gray", dmarc: "gray" }],
    ["DMARC was not evaluated", { spf: "pass", dkim: "pass", dmarc: "gray" }],
    ["not processed", { spf: "pass", dkim: "pass", dmarc: "processing_failed" }],
    ["unknown", { spf: "pass", dkim: "pass", dmarc: "unknown" }],
    ["disabled", { spf: "disabled", dkim: "disabled", dmarc: "disabled" }],
    ["another case", { dmarc: "PASS" }],
    ["no DMARC result", { spf: "pass", dkim: "pass" }],
    ["not a word", { dmarc: true }],
    ["a list", ["pass"]],
    ["only a word", "pass"],
    ["null", null],
    ["missing", undefined],
  ])("is not believed when the result is: %s", async (_name, authentication) => {
    expect(await authenticated({ authentication })).toBe(false);
  });

  it("a forged Authentication-Results header changes nothing", async () => {
    const claim = "mx.resend.com; spf=pass; dkim=pass header.d=client.example; dmarc=pass";
    const headers = {
      from: "Dana <dana@client.example>",
      "authentication-results": claim,
      "arc-authentication-results": `i=1; ${claim}`,
      authentication: "pass",
      dmarc: "pass",
    };
    expect(await authenticated({ headers, authentication: null })).toBe(false);
    expect(await authenticated({ headers, authentication: { spf: "fail", dkim: "fail", dmarc: "fail" } })).toBe(false);
  });

  it("is the address Resend checked, not one in the From text", async () => {
    const headers = { from: '"Boss <boss@agency.example>" <dana@client.example>' };
    expect((await receive(mail({ email: { headers } })))[0].from).toBe("dana@client.example");
    expect(await receive(mail({ email: { from: "" } }))).toEqual([]);
  });

  it("an unverified one cannot take the Message-ID of a real mail", async () => {
    const one = mail({ email: { authentication: null, message_id: "<real@client.example>" } });
    expect((await receive(one))[0].externalId).toBe(one.id);
  });
});

describe("the files", () => {
  it("come from Resend's file host without the key, once for all addresses", async () => {
    const files = [file("brief.pdf", bytes("%PDF-1.7 brief")), file(null, bytes("x"))];
    const one = mail({ files });
    const messages = await receive({ ...one, data: { cc: [mail().to] } });
    // Not before the message may be read.
    expect(asked()).toHaveLength(1);
    expect(messages[0].attachments).toEqual([{ name: "brief.pdf", size: 14 }, { name: "", size: 1 }]);

    const [got] = await Promise.all(messages.map((message) => message.fetchFiles!()));
    expect(got.map(({ name, size, content }) => [name, size, Buffer.from(content!).toString()])).toEqual([
      ["brief.pdf", 14, "%PDF-1.7 brief"],
      ["", 1, "x"],
    ]);
    expect(asked()).toHaveLength(4);
    for (const [url, init] of fetchMock.mock.calls.slice(2)) {
      expect(String(url)).toMatch(/^https:\/\/cdn\.resend\.app\//);
      expect(init!.headers).toEqual({ "User-Agent": "open-task" });
      expect(init!.redirect).toBe("error");
    }
  });

  it.each([
    "https://cdn.resend.app.evil.example/a",
    "https://evil.example/cdn.resend.app",
    "https://cdn.resend.app@evil.example/a",
    "https://user:word@cdn.resend.app/a",
    "https://cdn.resend.app:8443/a",
    "http://cdn.resend.app/a",
    "http://169.254.169.254/latest/meta-data",
    "file:///etc/passwd",
    "nonsense",
  ])("are not fetched from %s", async (url) => {
    const [message] = await receive(mail({ files: [file("a.pdf", bytes("%PDF-1.7"), { url })] }));
    expect(await message.fetchFiles!()).toEqual([{ name: "a.pdf", size: 8 }]);
    expect(asked()).toHaveLength(2);
    expect(log.mock.calls.join()).toContain("event=inbound-file-not-fetched code=host_");
  });

  it("over the limit are not fetched, or not to the end, and keep what makes the task say so", async () => {
    const files = [
      file("big.pdf", bytes("x"), { size: MAX_FILE_BYTES + 1 }),
      file("liar.pdf", new Uint8Array(MAX_FILE_BYTES + 1), { size: 10 }),
      file("ok.pdf", bytes("%PDF-1.7")),
    ];
    const [message] = await receive(mail({ files }));
    const got = await message.fetchFiles!();
    expect(got.map(({ size, content }) => [size, content !== undefined])).toEqual([
      [MAX_FILE_BYTES + 1, false],
      [MAX_FILE_BYTES + 1, false],
      [8, true],
    ]);
    expect(asked()).toHaveLength(4);
  });

  it("together are at most 40 MB", async () => {
    const half = new Uint8Array(21 * 1024 * 1024);
    const [message] = await receive(mail({ files: [file("a.mp4", half), file("b.mp4", half), file("c.txt", bytes("c"))] }));
    expect((await message.fetchFiles!()).map((one) => one.content !== undefined)).toEqual([true, false, true]);
  });

  it("a mail without files has nothing to fetch", async () => {
    expect((await receive(mail()))[0].fetchFiles).toBeUndefined();
  });
});

describe("when it goes wrong", () => {
  const event = () => receivedEvent(mail());
  const answer = (status: number, body: unknown) => () => Promise.resolve(Response.json(body, { status }));

  it.each([
    ["no connection", () => Promise.reject(new TypeError("dana@client.example")), "unreachable"],
    ["a sending key", answer(401, { name: "restricted_api_key", message: "Only send." }), "restricted_api_key"],
    ["too many at once", answer(429, { name: "rate_limit_exceeded" }), "rate_limit_exceeded"],
    ["not there", answer(404, { name: "not_found" }), "not_found"],
    ["a server error", () => Promise.resolve(new Response("<html>", { status: 502 })), "status_502"],
    ["not JSON", () => Promise.resolve(new Response("<html>")), "bad_answer"],
    ["a list", answer(200, []), "bad_answer"],
  ])("%s is an error, so that the mail comes again", async (_name, respond, code) => {
    fetchMock.mockImplementation(respond);
    const error = await provider.receive(event(), NOW).then(() => null, (reason) => reason);
    expect(error).toMatchObject({ code });
    expect(error.message).not.toMatch(/@|re_test/);
  });

  it("without a key it is an error and nothing is asked", async () => {
    for (const key of [undefined, ""]) {
      await expect(new ResendInboundProvider(key).receive(event(), NOW)).rejects.toMatchObject({ code: "no_api_key" });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a mail over the size limit is left alone: it would be as large the next time", async () => {
    expect(await receive(mail({ email: { text: "x".repeat(MAX_EMAIL_BYTES) } }))).toEqual([]);
    expect(log.mock.calls.join()).toContain("event=inbound-email-ignored code=too_large");
  });

  it("a list of files or a file that does not come is an error too", async () => {
    const one = mail({ files: [file("a.pdf", bytes("%PDF-1.7"))] });
    for (const [failing, code] of [["/attachments?", "status_500"], ["cdn.resend.app", "file_status_500"]]) {
      const [message] = await receive(one);
      fetchMock.mockImplementation(async (url) =>
        String(url).includes(failing) ? new Response("", { status: 500 }) : resendWith(one)(url),
      );
      await expect(message.fetchFiles!()).rejects.toMatchObject({ code });
    }
  });

  it("the log has no address, subject or text", async () => {
    await receive(mail({ to: "secret@in.example.test" }));
    await receive(mail({ email: { text: "x".repeat(MAX_EMAIL_BYTES) } }));
    expect(log.mock.calls).toHaveLength(2);
    expect(log.mock.calls.join()).not.toMatch(/@|Banner|secret|dana/);
  });
});

it("INBOUND_PROVIDER chooses it", () => {
  vi.stubEnv("INBOUND_PROVIDER", "resend");
  expect(createInboundProvider()).toBeInstanceOf(ResendInboundProvider);
});
