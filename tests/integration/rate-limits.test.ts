// E01 S101: limits on sign-in, sign-up and invitation emails, against a real
// database. The server functions are called as the forms call them.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { LIMITS } from "../../src/lib/rate-limits";
import { checkLinkRequest, mayEmailInvitation } from "../../src/server/auth/limits";
import { inviteMember, resendInvitation } from "../../src/server/auth/team";
import { createDbClient } from "../../src/server/db";
import { findActiveActor } from "../../src/server/identity";
import {
  createMigratedDatabase,
  databaseUrl,
  dropDatabase,
  randomDatabaseName,
} from "../support/test-database";

const configured = inject("configuredDatabaseUrl");
const url = databaseUrl(configured, randomDatabaseName("test"));
const db = createDbClient(url);
beforeAll(() => createMigratedDatabase(url, configured));
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
});

const NOW = new Date("2026-12-22T10:00:00Z");
const later = (ms: number) => new Date(NOW.getTime() + ms);
const address = () => `limit-${randomUUID()}@example.test`;
let logged: string[];

beforeEach(async () => {
  await db.rateLimit.deleteMany();
  vi.stubEnv("AUTH_SECRET", "s".repeat(40));
  vi.stubEnv("AUTH_URL", "http://app.example.test");
  vi.stubEnv("EMAIL_PROVIDER", "fake");
  vi.stubEnv("TRUSTED_PROXY_HOPS", "");
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...parts) => {
    logged.push(parts.map(String).join(" "));
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const ask = (
  email: string,
  { kind = "sign-in" as "sign-in" | "sign-up", from = null as string | null, now = NOW } = {},
) => checkLinkRequest(kind, email, from, db, now);

/** Fills a limit's count, to one below or at its end, without that many calls. */
const setHits = (hits: number) => db.rateLimit.updateMany({ data: { hits } });

describe("the limit of one address", () => {
  it("skips the sixth request, however the address is typed, until 15 minutes after the first", async () => {
    const email = address();
    for (let i = 0; i < 5; i += 1) expect(await ask(email, { now: later(i * 60_000) })).toBe("send");
    expect(await ask(` ${email.toUpperCase()} `)).toBe("skip");
    expect(await ask(email, { now: later(15 * 60_000 - 1) })).toBe("skip");
    // Asking while over the limit did not move its end.
    expect(await ask(email, { now: later(15 * 60_000) })).toBe("send");
  });

  it("touches no other address, and sign-in and sign-up count apart", async () => {
    const email = address();
    for (let i = 0; i < 6; i += 1) await ask(email);
    expect(await ask(address())).toBe("send");
    expect(await ask(email, { kind: "sign-up" })).toBe("send");
  });

  it("counts requests that come at the same moment", async () => {
    const email = address();
    const answers = await Promise.all(Array.from({ length: 12 }, () => ask(email)));
    expect(answers.filter((answer) => answer === "send")).toHaveLength(5);
  });

  it("stores and logs no address, and logs once a window", async () => {
    const email = address();
    for (let i = 0; i < 9; i += 1) await ask(email);
    expect(JSON.stringify(await db.rateLimit.findMany())).not.toContain("limit-");
    expect(logged).toEqual(["[auth] event=rate-limited code=signInAddress"]);
  });
});

describe("the limit of one network", () => {
  it("refuses, whatever the address, counting the entry our proxy added", async () => {
    vi.stubEnv("TRUSTED_PROXY_HOPS", "1");
    expect(await ask(address(), { from: "1.1.1.1, 203.0.113.9" })).toBe("send");
    await setHits(LIMITS.network.max);
    // A made-up first entry does not help.
    expect(await ask(address(), { from: "2.2.2.2, 203.0.113.9" })).toBe("refuse");
    expect(await ask(address(), { kind: "sign-up", from: "203.0.113.9" })).toBe("refuse");
    expect(await ask(address(), { from: "203.0.113.10" })).toBe("send");
  });

  it("is not applied when no proxy is trusted", async () => {
    await ask(address(), { from: "203.0.113.9" });
    expect(await db.rateLimit.count()).toBe(1);
  });
});

describe("the limit of all sign-ups", () => {
  it("refuses sign-ups only; one address asked for repeatedly does not use it up", async () => {
    const email = address();
    for (let i = 0; i < 20; i += 1) await ask(email, { kind: "sign-up" });
    expect((await db.rateLimit.findMany({ select: { hits: true } })).map((r) => r.hits).sort()).toEqual([20, 5]);
    await setHits(LIMITS.signUpTotal.max);
    expect(await ask(address(), { kind: "sign-up" })).toBe("refuse");
    expect(await ask(address())).toBe("send");
  });
});

describe("invitations", () => {
  async function admin() {
    const user = await db.user.create({ data: { email: address(), name: "Asha Rao" } });
    await db.workspace.create({
      data: { name: "Studio", memberships: { create: { userId: user.id, role: "ADMIN" } } },
    });
    return (await findActiveActor({ userId: user.id }, db))!;
  }

  it("over the limit are saved but reported as not sent, and Resend works once it has passed", async () => {
    const actor = await admin();
    const email = address();
    expect(await inviteMember(actor, { email, role: "MEMBER" }, db)).toEqual({ status: "sent", email });
    const { id } = await db.invitation.findFirstOrThrow({ where: { email } });
    await setHits(LIMITS.inviteAddress.max);
    const mails = () => db.outboundEmail.count({ where: { to: email } });
    expect(await mails()).toBe(1);
    expect(await resendInvitation(actor, id, db)).toEqual({ status: "not-sent", email });
    expect(await mails()).toBe(1);
    expect((await db.invitation.findUniqueOrThrow({ where: { id } })).emailFailed).toBe(true);

    await db.rateLimit.updateMany({ data: { resetsAt: new Date(0) } });
    expect(await resendInvitation(actor, id, db)).toEqual({ status: "sent", email });
    expect(await mails()).toBe(2);
  });

  it("count per workspace, and per address across workspaces", async () => {
    const workspace = randomUUID();
    expect(await mayEmailInvitation(workspace, address(), db, NOW)).toBe(true);
    await setHits(LIMITS.inviteWorkspace.max);
    expect(await mayEmailInvitation(workspace, address(), db, NOW)).toBe(false);
    expect(await mayEmailInvitation(randomUUID(), address(), db, NOW)).toBe(true);

    await db.rateLimit.deleteMany();
    const email = address();
    for (let i = 0; i < 10; i += 1) expect(await mayEmailInvitation(randomUUID(), email, db, NOW)).toBe(true);
    expect(await mayEmailInvitation(randomUUID(), email, db, NOW)).toBe(false);
  });
});
