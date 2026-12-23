import { afterAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { TenantGuardError } from "../../src/server/data";
import { withTenantGuard } from "../../src/server/data/guard";
import { createDbClient } from "../../src/server/db";
import {
  FakeEmailProvider,
  recordUndelivered,
  retryEmail,
  sendEmail,
  type EmailProvider,
} from "../../src/server/email";
import { ResendEmailProvider } from "../../src/server/email/resend";

const db = createDbClient(inject("databaseUrl"));
afterAll(() => db.$disconnect());
beforeEach(async () => {
  await db.outboundEmail.deleteMany();
});

const message = {
  to: "person@example.test",
  subject: "Hello",
  body: "A body",
};
const stored = (id: string) =>
  db.outboundEmail.findUniqueOrThrow({ where: { id } });

async function failedEmail() {
  const provider = new FakeEmailProvider();
  provider.failWith("mailbox on fire");
  const email = await sendEmail(message, { db, provider });
  return { email, provider };
}

describe("sendEmail", () => {
  it("records recipient, subject and body and marks it sent", async () => {
    const provider = new FakeEmailProvider();

    const email = await sendEmail(message, { db, provider });

    expect(await stored(email.id)).toMatchObject({
      ...message,
      workspaceId: null,
      status: "SENT",
      attempts: 1,
      lastError: null,
    });
    expect(provider.sent).toEqual([message]);
  });

  it("keeps the workspace when there is one", async () => {
    const email = await sendEmail(
      { ...message, workspaceId: "ws-1" },
      { db, provider: new FakeEmailProvider() },
    );
    expect((await stored(email.id)).workspaceId).toBe("ws-1");
  });

  it("writes the row before the provider is called", async () => {
    let during: unknown;
    const provider: EmailProvider = {
      async send() {
        during = await db.outboundEmail.findMany();
      },
    };

    await sendEmail(message, { db, provider });

    expect(during).toMatchObject([
      { ...message, status: "SENDING", attempts: 1 },
    ]);
  });

  it("records a provider failure instead of throwing", async () => {
    const { email, provider } = await failedEmail();

    expect(email.status).toBe("FAILED");
    expect(await stored(email.id)).toMatchObject({
      status: "FAILED",
      attempts: 1,
      lastError: "mailbox on fire",
    });
    expect(provider.sent).toEqual([]);
  });

  it("uses the fake provider by default", async () => {
    vi.stubEnv("EMAIL_PROVIDER", undefined);
    try {
      await expect(sendEmail(message, { db })).resolves.toMatchObject({
        status: "SENT",
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("is not reachable through the tenant guard", async () => {
    await expect(
      withTenantGuard(db).outboundEmail.findMany({
        where: { workspaceId: "ws-1" },
      }),
    ).rejects.toThrow(TenantGuardError);
  });
});

describe("retryEmail", () => {
  it("delivers a failed email and clears the error", async () => {
    const { email, provider } = await failedEmail();
    provider.recover();

    await retryEmail(email.id, { db, provider });

    expect(await stored(email.id)).toMatchObject({
      status: "SENT",
      attempts: 2,
      lastError: null,
    });
    expect(provider.sent).toEqual([message]);
  });

  it("stays retryable when it fails again", async () => {
    const { email, provider } = await failedEmail();
    provider.failWith("still on fire");

    await retryEmail(email.id, { db, provider });

    expect(await stored(email.id)).toMatchObject({
      status: "FAILED",
      attempts: 2,
      lastError: "still on fire",
    });
  });

  it("sends once when retried concurrently", async () => {
    const { email } = await failedEmail();
    const send = vi.fn(
      () => new Promise<void>((resolve) => setTimeout(resolve, 100)),
    );

    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        retryEmail(email.id, { db, provider: { send } }),
      ),
    );

    expect(send).toHaveBeenCalledTimes(1);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await stored(email.id)).toMatchObject({
      status: "SENT",
      attempts: 2,
    });
  });

  it("does not send a sent email again", async () => {
    const provider = new FakeEmailProvider();
    const email = await sendEmail(message, { db, provider });

    await expect(retryEmail(email.id, { db, provider })).resolves.toBeNull();
    expect(provider.sent).toHaveLength(1);
  });

  it.each([undefined, "", "no-such-id"])(
    "touches nothing for the id %j",
    async (id) => {
      const { email, provider } = await failedEmail();
      provider.recover();

      await expect(
        retryEmail(id as string, { db, provider }),
      ).resolves.toBeNull();

      expect(await stored(email.id)).toMatchObject({
        status: "FAILED",
        attempts: 1,
      });
    },
  );
});

describe("an email that did not arrive (E11 S96)", () => {
  /** A provider that keeps the key of each send. */
  const keeping = (keys: (string | undefined)[], during?: (key: string) => Promise<unknown>) =>
    ({
      async send(_message, key) {
        keys.push(key);
        await during?.(key!);
      },
    }) satisfies EmailProvider;

  it("every try of one email has the same key, and a send after a bounce a new one", async () => {
    const keys: (string | undefined)[] = [];
    const failing: EmailProvider = {
      async send(_message, key) {
        keys.push(key);
        throw new Error("down");
      },
    };
    const { id } = await sendEmail(message, { db, provider: failing });
    await retryEmail(id, { db, provider: keeping(keys) });
    expect(keys).toEqual([`${id}_0`, `${id}_0`]);

    expect(await recordUndelivered({ key: `${id}_0`, reason: "Bounced." }, { db })).toBe(true);
    await retryEmail(id, { db, provider: keeping(keys) });
    expect(keys[2]).toBe(`${id}_1`);
    expect(await stored(id)).toMatchObject({ status: "SENT", lastError: null, bounces: 1, attempts: 3 });
  });

  it("a bounce is recorded once with its reason, and can be retried", async () => {
    const { id } = await sendEmail(message, { db, provider: new FakeEmailProvider() });
    const other = await sendEmail(message, { db, provider: new FakeEmailProvider() });
    const notice = { key: `${id}_0`, reason: "Bounced. Permanent" };

    expect(await recordUndelivered(notice, { db })).toBe(true);
    expect(await recordUndelivered(notice, { db })).toBe(false);

    expect(await stored(id)).toMatchObject({ status: "FAILED", lastError: "Bounced. Permanent", bounces: 1 });
    expect(await stored(other.id)).toMatchObject({ status: "SENT", bounces: 0 });
  });

  it("a refusal by Resend is recorded with its reason and without the address", async () => {
    const provider = new ResendEmailProvider({ apiKey: "re_test", from: "a@example.test", pauseMs: 0 });
    const answer = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () =>
        Response.json(
          { name: "daily_quota_exceeded", message: `No more today for ${message.to}.` },
          { status: 429 },
        ),
      );
    try {
      const email = await sendEmail(message, { db, provider });
      expect(await stored(email.id)).toMatchObject({
        status: "FAILED",
        lastError: "Resend answered 429 daily_quota_exceeded: No more today for [address]",
      });
      answer.mockImplementation(async () => Response.json({ id: "x" }));
      expect(await retryEmail(email.id, { db, provider })).toMatchObject({ status: "SENT", lastError: null });
    } finally {
      answer.mockRestore();
    }
  });

  it("an old notice does not undo a later send", async () => {
    const provider = new FakeEmailProvider();
    const { id } = await sendEmail(message, { db, provider });
    await recordUndelivered({ key: `${id}_0`, reason: "Bounced." }, { db });
    await retryEmail(id, { db, provider });

    expect(await recordUndelivered({ key: `${id}_0`, reason: "Bounced." }, { db })).toBe(false);
    expect(await stored(id)).toMatchObject({ status: "SENT", bounces: 1 });
  });

  it("a bounce that is quicker than the end of the send is kept", async () => {
    const provider = keeping([], (key) => recordUndelivered({ key, reason: "Bounced." }, { db }));
    const email = await sendEmail(message, { db, provider });
    expect(email).toMatchObject({ status: "FAILED", lastError: "Bounced.", bounces: 1 });
  });

  it.each(["", "x", "_0", "00000000-0000-4000-8000-000000000000_0", "a\u0000b_0"])(
    "an unknown key %j changes nothing",
    async (key) => {
      const { id } = await sendEmail(message, { db, provider: new FakeEmailProvider() });
      expect(await recordUndelivered({ key, reason: "Bounced." }, { db })).toBe(false);
      expect(await recordUndelivered({ key: `${id}_99`, reason: "Bounced." }, { db })).toBe(false);
      expect(await recordUndelivered({ key: `${id}_999999999999`, reason: "Bounced." }, { db })).toBe(false);
      expect(await stored(id)).toMatchObject({ status: "SENT", bounces: 0 });
    },
  );
});

describe("awkward provider failures", () => {
  const throwing = (value: unknown): EmailProvider => ({
    async send() {
      throw value;
    },
  });
  const objectMessage = Object.assign(new Error(), {
    message: { code: 550 } as unknown as string,
  });
  const unreadable = Object.defineProperty(new Error(), "message", {
    get() {
      throw new Error("no message for you");
    },
  });

  it.each([
    ["a NUL byte in the message", new Error("bad\u0000reply")],
    ["an object without a prototype", Object.create(null)],
    ["an object as the message", objectMessage],
    ["a message that cannot be read", unreadable],
    ["a very long message", new Error("x".repeat(100_000))],
    ["a character split by truncation", new Error(`${"x".repeat(999)}\u{1F525}`)],
  ])("records %s as a retryable failure", async (_name, thrown) => {
    const email = await sendEmail(message, { db, provider: throwing(thrown) });

    const row = await stored(email.id);
    expect(row.status).toBe("FAILED");
    expect(typeof row.lastError).toBe("string");
    expect(row.lastError).not.toContain("\u0000");
    expect(row.lastError!.length).toBeLessThanOrEqual(1000);

    await expect(
      retryEmail(email.id, { db, provider: new FakeEmailProvider() }),
    ).resolves.toMatchObject({ status: "SENT", attempts: 2 });
  });

  it("keeps the readable part of a message with a NUL byte", async () => {
    const provider = throwing(new Error("bad\u0000reply"));
    const email = await sendEmail(message, { db, provider });
    expect(email.lastError).toBe("badreply");
  });
});

describe("unusable input", () => {
  it.each(["", "   ", undefined])(
    "refuses the recipient %j and stores nothing",
    async (to) => {
      const provider = new FakeEmailProvider();

      await expect(
        sendEmail({ ...message, to: to as string }, { db, provider }),
      ).rejects.toThrow("recipient");

      expect(await db.outboundEmail.count()).toBe(0);
      expect(provider.sent).toEqual([]);
    },
  );

  it("treats an id with a NUL byte as no email", async () => {
    await expect(
      retryEmail("a\u0000b", { db, provider: new FakeEmailProvider() }),
    ).resolves.toBeNull();
  });
});

describe("outbox edge cases", () => {
  it("ignores a retry made while the first send is in flight", async () => {
    let during: unknown = "not called";
    let calls = 0;
    const provider: EmailProvider = {
      async send() {
        calls += 1;
        const [row] = await db.outboundEmail.findMany();
        during = await retryEmail(row.id, { db, provider });
      },
    };

    const email = await sendEmail(message, { db, provider });

    expect(during).toBeNull();
    expect(calls).toBe(1);
    expect(email).toMatchObject({ status: "SENT", attempts: 1 });
  });

  it("can retry a row that was recorded but never claimed", async () => {
    const row = await db.outboundEmail.create({ data: message });
    const provider = new FakeEmailProvider();

    await retryEmail(row.id, { db, provider });

    expect(await stored(row.id)).toMatchObject({ status: "SENT", attempts: 1 });
    expect(provider.sent).toEqual([message]);
  });

  it("treats a failure with an empty message as a failure", async () => {
    const provider = new FakeEmailProvider();
    provider.failWith("");

    const email = await sendEmail(message, { db, provider });

    expect(email).toMatchObject({ status: "FAILED", lastError: "" });
    provider.recover();
    await expect(
      retryEmail(email.id, { db, provider }),
    ).resolves.toMatchObject({ status: "SENT" });
  });

  it("does not treat a filter object as an id", async () => {
    const { email, provider } = await failedEmail();
    provider.recover();

    await expect(
      retryEmail({ not: "" } as never, { db, provider }),
    ).resolves.toBeNull();
    expect(await stored(email.id)).toMatchObject({ status: "FAILED" });
  });
});
