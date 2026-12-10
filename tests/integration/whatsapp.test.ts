// S41: the WhatsApp outbox and consent-gated sender against a real database.
import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { TenantGuardError } from "../../src/server/data";
import { withTenantGuard } from "../../src/server/data/guard";
import { createDbClient } from "../../src/server/db";
import {
  FakeWhatsAppProvider,
  retryWhatsApp,
  sendWhatsApp,
  type WhatsAppProvider,
} from "../../src/server/whatsapp";

const db = createDbClient(inject("databaseUrl"));
afterAll(() => db.$disconnect());
beforeEach(async () => {
  await db.outboundWhatsApp.deleteMany();
});

const PHONE = "+919876543210";
const params = { link: "https://example.test/approve/abc" };
const OPTED_IN = new Date("2026-12-01T00:00:00Z");

async function user(
  data: {
    phone?: string | null;
    whatsappOptInAt?: Date | null;
    whatsappOptOutAt?: Date | null;
  } = { phone: PHONE, whatsappOptInAt: OPTED_IN },
) {
  return db.user.create({ data: { email: `${randomUUID()}@example.test`, ...data } });
}
const stored = (id: string) =>
  db.outboundWhatsApp.findUniqueOrThrow({ where: { id } });
const rows = () => db.outboundWhatsApp.count();
const msg = (userId: string) => ({
  recipient: { userId },
  template: "approval_request" as const,
  params,
});

async function failedMessage() {
  const person = await user();
  const provider = new FakeWhatsAppProvider();
  provider.failWith("gateway on fire");
  const row = await sendWhatsApp(msg(person.id), { db, provider });
  if (row === "skipped-no-consent") throw new Error("expected a row");
  return { row, provider, person };
}

describe("sendWhatsApp with consent", () => {
  it("sends once to the stored number and records it", async () => {
    const person = await user();
    const provider = new FakeWhatsAppProvider();

    const row = await sendWhatsApp(
      { ...msg(person.id), workspaceId: "ws-1" },
      { db, provider },
    );

    expect(provider.sent).toEqual([
      { to: PHONE, template: "approval_request", params },
    ]);
    expect(row).not.toBe("skipped-no-consent");
    const id = (row as { id: string }).id;
    expect(await stored(id)).toMatchObject({
      userId: person.id,
      workspaceId: "ws-1",
      template: "approval_request",
      params,
      status: "SENT",
      attempts: 1,
      lastError: null,
    });
    expect(await rows()).toBe(1);
  });

  it("resolves a membership id to the person's number", async () => {
    const person = await user();
    const workspace = await db.workspace.create({ data: { name: "W" } });
    const membership = await db.membership.create({
      data: { workspaceId: workspace.id, userId: person.id, role: "ADMIN" },
    });
    const provider = new FakeWhatsAppProvider();

    await sendWhatsApp(
      {
        recipient: { membershipId: membership.id },
        template: "approval_reminder",
        params,
      },
      { db, provider },
    );

    expect(provider.sent).toEqual([
      { to: PHONE, template: "approval_reminder", params },
    ]);
  });

  it("stores no phone number in the outbox row", async () => {
    const person = await user();
    const row = (await sendWhatsApp(msg(person.id), {
      db,
      provider: new FakeWhatsAppProvider(),
    })) as { id: string };
    expect(JSON.stringify(await stored(row.id))).not.toContain("9876543210");
  });

  it("writes the row before the provider is called", async () => {
    const person = await user();
    let during: unknown;
    const provider: WhatsAppProvider = {
      async send() {
        during = await db.outboundWhatsApp.findMany();
      },
    };

    await sendWhatsApp(msg(person.id), { db, provider });

    expect(during).toMatchObject([{ status: "SENDING", attempts: 1 }]);
  });

  it("uses the fake provider by default", async () => {
    const person = await user();
    vi.stubEnv("WHATSAPP_PROVIDER", undefined);
    try {
      await expect(sendWhatsApp(msg(person.id), { db })).resolves.toMatchObject({
        status: "SENT",
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("refuses an unknown template and stores nothing", async () => {
    const person = await user();
    await expect(
      sendWhatsApp({ ...msg(person.id), template: "promo" as never }, { db }),
    ).rejects.toThrow("template");
    expect(await rows()).toBe(0);
  });

  it("is not reachable through the tenant guard", async () => {
    await expect(
      withTenantGuard(db).outboundWhatsApp.findMany({
        where: { workspaceId: "ws-1" },
      }),
    ).rejects.toThrow(TenantGuardError);
  });
});

describe("sendWhatsApp without consent", () => {
  const cases: [string, () => Promise<{ id: string }>][] = [
    ["never opted in", () => user({ phone: PHONE })],
    ["no number", () => user({ phone: null })],
    [
      "opted out after opting in",
      () =>
        user({
          phone: PHONE,
          whatsappOptInAt: OPTED_IN,
          whatsappOptOutAt: new Date("2026-12-02T00:00:00Z"),
        }),
    ],
  ];

  it.each(cases)("sends nothing and writes nothing: %s", async (_n, make) => {
    const person = await make();
    const provider = new FakeWhatsAppProvider();

    await expect(
      sendWhatsApp(msg(person.id), { db, provider }),
    ).resolves.toBe("skipped-no-consent");

    expect(provider.sent).toEqual([]);
    expect(await rows()).toBe(0);
  });

  it("skips a membership whose person is not opted in", async () => {
    const person = await user({ phone: PHONE });
    const workspace = await db.workspace.create({ data: { name: "W" } });
    const membership = await db.membership.create({
      data: { workspaceId: workspace.id, userId: person.id, role: "MEMBER" },
    });
    const provider = new FakeWhatsAppProvider();

    await expect(
      sendWhatsApp(
        { recipient: { membershipId: membership.id }, template: "approval_request" },
        { db, provider },
      ),
    ).resolves.toBe("skipped-no-consent");
    expect(provider.sent).toEqual([]);
    expect(await rows()).toBe(0);
  });

  it.each([
    { userId: "no-such-user" },
    { membershipId: "no-such-membership" },
    { userId: "" },
    { userId: undefined as never },
  ])("treats the unknown recipient %j as no consent", async (recipient) => {
    const provider = new FakeWhatsAppProvider();
    await expect(
      sendWhatsApp(
        { recipient, template: "approval_request" },
        { db, provider },
      ),
    ).resolves.toBe("skipped-no-consent");
    expect(provider.sent).toEqual([]);
    expect(await rows()).toBe(0);
  });

  it("sends again after the person opts back in", async () => {
    const person = await user({
      phone: PHONE,
      whatsappOptInAt: OPTED_IN,
      whatsappOptOutAt: new Date("2026-12-02T00:00:00Z"),
    });
    const provider = new FakeWhatsAppProvider();
    expect(await sendWhatsApp(msg(person.id), { db, provider })).toBe(
      "skipped-no-consent",
    );

    await db.user.update({
      where: { id: person.id },
      data: { whatsappOptInAt: new Date("2026-12-03T00:00:00Z") },
    });

    await sendWhatsApp(msg(person.id), { db, provider });
    expect(provider.sent).toHaveLength(1);
  });
});

describe("failure and retry", () => {
  it("records a provider failure instead of throwing", async () => {
    const { row, provider } = await failedMessage();

    expect(row.status).toBe("FAILED");
    expect(await stored(row.id)).toMatchObject({
      status: "FAILED",
      attempts: 1,
      lastError: "gateway on fire",
    });
    expect(provider.sent).toEqual([]);
  });

  it("keeps the number out of a recorded failure", async () => {
    const person = await user();
    const provider = new FakeWhatsAppProvider();
    provider.failWith(`cannot reach ${PHONE}`);

    const row = (await sendWhatsApp(msg(person.id), { db, provider })) as {
      lastError: string;
    };

    expect(row.lastError).toBe("cannot reach [number]");
  });

  it("failed then retried sends exactly once", async () => {
    const { row, provider } = await failedMessage();
    provider.recover();

    await retryWhatsApp(row.id, { db, provider });
    await expect(retryWhatsApp(row.id, { db, provider })).resolves.toBeNull();

    expect(provider.sent).toHaveLength(1);
    expect(await stored(row.id)).toMatchObject({
      status: "SENT",
      attempts: 2,
      lastError: null,
    });
  });

  it("stays retryable when it fails again", async () => {
    const { row, provider } = await failedMessage();
    provider.failWith("still on fire");

    await retryWhatsApp(row.id, { db, provider });

    expect(await stored(row.id)).toMatchObject({
      status: "FAILED",
      attempts: 2,
      lastError: "still on fire",
    });
  });

  it("sends once when retried concurrently", async () => {
    const { row } = await failedMessage();
    const send = vi.fn(
      () => new Promise<void>((resolve) => setTimeout(resolve, 100)),
    );

    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        retryWhatsApp(row.id, { db, provider: { send } }),
      ),
    );

    expect(send).toHaveBeenCalledTimes(1);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await stored(row.id)).toMatchObject({ status: "SENT", attempts: 2 });
  });

  it("does not send a sent message again", async () => {
    const person = await user();
    const provider = new FakeWhatsAppProvider();
    const row = (await sendWhatsApp(msg(person.id), { db, provider })) as {
      id: string;
    };

    await expect(retryWhatsApp(row.id, { db, provider })).resolves.toBeNull();
    expect(provider.sent).toHaveLength(1);
  });

  it("ignores a retry made while the first send is in flight", async () => {
    const person = await user();
    let during: unknown = "not called";
    let calls = 0;
    const provider: WhatsAppProvider = {
      async send() {
        calls += 1;
        const [row] = await db.outboundWhatsApp.findMany();
        during = await retryWhatsApp(row.id, { db, provider });
      },
    };

    const row = await sendWhatsApp(msg(person.id), { db, provider });

    expect(during).toBeNull();
    expect(calls).toBe(1);
    expect(row).toMatchObject({ status: "SENT", attempts: 1 });
  });

  it.each([undefined, "", "no-such-id", "a\u0000b", { not: "" }])(
    "touches nothing for the id %j",
    async (id) => {
      const { row, provider } = await failedMessage();
      provider.recover();

      await expect(
        retryWhatsApp(id as string, { db, provider }),
      ).resolves.toBeNull();

      expect(provider.sent).toEqual([]);
      expect(await stored(row.id)).toMatchObject({ status: "FAILED", attempts: 1 });
    },
  );

  it("records awkward provider failures as retryable", async () => {
    const person = await user();
    const throwing: WhatsAppProvider = {
      async send() {
        throw Object.create(null);
      },
    };
    const row = (await sendWhatsApp(msg(person.id), {
      db,
      provider: throwing,
    })) as { id: string };

    expect((await stored(row.id)).status).toBe("FAILED");
    await expect(
      retryWhatsApp(row.id, { db, provider: new FakeWhatsAppProvider() }),
    ).resolves.toMatchObject({ status: "SENT", attempts: 2 });
  });
});

describe("consent changes after queueing", () => {
  it("does not send a failed message after the number is removed", async () => {
    const { row, provider, person } = await failedMessage();
    provider.recover();
    await db.user.update({
      where: { id: person.id },
      data: { whatsappOptInAt: null, phone: null },
    });

    await expect(retryWhatsApp(row.id, { db, provider })).resolves.toMatchObject({
      status: "SKIPPED",
    });

    expect(provider.sent).toEqual([]);
    expect(await stored(row.id)).toMatchObject({ status: "SKIPPED", attempts: 1 + 1 });
    await expect(retryWhatsApp(row.id, { db, provider })).resolves.toBeNull();
  });

  it("does not send a recorded message after an opt-out", async () => {
    const person = await user();
    const row = await db.outboundWhatsApp.create({
      data: { userId: person.id, template: "approval_reminder", params },
    });
    await db.user.update({
      where: { id: person.id },
      data: { whatsappOptOutAt: new Date() },
    });
    const provider = new FakeWhatsAppProvider();

    await retryWhatsApp(row.id, { db, provider });

    expect(provider.sent).toEqual([]);
    expect((await stored(row.id)).status).toBe("SKIPPED");
  });

  it("sends to the number the person has now", async () => {
    const { row, provider, person } = await failedMessage();
    provider.recover();
    await db.user.update({
      where: { id: person.id },
      data: { phone: "+14155550123" },
    });

    await retryWhatsApp(row.id, { db, provider });

    expect(provider.sent.map((m) => m.to)).toEqual(["+14155550123"]);
  });
});
