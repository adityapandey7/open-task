// E11 S98: what is sent to Meta's WhatsApp Cloud API, what its errors become, and
// that the templates keep Meta's rules. Nothing here opens a connection.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MetaWhatsAppProvider, messageRef, UnclearDelivery } from "../../src/server/whatsapp/meta";
import { createWhatsAppProvider, WHATSAPP_TEMPLATES } from "../../src/server/whatsapp/provider";
import { META_TEMPLATES, metaContent, VALUE_MAX } from "../../src/server/whatsapp/templates";
import { TASK_ID_ASK_TEXT } from "../../src/lib/whatsapp-reply";

const TOKEN = "EAAtestnotatoken";
const TO = "+919876543210";
const provider = new MetaWhatsAppProvider({
  accessToken: TOKEN,
  phoneNumberId: "106540352242922",
  pauseMs: 0,
});
const LINK = "https://tasks.example.test/tasks/T-318";
const message = {
  to: TO,
  template: "task_due_reminder" as const,
  params: {
    name: "Priya",
    key: "T-318",
    title: "Send the quote",
    client: "Northwind",
    due: "today, Tue 22 Dec",
    link: LINK,
  },
};
const WAMID = "wamid.HBgLMTY1MDM4Nzk0MzkVAgARGBI5QTNDQTVCM0Q0Q0Q2RTY3RTcA";

const accepted = () =>
  Response.json({
    messaging_product: "whatsapp",
    contacts: [{ input: TO, wa_id: "919876543210" }],
    messages: [{ id: WAMID, message_status: "accepted" }],
  });
const refused = (status: number, code: number, text = "No.", details = "") =>
  Response.json(
    {
      error: {
        message: text,
        type: "OAuthException",
        code,
        error_data: { messaging_product: "whatsapp", details },
        fbtrace_id: "x",
      },
    },
    { status },
  );
const lost = (code: string) => () =>
  Promise.reject(new TypeError("fetch failed", { cause: Object.assign(new Error("x"), { code }) }));

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const call = (index = 0) => {
  const [url, init] = fetchMock.mock.calls[index]!;
  return {
    url,
    method: init!.method,
    headers: init!.headers,
    body: JSON.parse(init!.body as string) as Record<string, unknown>,
    signal: init!.signal,
  };
};

describe("sending", () => {
  it("sends the approved template with its values in order, and keeps no number in the id", async () => {
    fetchMock.mockResolvedValue(accepted());
    const receipt = await provider.send(message, "row-1_1");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const sent = call();
    expect(sent).toMatchObject({
      url: "https://graph.facebook.com/v27.0/106540352242922/messages",
      method: "POST",
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        "Content-Type": "application/json",
        "User-Agent": "open-task",
      },
    });
    expect(sent.body).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: TO,
      type: "template",
      template: {
        name: "task_due_reminder",
        language: { code: "en" },
        components: [
          {
            type: "body",
            parameters: ["Priya", "T-318", "Send the quote", "Northwind", "today, Tue 22 Dec", LINK].map(
              (text) => ({ type: "text", text }),
            ),
          },
        ],
      },
      biz_opaque_callback_data: "row-1_1",
    });
    expect(sent.signal).toBeInstanceOf(AbortSignal);
    // Meta's id holds the number in base64; what is kept does not.
    expect(receipt).toEqual({ messageId: messageRef(WAMID) });
    expect(messageRef(WAMID)).toMatch(/^meta:[0-9a-f]{64}$/);
  });

  it("an answer to a person is plain text", async () => {
    fetchMock.mockImplementation(async () => accepted());
    await provider.send({ to: TO, template: "task_id_request", params: {} });
    expect(call().body).toMatchObject({
      type: "text",
      text: { preview_url: false, body: TASK_ID_ASK_TEXT },
    });
    expect(call().body).not.toHaveProperty("biz_opaque_callback_data");
    await provider.send({
      to: TO,
      template: "photo_not_added",
      params: { key: "T-9", problem: "type", size: "1" },
    });
    expect(call(1).body).toMatchObject({ type: "text", text: { body: expect.stringContaining("T-9") } });
  });

  it.each([
    ["no connection", lost("ECONNREFUSED")],
    ["no address", lost("ENOTFOUND")],
    ["a connection that took too long", lost("UND_ERR_CONNECT_TIMEOUT")],
    ["too many at once", () => Promise.resolve(refused(429, 130429))],
    ["too many to this person", () => Promise.resolve(refused(400, 131056))],
  ])("tries once more after %s: nothing was sent", async (_name, first) => {
    fetchMock.mockImplementationOnce(first).mockResolvedValueOnce(accepted());
    await provider.send(message, "row-1_1");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(call(1).body).toEqual(call(0).body);
  });

  it("gives up after the second try, with a code for the log", async () => {
    fetchMock.mockImplementation(lost("ECONNREFUSED"));
    await expect(provider.send(message, "k")).rejects.toMatchObject({ code: "unreachable" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["a lost connection", lost("UND_ERR_SOCKET")],
    ["no answer in time", () => Promise.reject(new DOMException("timeout", "TimeoutError"))],
    ["a server error page", () => Promise.resolve(new Response("<html>", { status: 502 }))],
    ["a possible server error", () => Promise.resolve(refused(500, 1))],
  ])("never tries again after %s: the message may have gone", async (_name, first) => {
    fetchMock.mockImplementation(first);
    await expect(provider.send(message, "k")).rejects.toBeInstanceOf(UnclearDelivery);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    [401, 190],
    [400, 131047],
    [404, 132001],
    [400, 131026],
  ])("a refusal %i %i is an error at once, with its reason", async (status, code) => {
    fetchMock.mockResolvedValue(refused(status, code, `(#${code}) The reason.`, "Details."));
    await expect(provider.send(message, "k")).rejects.toMatchObject({
      message: `WhatsApp answered ${status}: (#${code}) The reason. Details.`,
      code: `meta_${code}`,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("an error never holds a number or the token", async () => {
    fetchMock.mockResolvedValue(
      refused(400, 190, `Malformed access token ${TOKEN}`, "Not +919876543210 nor 919876543210."),
    );
    const error: Error = await provider.send(message, "k").then(
      () => new Error("sent"),
      (reason) => reason,
    );
    expect(error.message).toContain("Malformed access token [token] Not [number] nor [number].");
  });

  it("an answer that is not what the documentation says is still an error", async () => {
    for (const body of ["", "null", "[]", '"text"', '{"error":4}']) {
      fetchMock.mockResolvedValue(new Response(body, { status: 400 }));
      await expect(provider.send(message, "k")).rejects.toMatchObject({ code: "meta_400" });
    }
    // Accepted, but without an id: sent all the same.
    fetchMock.mockResolvedValue(new Response("{}"));
    await expect(provider.send(message, "k")).resolves.toEqual({});
  });
});

describe("the setting", () => {
  it("meta needs both of its settings, and then is Meta", () => {
    vi.stubEnv("WHATSAPP_PROVIDER", "meta");
    for (const [token, id] of [["", "1"], ["t", ""], ["", ""]]) {
      vi.stubEnv("WHATSAPP_ACCESS_TOKEN", token);
      vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", id);
      expect(() => createWhatsAppProvider()).toThrow(
        "needs WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID",
      );
    }
    vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "t");
    vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", "1");
    expect(createWhatsAppProvider()).toBeInstanceOf(MetaWhatsAppProvider);
  });
});

const entries = Object.entries(META_TEMPLATES);
const fill = (body: string, values: string[]) =>
  body.replace(/\{\{(\d+)\}\}/g, (_match, number) => values[Number(number) - 1]!);

describe("the templates", () => {
  it("there is one for every kind of message, except the two answers", () => {
    expect(["task_id_request", "photo_not_added", ...Object.keys(META_TEMPLATES)].sort()).toEqual(
      [...WHATSAPP_TEMPLATES].sort(),
    );
  });

  it.each(entries)("%s keeps Meta's rules", (name, { body, values, samples }) => {
    expect(name).toMatch(/^[a-z0-9_]{1,512}$/);
    const used = [...body.matchAll(/\{\{(\d+)\}\}/g)].map((match) => Number(match[1]));
    // Numbered from 1 without a gap, each used once, with a sample and a value for each.
    expect(used).toEqual(samples.map((_sample, index) => index + 1));
    expect(values({})).toHaveLength(samples.length);
    expect(body).not.toMatch(/^\{\{|\}\}$/);
    // Meta wants enough words around the parameters but does not say how many.
    const words = body.replace(/\{\{\d+\}\}/g, " ").match(/[A-Za-z]+/g) ?? [];
    expect(words.length).toBeGreaterThanOrEqual(used.length * 3);
    // With the longest values, and links longer than ours, it still fits.
    const long = samples.map((sample) => "x".repeat(sample.startsWith("https://") ? 200 : VALUE_MAX));
    expect(fill(body, long).length).toBeLessThanOrEqual(1024);
  });

  it("no two have the same wording", () => {
    expect(new Set(entries.map(([, { body }]) => body)).size).toBe(entries.length);
  });

  const valuesOf = (template: keyof typeof META_TEMPLATES, params: Record<string, string>) => {
    const content = metaContent(template, params) as {
      template: { components: { parameters: { text: string }[] }[] };
    };
    return content.template.components[0]!.parameters.map(({ text }) => text);
  };

  it("a value is one line, never empty, and cut when long; a link is never cut", () => {
    const link = `https://tasks.example.test/approve/${"a".repeat(300)}`;
    const [agency, name, task, version, sentLink, days] = valuesOf("approval_request", {
      agency: "Bright\nlane\t Studio     Ltd",
      name: "  ",
      task: "word ".repeat(100),
      link,
      days: "14",
    });
    expect([agency, name, version, days]).toEqual(["Bright lane Studio Ltd", "-", "-", "14"]);
    expect(task!.length).toBeLessThanOrEqual(VALUE_MAX);
    expect(sentLink).toBe(link);
  });

  it("a decision reads as a sentence either way", () => {
    const text = (outcome: string) =>
      fill(
        META_TEMPLATES.approval_decided.body,
        valuesOf("approval_decided", {
          name: "Neha",
          decider: "Meera",
          company: "Acme",
          outcome,
          key: "T-1",
          title: "Logo",
          link: LINK,
        }),
      );
    expect(text("approved")).toContain('Meera (Acme) approved task T-1 "Logo".');
    expect(text("asked for changes")).toContain('Meera (Acme) asked for changes on task T-1 "Logo".');
  });
});
