// S43: the rules of a no-login approval link (one per refusal case and scope)
// and how its token is hashed. The database side is in
// tests/integration/approval-links.test.ts.
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  APPROVAL_LINK_DAYS,
  approvalLinkExpiry,
  approvalLinkState,
  isApprovalLinkToken,
  type LinkFacts,
  type LinkScopeFacts,
} from "../../src/lib/approval-link";
import {
  approvalLinkSecret,
  hashApprovalLinkToken,
} from "../../src/server/auth/approval-links";

const NOW = new Date("2026-12-10T10:00:00.000Z");
const later = (ms: number) => new Date(NOW.getTime() + ms);

const link = (changes: Partial<LinkFacts> = {}): LinkFacts => ({
  expiresAt: approvalLinkExpiry(NOW),
  revokedAt: null,
  ...changes,
});

function scope(changes: {
  approval?: Partial<LinkScopeFacts["approval"]>;
  task?: Partial<LinkScopeFacts["task"]>;
  recipient?: Partial<LinkScopeFacts["recipient"]>;
} = {}): LinkScopeFacts {
  return {
    approval: { status: "PENDING", decidedAt: null, shared: true, ...changes.approval },
    task: { clientId: "acme", visibility: "SHARED", ...changes.task },
    recipient: {
      role: "CLIENT",
      clientId: "acme",
      deactivatedAt: null,
      ...changes.recipient,
    },
  };
}

describe("approval link token", () => {
  it("is 64 lowercase hex characters", () => {
    expect(isApprovalLinkToken("a".repeat(64))).toBe(true);
    expect(isApprovalLinkToken("0123456789abcdef".repeat(4))).toBe(true);
    for (const bad of [
      "A".repeat(64),
      "a".repeat(63),
      "a".repeat(65),
      `${"a".repeat(63)}g`,
      "",
      undefined,
      null,
      64,
      ["a".repeat(64)],
    ]) {
      expect(isApprovalLinkToken(bad)).toBe(false);
    }
  });

  it("lasts 14 days", () => {
    expect(APPROVAL_LINK_DAYS).toBe(14);
    expect(approvalLinkExpiry(NOW).toISOString()).toBe("2026-12-24T10:00:00.000Z");
  });
});

describe("hashing", () => {
  beforeEach(() => {
    vi.stubEnv("AUTH_SECRET", "a".repeat(40));
    vi.stubEnv("APPROVAL_LINK_SECRET", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  const token = "f".repeat(64);

  it("is SHA-256 of the token and the secret, in hex", () => {
    expect(hashApprovalLinkToken(token, "s".repeat(32))).toBe(
      createHash("sha256").update(`${token}${"s".repeat(32)}`).digest("hex"),
    );
    expect(hashApprovalLinkToken(token, "s".repeat(32))).toMatch(/^[0-9a-f]{64}$/);
    expect(hashApprovalLinkToken(token, "s".repeat(32))).not.toContain(token);
  });

  it("falls back to AUTH_SECRET while APPROVAL_LINK_SECRET is empty", () => {
    expect(approvalLinkSecret()).toBe("a".repeat(40));
    expect(hashApprovalLinkToken(token)).toBe(
      hashApprovalLinkToken(token, "a".repeat(40)),
    );
  });

  it("uses APPROVAL_LINK_SECRET when set, so a different secret gives another hash", () => {
    vi.stubEnv("APPROVAL_LINK_SECRET", "b".repeat(32));
    expect(approvalLinkSecret()).toBe("b".repeat(32));
    expect(hashApprovalLinkToken(token)).not.toBe(
      hashApprovalLinkToken(token, "a".repeat(40)),
    );
  });

  it("refuses an APPROVAL_LINK_SECRET shorter than 32 characters", () => {
    vi.stubEnv("APPROVAL_LINK_SECRET", "short");
    expect(() => approvalLinkSecret()).toThrow(/APPROVAL_LINK_SECRET/);
  });

  it("refuses to fall back to a missing AUTH_SECRET", () => {
    vi.stubEnv("AUTH_SECRET", "");
    expect(() => approvalLinkSecret()).toThrow(/AUTH_SECRET/);
  });

  it("gives a tampered token another hash", () => {
    const tampered = `${"f".repeat(63)}e`;
    expect(hashApprovalLinkToken(tampered)).not.toBe(hashApprovalLinkToken(token));
  });
});

describe("approvalLinkState", () => {
  it("grants a waiting request to its recipient before expiry", () => {
    expect(approvalLinkState(link(), scope(), NOW)).toBe("valid");
    expect(approvalLinkState(link(), scope(), later(13 * 86_400_000))).toBe("valid");
  });

  it("refuses an unknown link or one whose request or recipient is gone", () => {
    expect(approvalLinkState(null, scope(), NOW)).toBe("invalid");
    expect(approvalLinkState(link(), null, NOW)).toBe("invalid");
  });

  it("refuses an expired link, from the moment it expires", () => {
    const expiresAt = later(1000);
    expect(approvalLinkState(link({ expiresAt }), scope(), later(999))).toBe("valid");
    expect(approvalLinkState(link({ expiresAt }), scope(), later(1000))).toBe("invalid");
    expect(approvalLinkState(link(), scope(), later(14 * 86_400_000))).toBe("invalid");
  });

  it("refuses a revoked link while the request waits", () => {
    expect(approvalLinkState(link({ revokedAt: NOW }), scope(), NOW)).toBe("invalid");
  });

  it("refuses a deactivated recipient", () => {
    expect(
      approvalLinkState(link(), scope({ recipient: { deactivatedAt: NOW } }), NOW),
    ).toBe("invalid");
  });

  it("refuses a recipient who is not a client user of the task's company", () => {
    for (const recipient of [
      { clientId: "northstar" },
      { clientId: null },
      { role: "ADMIN" },
      { role: "MANAGER", clientId: null },
    ]) {
      expect(approvalLinkState(link(), scope({ recipient }), NOW)).toBe("invalid");
    }
    expect(
      approvalLinkState(
        link(),
        scope({ task: { clientId: null }, recipient: { clientId: null } }),
        NOW,
      ),
    ).toBe("invalid");
  });

  it("refuses an Internal task or a version that was never shared", () => {
    expect(
      approvalLinkState(link(), scope({ task: { visibility: "INTERNAL" } }), NOW),
    ).toBe("invalid");
    expect(
      approvalLinkState(link(), scope({ approval: { shared: false } }), NOW),
    ).toBe("invalid");
  });

  it("refuses a withdrawn or superseded request", () => {
    expect(
      approvalLinkState(
        link({ revokedAt: NOW }),
        scope({ approval: { status: "SUPERSEDED" } }),
        NOW,
      ),
    ).toBe("invalid");
    // Even if, somehow, the link was not revoked.
    expect(
      approvalLinkState(link(), scope({ approval: { status: "SUPERSEDED" } }), NOW),
    ).toBe("invalid");
  });

  it("shows a decided request read-only to a link closed by that decision", () => {
    for (const status of ["APPROVED", "CHANGES_REQUESTED"] as const) {
      const decided = scope({ approval: { status, decidedAt: NOW } });
      expect(approvalLinkState(link({ revokedAt: NOW }), decided, NOW)).toBe("decided");
      expect(approvalLinkState(link({ revokedAt: later(5) }), decided, NOW)).toBe(
        "decided",
      );
    }
  });

  it("refuses a decided request to a link revoked before the decision", () => {
    const decided = scope({ approval: { status: "APPROVED", decidedAt: NOW } });
    expect(approvalLinkState(link({ revokedAt: later(-1) }), decided, NOW)).toBe(
      "invalid",
    );
  });

  it("refuses a decided request once the link expired or the recipient left", () => {
    const decided = { status: "APPROVED" as const, decidedAt: NOW };
    expect(
      approvalLinkState(
        link({ revokedAt: NOW }),
        scope({ approval: decided }),
        later(15 * 86_400_000),
      ),
    ).toBe("invalid");
    expect(
      approvalLinkState(
        link({ revokedAt: NOW }),
        scope({ approval: decided, recipient: { deactivatedAt: NOW } }),
        NOW,
      ),
    ).toBe("invalid");
  });
});
