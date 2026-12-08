import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Auth, raw, skipCSRFCheck } from "@auth/core";
import pg from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  inject,
  it,
  vi,
} from "vitest";
import { authConfig } from "../../src/server/auth/config";
import {
  inspectSignInLink,
  prepareSignInLink,
  redeemSignInLink,
} from "../../src/server/auth/links";
import { createDbClient } from "../../src/server/db";
import { createAuthAdapter, findActiveActor } from "../../src/server/identity";
import {
  createMigratedDatabase,
  databaseUrl,
  dropDatabase,
  randomDatabaseName,
} from "../support/test-database";

// Its own database: other test files empty the outbox while they run.
const configured = inject("configuredDatabaseUrl");
const url = databaseUrl(configured, randomDatabaseName("test"));
const db = createDbClient(url);
beforeAll(() => createMigratedDatabase(url, configured));
afterAll(async () => {
  await db.$disconnect();
  await dropDatabase(url, configured);
});

const ORIGIN = "http://app.example.test";
const SECRET = "s".repeat(40);

beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", SECRET);
  vi.stubEnv("AUTH_URL", ORIGIN);
  vi.stubEnv("EMAIL_PROVIDER", "fake");
  // Refusals are logged; keep the output readable.
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

async function createUser(
  membership: "active" | "deactivated" | "none" = "active",
) {
  const email = `signin-${randomUUID()}@example.test`;
  const user = await db.user.create({ data: { email } });
  if (membership !== "none") {
    const workspace = await db.workspace.create({ data: { name: "Sign in" } });
    await db.membership.create({
      data: {
        workspaceId: workspace.id,
        userId: user.id,
        role: "MEMBER",
        deactivatedAt: membership === "deactivated" ? new Date() : null,
      },
    });
  }
  return { ...user, email };
}

const deactivate = (userId: string) =>
  db.membership.update({
    where: { userId },
    data: { deactivatedAt: new Date() },
  });

async function requestLink(address: string) {
  const deliver = await prepareSignInLink(address, db);
  await deliver();
}

async function linkFor(email: string): Promise<URL> {
  await requestLink(email);
  const [mail] = await db.outboundEmail.findMany({
    where: { to: email },
    orderBy: { createdAt: "desc" },
  });
  return new URL(mail.body.match(/https?:\/\/\S+/)![0]);
}

const tokenFor = async (email: string) =>
  (await linkFor(email)).searchParams.get("token")!;

// Tests in this file share the database, so every query names its own address.
const emails = (to: string) => db.outboundEmail.findMany({ where: { to } });
const tokens = (identifier: string) =>
  db.verificationToken.findMany({ where: { identifier } });
const sessions = (email: string) =>
  db.session.findMany({ where: { user: { email } } });

const counts = async (email: string) => ({
  users: await db.user.count({ where: { email } }),
  sessions: (await sessions(email)).length,
  tokens: (await tokens(email)).length,
  emails: (await emails(email)).length,
});

describe("requesting a link", () => {
  it("sends a known user a 15 minute link to the confirm page", async () => {
    const { email } = await createUser();
    const before = Date.now();

    const url = await linkFor(email);

    expect(url.origin + url.pathname).toBe(`${ORIGIN}/sign-in/confirm`);
    expect([...url.searchParams.keys()]).toEqual(["token"]);
    const [stored] = await tokens(email);
    expect(stored.token).not.toBe(url.searchParams.get("token"));
    expect(stored.expires.getTime()).toBeGreaterThanOrEqual(before + 900_000);
    expect(stored.expires.getTime()).toBeLessThanOrEqual(Date.now() + 900_000);
    expect(await emails(email)).toMatchObject([{ status: "SENT" }]);
  });

  it("finds the user whatever the capitals and spaces", async () => {
    const { email } = await createUser();

    await requestLink(`  ${email.toUpperCase()} `);

    expect(await emails(email)).toHaveLength(1);
  });

  it.each(["unknown", "none", "deactivated"] as const)(
    "does nothing at all for a user who is %s",
    async (kind) => {
      const email =
        kind === "unknown"
          ? `nobody-${randomUUID()}@example.test`
          : (await createUser(kind)).email;
      const before = await counts(email);

      await expect(requestLink(email)).resolves.toBeUndefined();

      expect(await counts(email)).toEqual(before);
      expect(before).toMatchObject({ sessions: 0, tokens: 0, emails: 0 });
    },
  );

  it("does the same database work for any kind of address", async () => {
    const addresses = {
      active: (await createUser()).email,
      deactivated: (await createUser("deactivated")).email,
      none: (await createUser("none")).email,
      unknown: `nobody-${randomUUID()}@example.test`,
    };
    // Every statement Prisma sends goes through node-postgres.
    const spy = vi.spyOn(pg.Client.prototype, "query");
    const statements: Record<string, number> = {};
    for (const [kind, email] of Object.entries(addresses)) {
      spy.mockClear();
      await prepareSignInLink(email, db);
      statements[kind] = spy.mock.calls.length;
    }

    expect(statements).toEqual({
      active: 1,
      deactivated: 1,
      none: 1,
      unknown: 1,
    });
  });

  it.each(["AUTH_SECRET", "AUTH_URL"])(
    "fails the same way for any address without %s",
    async (name) => {
      const { email } = await createUser();
      vi.stubEnv(name, "");

      for (const address of [email, "nobody@example.test"]) {
        await expect(prepareSignInLink(address, db)).rejects.toThrow(name);
      }
    },
  );
});

describe("Auth.js called directly", () => {
  const call = (request: Request) =>
    Auth(request, { ...authConfig(db), raw, skipCSRFCheck });

  it("refuses to send a link to an unknown address", async () => {
    const email = `stranger-${randomUUID()}@example.test`;

    await expect(
      call(
        new Request(`${ORIGIN}/api/auth/signin/email`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ email }),
        }),
      ),
    ).rejects.toMatchObject({ type: "AccessDenied" });

    expect(await counts(email)).toEqual({
      users: 0,
      sessions: 0,
      tokens: 0,
      emails: 0,
    });
  });

  it("creates no account even for a valid token", async () => {
    const identifier = `planted-${randomUUID()}@example.test`;
    const token = randomBytes(32).toString("hex");
    await db.verificationToken.create({
      data: {
        identifier,
        token: createHash("sha256").update(`${token}${SECRET}`).digest("hex"),
        expires: new Date(Date.now() + 60_000),
      },
    });
    const url = new URL(`${ORIGIN}/api/auth/callback/email`);
    url.search = new URLSearchParams({ token, email: identifier }).toString();

    // The app first: calling Auth.js outside a transaction uses the token up.
    await expect(redeemSignInLink(token, undefined, db)).resolves.toEqual({
      status: "expired",
    });
    await expect(call(new Request(url))).rejects.toMatchObject({
      type: "AccessDenied",
    });

    expect(await counts(identifier)).toMatchObject({ users: 0, sessions: 0 });
  });

  it("has no way to create a user through the adapter", async () => {
    await expect(
      createAuthAdapter(db).createUser!({
        id: randomUUID(),
        email: "new@example.test",
        emailVerified: null,
      }),
    ).rejects.toThrow("not created");
  });
});

describe("using a link", () => {
  it("is not used up by looking at it", async () => {
    const { email } = await createUser();
    const token = await tokenFor(email);

    for (let i = 0; i < 3; i += 1) {
      await expect(inspectSignInLink(token, db)).resolves.toEqual({
        status: "valid",
        email,
      });
    }
    expect(await sessions(email)).toEqual([]);
  });

  it("creates one session, once", async () => {
    const user = await createUser();
    const token = await tokenFor(user.email);

    const first = await redeemSignInLink(token, undefined, db);

    expect(first.status).toBe("signed-in");
    const [session] = await sessions(user.email);
    expect(session.userId).toBe(user.id);
    expect(first).toMatchObject({
      cookies: [
        {
          name: "authjs.session-token",
          value: session.sessionToken,
          options: { httpOnly: true, sameSite: "lax", secure: false },
        },
      ],
    });
    const stored = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(stored.emailVerified).not.toBeNull();

    await expect(redeemSignInLink(token, undefined, db)).resolves.toEqual({
      status: "used",
    });
    await expect(inspectSignInLink(token, db)).resolves.toEqual({
      status: "used",
    });
    expect(await sessions(user.email)).toHaveLength(1);
  });

  it("gives only one of several simultaneous attempts a session", async () => {
    const { email } = await createUser();
    const token = await tokenFor(email);

    const results = await Promise.all(
      Array.from({ length: 5 }, () => redeemSignInLink(token, undefined, db)),
    );

    expect(results.map((r) => r.status).sort()).toEqual([
      "signed-in",
      "used",
      "used",
      "used",
      "used",
    ]);
    expect(await sessions(email)).toHaveLength(1);
  });

  it("works just before 15 minutes and not after", async () => {
    const { email } = await createUser();
    const start = Date.now();
    vi.useFakeTimers({ toFake: ["Date"], now: start });
    const token = await tokenFor(email);

    vi.setSystemTime(start + 14 * 60_000 + 59_000);
    await expect(inspectSignInLink(token, db)).resolves.toMatchObject({
      status: "valid",
    });

    vi.setSystemTime(start + 15 * 60_000 + 1_000);
    await expect(inspectSignInLink(token, db)).resolves.toEqual({
      status: "expired",
    });
    await expect(redeemSignInLink(token, undefined, db)).resolves.toEqual({
      status: "expired",
    });
    expect(await sessions(email)).toEqual([]);
  });

  it.each([undefined, "", "abc", "f".repeat(64), { not: "" }, ["a", "b"]])(
    "refuses the token %j",
    async (token) => {
      await expect(redeemSignInLink(token, undefined, db)).resolves.toEqual({
        status: "expired",
      });
    },
  );

  it("treats a link as expired once its user is deactivated", async () => {
    const user = await createUser();
    const token = await tokenFor(user.email);
    await deactivate(user.id);

    await expect(inspectSignInLink(token, db)).resolves.toEqual({
      status: "expired",
    });
    await expect(redeemSignInLink(token, undefined, db)).resolves.toEqual({
      status: "expired",
    });

    expect(await sessions(user.email)).toEqual([]);
  });

  it("leaves the link usable when creating the session fails", async () => {
    const { email } = await createUser();
    const token = await tokenFor(email);
    await db.$executeRawUnsafe(
      `CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql
       AS $$ BEGIN RAISE EXCEPTION 'refused for a test'; END $$`,
    );
    await db.$executeRawUnsafe(
      `CREATE TRIGGER refuse BEFORE INSERT ON sessions
       FOR EACH ROW EXECUTE FUNCTION refuse()`,
    );
    try {
      await expect(redeemSignInLink(token, undefined, db)).resolves.toEqual({
        status: "failed",
      });
    } finally {
      await db.$executeRawUnsafe("DROP FUNCTION refuse() CASCADE");
    }

    const [stored] = await tokens(email);
    expect(stored.consumedAt).toBeNull();
    await expect(
      redeemSignInLink(token, undefined, db),
    ).resolves.toMatchObject({ status: "signed-in" });
  });

  it("ends the previous user's session when switching users", async () => {
    const first = await createUser();
    const second = await createUser();
    const a = await redeemSignInLink(
      await tokenFor(first.email),
      undefined,
      db,
    );
    if (a.status !== "signed-in") throw new Error("not signed in");

    await redeemSignInLink(
      await tokenFor(second.email),
      a.cookies[0].value,
      db,
    );

    expect(await sessions(first.email)).toEqual([]);
    expect(await sessions(second.email)).toHaveLength(1);
  });

  it("is not blocked by a stale session cookie", async () => {
    const { email } = await createUser();

    await expect(
      redeemSignInLink(await tokenFor(email), randomUUID(), db),
    ).resolves.toMatchObject({ status: "signed-in" });
  });

  it("marks the cookie secure on https", async () => {
    vi.stubEnv("AUTH_URL", "https://app.example.test");
    const { email } = await createUser();

    await expect(
      redeemSignInLink(await tokenFor(email), undefined, db),
    ).resolves.toMatchObject({
      cookies: [
        { name: "__Secure-authjs.session-token", options: { secure: true } },
      ],
    });
  });
});

describe("findActiveActor", () => {
  it("resolves an active membership", async () => {
    const user = await createUser();

    await expect(findActiveActor({ userId: user.id }, db)).resolves.toMatchObject(
      { userId: user.id, email: user.email, role: "MEMBER" },
    );
  });

  it("refuses a deactivated user and one without a membership", async () => {
    for (const kind of ["deactivated", "none"] as const) {
      const user = await createUser(kind);
      await expect(findActiveActor({ userId: user.id }, db)).resolves.toBeNull();
    }
  });

  it.each([undefined, "", "no-such-user"])(
    "finds nobody for the id %j",
    async (userId) => {
      await createUser();
      await expect(
        findActiveActor({ userId: userId as string }, db),
      ).resolves.toBeNull();
    },
  );
});
