import { Socket } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createEmailProvider,
  FakeEmailProvider,
} from "../../src/server/email/provider";
import { ResendEmailProvider } from "../../src/server/email/resend";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const message = { to: "a@example.test", subject: "s", body: "b" };

describe("fake email provider", () => {
  it("keeps the message without opening a connection", async () => {
    const connect = vi.spyOn(Socket.prototype, "connect");
    const fetch = vi.spyOn(globalThis, "fetch");
    const provider = new FakeEmailProvider();

    await provider.send(message);

    expect(provider.sent).toEqual([message]);
    expect(connect).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("can simulate a failure and recover", async () => {
    const provider = new FakeEmailProvider();
    provider.failWith("down");
    await expect(provider.send(message)).rejects.toThrow("down");
    expect(provider.sent).toEqual([]);

    provider.recover();
    await expect(provider.send(message)).resolves.toBeUndefined();
  });
});

describe("createEmailProvider", () => {
  it("defaults to the fake provider", () => {
    vi.stubEnv("EMAIL_PROVIDER", undefined);
    expect(createEmailProvider()).toBeInstanceOf(FakeEmailProvider);
  });

  it.each(["smtp", "Fake", "", "toString", "Resend"])("throws for %j", (name) => {
    vi.stubEnv("EMAIL_PROVIDER", name);
    expect(() => createEmailProvider()).toThrow("Unknown EMAIL_PROVIDER");
  });

  it("makes the Resend provider, and says which settings it needs", () => {
    vi.stubEnv("EMAIL_PROVIDER", "resend");
    for (const [key, from] of [["", "a@example.test"], ["re_test", ""], ["", ""]]) {
      vi.stubEnv("RESEND_API_KEY", key);
      vi.stubEnv("EMAIL_FROM", from);
      expect(() => createEmailProvider()).toThrow("needs RESEND_API_KEY and EMAIL_FROM");
    }
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("EMAIL_FROM", "Open Task <a@example.test>");
    expect(createEmailProvider()).toBeInstanceOf(ResendEmailProvider);
  });
});
