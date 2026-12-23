// E11 S96: what is sent to Resend, what its errors become, and which of its
// webhook calls are believed. Nothing here opens a connection.
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isSignedByResend, ResendEmailProvider, undeliveredEvent } from "../../src/server/email/resend";

const API_KEY = "re_test_not_a_key";
const provider = new ResendEmailProvider({
  apiKey: API_KEY,
  from: "Open Task <tasks@example.test>",
  pauseMs: 0,
});
const message = { to: "asha@example.test", subject: "Hello", body: "Open this link:\n\nhttps://x.test/a" };

const accepted = () => Response.json({ id: "56761188-7520-42d8-8898-ff6fc54ce618" });
const refused = (status: number, name: string, text = "No.") =>
  Response.json({ statusCode: status, name, message: text }, { status });

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const call = (index = 0) => {
  const [url, init] = fetchMock.mock.calls[index]!;
  return {
    url,
    method: init!.method,
    headers: init!.headers as Record<string, string>,
    body: JSON.parse(init!.body as string) as Record<string, unknown>,
    signal: init!.signal,
  };
};

describe("sending", () => {
  it("sends plain text from our address, with the key that makes it happen once", async () => {
    fetchMock.mockResolvedValue(accepted());
    await provider.send(message, "row-1_0");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const sent = call();
    expect(sent).toMatchObject({ url: "https://api.resend.com/emails", method: "POST" });
    expect(sent.headers).toEqual({
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
      "User-Agent": "open-task",
      "Idempotency-Key": "row-1_0",
    });
    expect(sent.body).toEqual({
      from: "Open Task <tasks@example.test>",
      to: ["asha@example.test"],
      subject: "Hello",
      text: message.body,
      tags: [{ name: "outbox", value: "row-1_0" }],
    });
    expect(sent.signal).toBeInstanceOf(AbortSignal);
  });

  it("passes the reply address and the other headers on", async () => {
    fetchMock.mockResolvedValue(accepted());
    await provider.send({
      ...message,
      headers: { "Reply-To": "reply+t@in.test", "X-OpenTask-Notification": "assigned" },
    });
    expect(call().body).toMatchObject({
      reply_to: "reply+t@in.test",
      headers: { "X-OpenTask-Notification": "assigned" },
    });
    expect(call().headers).not.toHaveProperty("Idempotency-Key");
    expect(call().body).not.toHaveProperty("tags");
  });

  it.each([
    ["no connection", () => Promise.reject(new TypeError("fetch failed"))],
    ["a server error", () => Promise.resolve(new Response("<html>", { status: 502 }))],
    ["too many at once", () => Promise.resolve(refused(429, "rate_limit_exceeded"))],
  ])("tries once more after %s, with the same request", async (_name, first) => {
    fetchMock.mockImplementationOnce(first).mockResolvedValueOnce(accepted());
    await provider.send(message, "row-1_0");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(call(1).body).toEqual(call(0).body);
    expect(call(1).headers).toEqual(call(0).headers);
  });

  it("does not try again without a key, and at most twice with one", async () => {
    fetchMock.mockImplementation(() => Promise.reject(new TypeError("fetch failed")));
    await expect(provider.send(message)).rejects.toThrow("could not be reached");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(provider.send(message, "row-1_0")).rejects.toMatchObject({ code: "unreachable" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each([
    [401, "validation_error"],
    [403, "validation_error"],
    [422, "missing_required_field"],
    [429, "daily_quota_exceeded"],
    [429, "monthly_quota_exceeded"],
  ])("a refusal %i %s is an error at once, with its reason", async (status, name) => {
    fetchMock.mockResolvedValue(refused(status, name, "The reason."));
    await expect(provider.send(message, "row-1_0")).rejects.toMatchObject({
      message: `Resend answered ${status} ${name}: The reason.`,
      code: name,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("an error never holds an address or the API key", async () => {
    fetchMock.mockResolvedValue(
      refused(403, "validation_error", "Only your own email address (owner@example.com). Not `a.b+c@x.test`."),
    );
    const error: Error = await provider.send(message, "k").then(
      () => new Error("sent"),
      (reason) => reason,
    );
    expect(error.message).toContain("Only your own email address ([address])");
    expect(error.message).not.toContain("@");
    expect(error.message).not.toContain(API_KEY);
  });

  it("an answer that is not what the documentation says is still an error", async () => {
    for (const body of ["", "null", "[]", '"text"', '{"name":4}']) {
      fetchMock.mockResolvedValue(new Response(body, { status: 400 }));
      await expect(provider.send(message, "k")).rejects.toMatchObject({ code: "unknown" });
    }
  });
});

describe("the webhook signature", () => {
  // The worked example of https://docs.svix.com/receiving/verifying-payloads/how-manual
  // uses the same scheme; this one is made here so that the body is known.
  const bytes = Buffer.from("a test secret of 24 byte");
  const secret = `whsec_${bytes.toString("base64")}`;
  const now = new Date("2026-12-23T10:00:00Z");
  const seconds = now.getTime() / 1000;
  const body = '{"type":"email.bounced"}';
  const sign = (id: string, at: number | string, text: string, key = bytes) =>
    `v1,${createHmac("sha256", key).update(`${id}.${at}.${text}`).digest("base64")}`;
  const headers = (over: Record<string, string> = {}) =>
    new Headers({
      "svix-id": "msg_1",
      "svix-timestamp": String(seconds),
      "svix-signature": sign("msg_1", seconds, body),
      ...over,
    });

  it("accepts a signed body, also as one of several signatures", () => {
    expect(isSignedByResend(headers(), body, secret, now)).toBe(true);
    const several = `v1,AAAA v2,BBBB ${sign("msg_1", seconds, body)}`;
    expect(isSignedByResend(headers({ "svix-signature": several }), body, secret, now)).toBe(true);
  });

  it("refuses another body, id, time, key or version", () => {
    const good = sign("msg_1", seconds, body);
    expect(isSignedByResend(headers(), `${body} `, secret, now)).toBe(false);
    const changes: Record<string, string>[] = [
      { "svix-id": "msg_2" },
      { "svix-timestamp": String(seconds + 1) },
      { "svix-signature": sign("msg_1", seconds, body, Buffer.from("another")) },
      { "svix-signature": good.replace("v1,", "v2,") },
      { "svix-signature": good.slice(3) },
      { "svix-signature": "v1," },
      { "svix-signature": "v1" },
    ];
    for (const over of changes) {
      expect(isSignedByResend(headers(over), body, secret, now)).toBe(false);
    }
  });

  it("refuses a missing header", () => {
    for (const name of ["svix-id", "svix-timestamp", "svix-signature"]) {
      const partial = headers();
      partial.delete(name);
      expect(isSignedByResend(partial, body, secret, now)).toBe(false);
    }
  });

  it("refuses a call from more than five minutes ago or ahead, and a time that is no number", () => {
    const at = (time: number | string) =>
      isSignedByResend(
        headers({ "svix-timestamp": String(time), "svix-signature": sign("msg_1", time, body) }),
        body,
        secret,
        now,
      );
    expect([at(seconds - 299), at(seconds + 299)]).toEqual([true, true]);
    expect([at(seconds - 301), at(seconds + 301), at("NaN"), at("1e9"), at("-1")]).toEqual([
      false, false, false, false, false,
    ]);
  });

  it("an unset, empty or malformed secret accepts nothing, not even a body signed with an empty key", () => {
    const forged = headers({ "svix-signature": sign("msg_1", seconds, body, Buffer.alloc(0)) });
    for (const bad of ["", "whsec_", "whsec_!!!", bytes.toString("base64")]) {
      expect(isSignedByResend(forged, body, bad, now)).toBe(false);
      expect(isSignedByResend(headers(), body, bad, now)).toBe(false);
    }
  });
});

describe("the webhook events", () => {
  const event = (type: string, data: Record<string, unknown> = {}) => ({
    type,
    data: { email_id: "e", to: ["asha@example.test"], tags: { outbox: "row-1_0" }, ...data },
  });

  it("a bounce, a failure and a suppression name the email and the reason, without an address", () => {
    expect(
      undeliveredEvent(
        event("email.bounced", {
          bounce: { type: "Permanent", subType: "General", message: "No user <asha@example.test> here" },
        }),
      ),
    ).toEqual({ key: "row-1_0", reason: "Bounced. Permanent: General: No user <[address]> here" });
    expect(undeliveredEvent(event("email.failed", { failed: { reason: "reached_daily_quota" } }))).toEqual({
      key: "row-1_0",
      reason: "Not sent. reached_daily_quota",
    });
    expect(undeliveredEvent(event("email.suppressed"))?.reason).toContain("bounced or complained before");
  });

  it("a bounce without details is still a bounce", () => {
    expect(undeliveredEvent(event("email.bounced"))).toEqual({ key: "row-1_0", reason: "Bounced." });
    expect(undeliveredEvent(event("email.failed", { failed: 4 }))?.reason).toBe("Not sent.");
  });

  it("any other event, and an email that is not ours, is nothing", () => {
    for (const type of ["email.sent", "email.delivered", "email.delivery_delayed", "email.complained", "toString"]) {
      expect(undeliveredEvent(event(type))).toBeNull();
    }
    for (const tags of [undefined, null, [], {}, { outbox: 4 }, { category: "x" }]) {
      expect(undeliveredEvent(event("email.bounced", { tags }))).toBeNull();
    }
    for (const value of [null, 4, "text", [], {}, { type: "email.bounced" }]) {
      expect(undeliveredEvent(value)).toBeNull();
    }
  });
});
