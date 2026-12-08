import { Socket } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createEmailProvider,
  FakeEmailProvider,
} from "../../src/server/email/provider";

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

  it.each(["smtp", "Fake", "", "toString"])("throws for %j", (name) => {
    vi.stubEnv("EMAIL_PROVIDER", name);
    expect(() => createEmailProvider()).toThrow("Unknown EMAIL_PROVIDER");
  });
});
