import { describe, expect, it } from "vitest";
import {
  base32,
  captureAddress,
  captureDomain,
  checkSender,
  DEFAULT_CAPTURE_DOMAIN,
  isCaptureToken,
  maskToken,
  newCaptureToken,
  reasonLabel,
  shortHash,
  TOKEN_LENGTH,
} from "../../src/lib/capture";

describe("capture tokens", () => {
  it("is 128 bits of base32: 26 lowercase letters and digits 2 to 7", () => {
    const token = newCaptureToken();
    expect(token).toHaveLength(TOKEN_LENGTH);
    expect(token).toMatch(/^[a-z2-7]{26}$/);
    expect(isCaptureToken(token)).toBe(true);
  });

  it("encodes as RFC 4648 base32 (lowercase, unpadded)", () => {
    expect(base32(new Uint8Array([]))).toBe("");
    expect(base32(new TextEncoder().encode("f"))).toBe("my");
    expect(base32(new TextEncoder().encode("fo"))).toBe("mzxq");
    expect(base32(new TextEncoder().encode("foobar"))).toBe("mzxw6ytboi");
    expect(base32(new Uint8Array(16))).toBe("a".repeat(26));
    expect(base32(new Uint8Array(16).fill(255))).toBe("7".repeat(25) + "4");
  });

  it("draws all 16 bytes from the random source", () => {
    const seen: number[] = [];
    newCaptureToken((bytes) => {
      seen.push(bytes.length);
      return bytes.fill(7);
    });
    expect(seen).toEqual([16]);
  });

  it("never repeats across many draws", () => {
    const tokens = new Set(Array.from({ length: 5_000 }, () => newCaptureToken()));
    expect(tokens.size).toBe(5_000);
  });

  it.each([
    "",
    "short",
    "A".repeat(26),
    "a".repeat(25),
    "a".repeat(27),
    `${"a".repeat(25)}1`,
    `${"a".repeat(25)}+`,
    `${"a".repeat(25)}\0`,
  ])("refuses %j as a token", (value) => {
    expect(isCaptureToken(value)).toBe(false);
  });

  it("refuses what is not a string", () => {
    for (const value of [null, undefined, 7, {}, ["a".repeat(26)]]) {
      expect(isCaptureToken(value)).toBe(false);
    }
  });

  it("is masked for logs", () => {
    const token = newCaptureToken();
    expect(maskToken(token)).toBe(`${token.slice(0, 4)}...`);
    expect(maskToken(token)).not.toContain(token);
  });
});

describe("capture addresses", () => {
  it("builds capture+token@domain", () => {
    expect(captureAddress("abc", "in.opentask.app")).toBe(
      "capture+abc@in.opentask.app",
    );
  });

  it("takes the domain from the setting, or falls back to the default", () => {
    expect(captureDomain(undefined)).toBe(DEFAULT_CAPTURE_DOMAIN);
    expect(captureDomain("")).toBe("in.opentask.app");
    expect(captureDomain("  Mail.Example.COM ")).toBe("mail.example.com");
    for (const bad of ["nodot", "a@b.example", "x.example/path", "has space.example", "-a.example"]) {
      expect(captureDomain(bad), bad).toBe(DEFAULT_CAPTURE_DOMAIN);
    }
  });
});

describe("checkSender", () => {
  it("lowercases and trims an email address", () => {
    expect(checkSender("EMAIL", "  Orders@Northwind.Example ")).toEqual({
      ok: true,
      value: "orders@northwind.example",
    });
  });

  it.each(["", "   ", "orders@northwind", "orders", "a b@c.example", "@c.example", "a@@c.example"])(
    "refuses %j as an email address",
    (value) => {
      const result = checkSender("EMAIL", value);
      expect(result).toEqual({
        ok: false,
        message: "Enter a full email address, like name@example.com.",
      });
    },
  );

  it("lowercases a domain", () => {
    expect(checkSender("DOMAIN", " Northwind.Example ")).toEqual({
      ok: true,
      value: "northwind.example",
    });
    expect(checkSender("DOMAIN", "mail.northwind.co.uk").ok).toBe(true);
  });

  it.each([
    "",
    "@northwind.example",
    "@northwind.example/mail",
    "northwind.example/mail",
    "orders@northwind.example",
    "northwind",
    "*.northwind.example",
    "north wind.example",
    "https://northwind.example",
    "northwind.example:25",
  ])("refuses %j as a domain", (value) => {
    expect(checkSender("DOMAIN", value)).toEqual({
      ok: false,
      message: "Enter only the domain, like northwind.example. No @ and no path.",
    });
  });

  it("refuses an unknown type and non-text values", () => {
    expect(checkSender("PHONE", "+911234567890").ok).toBe(false);
    expect(checkSender(undefined, "a@b.example").ok).toBe(false);
    expect(checkSender("EMAIL", 7).ok).toBe(false);
    expect(checkSender("DOMAIN", null).ok).toBe(false);
  });
});

describe("the unmatched list's wording", () => {
  it("names the reason, never message text", () => {
    expect(reasonLabel("REJECTED_SENDER", "not_allowed").text).toBe("Sender not allowed");
    expect(reasonLabel("REJECTED_SENDER", null).text).toBe("Sender not allowed");
    expect(reasonLabel("REJECTED_SENDER", "unverified").text).toBe(
      "Not verified (SPF or DKIM failed)",
    );
    expect(reasonLabel("REJECTED_SENDER", "rate_sender").text).toContain("limit 20");
    expect(reasonLabel("REJECTED_ADDRESS", "address_off").text).toBe("Address is off");
    expect(reasonLabel("UNMATCHED", "auto_mail").text).toBe("Automatic message, ignored");
    expect(reasonLabel("UNMATCHED", "own_mail").text).toBe("Sent by OpenTask, ignored");
    expect(reasonLabel("UNMATCHED", "empty").text).toBe("Empty message, ignored");
    expect(reasonLabel("UNMATCHED", "no_owner").text).toContain("No active Admin");
    expect(reasonLabel("UNMATCHED", "create_failed").text).toBe("The task could not be created");
    expect(reasonLabel("UNMATCHED", "reply_no_rights")).toEqual({
      text: "Reply not applied: sender cannot edit this task",
      tone: "warn",
    });
    expect(reasonLabel("UNMATCHED", "reply_closed")).toEqual({
      text: "Reply not applied: task already completed",
      tone: "warn",
    });
    expect(reasonLabel("UNMATCHED", "match_failed")).toEqual({
      text: "Matched a task but could not be filed on it",
      tone: "warn",
    });
    expect(reasonLabel("UNMATCHED", "no_match")).toEqual({
      text: "No matching task or client",
      tone: "grey",
    });
  });

  it("shows eight characters of the hash", () => {
    expect(shortHash("7c41e9a2deadbeef")).toBe("7c41e9a2");
  });
});
