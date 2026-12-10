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
    await expect(provider.send(message)).resolves.toBeUndefined();
    expect(provider.sent).toHaveLength(1);
  });
});

describe("templates", () => {
  it("are exactly approval_request and approval_reminder", () => {
    expect([...WHATSAPP_TEMPLATES]).toEqual([
      "approval_request",
      "approval_reminder",
    ]);
  });

  it.each(["approval_request", "approval_reminder"])("accepts %s", (name) => {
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
