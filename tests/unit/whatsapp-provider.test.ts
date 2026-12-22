import { Socket } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createWhatsAppProvider,
  FakeWhatsAppProvider,
  isWhatsAppTemplate,
  WHATSAPP_TEMPLATES,
} from "../../src/server/whatsapp/provider";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const message = {
  to: "+919876543210",
  template: "approval_request" as const,
  params: { link: "https://example.test/approve/x" },
};

describe("fake WhatsApp provider", () => {
  it("keeps the message without opening a connection", async () => {
    const connect = vi.spyOn(Socket.prototype, "connect");
    const fetch = vi.spyOn(globalThis, "fetch");
    const provider = new FakeWhatsAppProvider();

    await provider.send(message);

    expect(provider.sent).toEqual([message]);
    expect(connect).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("can simulate a failure and recover", async () => {
    const provider = new FakeWhatsAppProvider();
    provider.failWith("down");
    await expect(provider.send(message)).rejects.toThrow("down");
    expect(provider.sent).toEqual([]);

    provider.recover();
    // The receipt carries the provider's id of the message (E10 S87).
    await expect(provider.send(message)).resolves.toEqual({
      messageId: expect.stringMatching(/^wamid\./),
    });
    expect(provider.sent).toHaveLength(1);
  });

  it("gives every message its own id", async () => {
    const provider = new FakeWhatsAppProvider();
    const first = await provider.send(message);
    const second = await provider.send(message);
    expect(first?.messageId).not.toBe(second?.messageId);
  });
});

describe("templates", () => {
  it("are the two client templates, the three instant staff ones (S60), the digest (S61) and the two overdue alerts (S62)", () => {
    expect([...WHATSAPP_TEMPLATES]).toEqual([
      "approval_request",
      "approval_reminder",
      "task_assigned",
      "task_mentioned",
      "approval_decided",
      "daily_digest",
      "overdue_owner",
      "overdue_manager",
      "task_due_reminder",
      "task_id_request",
      "photo_not_added",
    ]);
  });

  it.each([
    "approval_request",
    "approval_reminder",
    "task_assigned",
    "task_mentioned",
    "approval_decided",
    "daily_digest",
    "overdue_owner",
    "overdue_manager",
  ])("accepts %s", (name) => {
    expect(isWhatsAppTemplate(name)).toBe(true);
  });

  it.each(["", "other", "toString", undefined, 3])("refuses %j", (name) => {
    expect(isWhatsAppTemplate(name)).toBe(false);
  });
});

describe("createWhatsAppProvider", () => {
  it("defaults to the fake provider", () => {
    vi.stubEnv("WHATSAPP_PROVIDER", undefined);
    expect(createWhatsAppProvider()).toBeInstanceOf(FakeWhatsAppProvider);
  });

  it.each(["twilio", "Fake", "", "toString"])("throws for %j", (name) => {
    vi.stubEnv("WHATSAPP_PROVIDER", name);
    expect(() => createWhatsAppProvider()).toThrow("Unknown WHATSAPP_PROVIDER");
  });
});
