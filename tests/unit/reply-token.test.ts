// E10 S85: the signed Reply-To address of a notification, its Message-ID and the
// reply hint. Pure.
import { describe, expect, it } from "vitest";
import {
  addReplyHint,
  notificationMessageId,
  REPLY_HINT,
  replyAddress,
  signReplyToken,
  tokenFromReplyAddress,
  verifyReplyToken,
} from "../../src/lib/reply-token";

const SECRET = "unit-test-secret-0123456789abcdef";
const WORKSPACE = "6f1c2a3e-1b2c-4d5e-8f90-a1b2c3d4e5f6";

describe("the reply token", () => {
  it("names the workspace and the task and verifies with the same secret", () => {
    const token = signReplyToken(SECRET, { workspaceId: WORKSPACE, number: 305 });
    expect(verifyReplyToken(SECRET, token)).toEqual({ workspaceId: WORKSPACE, number: 305 });
  });

  it("is lowercase and fits a mail local part (64 characters with reply+)", () => {
    const token = signReplyToken(SECRET, { workspaceId: WORKSPACE, number: 99_999_999 });
    expect(token).toBe(token.toLowerCase());
    expect(`reply+${token}`.length).toBeLessThanOrEqual(64);
    expect(() => signReplyToken(SECRET, { workspaceId: WORKSPACE, number: 100_000_000 })).toThrow(RangeError);
    expect(() => signReplyToken(SECRET, { workspaceId: WORKSPACE, number: 0 })).toThrow(RangeError);
  });

  it("is different for another task or workspace, so one cannot be made from another", () => {
    const a = signReplyToken(SECRET, { workspaceId: WORKSPACE, number: 1 });
    const b = signReplyToken(SECRET, { workspaceId: WORKSPACE, number: 2 });
    const c = signReplyToken(SECRET, { workspaceId: "11111111-1111-4111-8111-111111111111", number: 1 });
    expect(new Set([a, b, c]).size).toBe(3);
  });

  it("refuses a token whose task number, workspace or signature was changed", () => {
    const token = signReplyToken(SECRET, { workspaceId: WORKSPACE, number: 305 });
    const [number, workspace, signature] = token.split(".");
    expect(verifyReplyToken(SECRET, `306.${workspace}.${signature}`)).toBeNull();
    expect(
      verifyReplyToken(SECRET, `${number}.${"1".repeat(32)}.${signature}`),
    ).toBeNull();
    const flipped = `${signature!.slice(0, -1)}${signature!.endsWith("0") ? "1" : "0"}`;
    expect(verifyReplyToken(SECRET, `${number}.${workspace}.${flipped}`)).toBeNull();
  });

  it("refuses another secret, an empty secret and malformed tokens", () => {
    const token = signReplyToken(SECRET, { workspaceId: WORKSPACE, number: 305 });
    expect(verifyReplyToken("another-secret", token)).toBeNull();
    expect(verifyReplyToken("", token)).toBeNull();
    for (const bad of ["", "305", "0.a.b", "305..", `305.${"z".repeat(32)}.${"0".repeat(16)}`, "-1.x.y"]) {
      expect(verifyReplyToken(SECRET, bad)).toBeNull();
    }
  });
});

describe("the reply address", () => {
  it("builds reply+<token>@domain and reads the token back, whatever the case", () => {
    const token = signReplyToken(SECRET, { workspaceId: WORKSPACE, number: 7 });
    const address = replyAddress(token, "in.example.test");
    expect(address).toBe(`reply+${token}@in.example.test`);
    expect(tokenFromReplyAddress(address)).toBe(token);
    expect(tokenFromReplyAddress(address.toUpperCase())).toBe(token);
  });

  it("is not a forwarding address", () => {
    expect(tokenFromReplyAddress("capture+abcdefghijklmnopqrstuvwxyz@in.example.test")).toBeNull();
    expect(tokenFromReplyAddress("someone@example.test")).toBeNull();
  });
});

describe("the notification Message-ID", () => {
  it("is unique, names the task and is made on our domain", () => {
    const a = notificationMessageId(305, "in.example.test");
    const b = notificationMessageId(305, "in.example.test");
    // Without angle brackets: the header adds them, and it is stored as it is.
    expect(a).toMatch(/^n-305-[0-9a-f]{18}@in\.example\.test$/);
    expect(a).not.toBe(b);
  });
});

describe("the reply hint", () => {
  const body = [
    "Hello Priya,",
    "",
    "Sam assigned you a task.",
    "",
    "Open the task:",
    "https://app.example/tasks/T-305",
    "",
    "You get this because T-305 was assigned to you. Change what you get in My profile. Replies to this email are not read.",
  ].join("\n");

  it("goes in front of the footer, which stops saying replies are not read", () => {
    const withHint = addReplyHint(body);
    const parts = withHint.split("\n\n");
    expect(parts.at(-2)).toBe(REPLY_HINT);
    expect(parts.at(-1)).toBe(
      "You get this because T-305 was assigned to you. Change what you get in My profile.",
    );
    expect(withHint).not.toContain("not read");
    expect(REPLY_HINT).toContain("Need 2 more days");
    expect(REPLY_HINT).toContain("it does not close by itself");
  });
});
