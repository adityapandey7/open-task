import { randomUUID } from "node:crypto";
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
import { TERMS_VERSION } from "../../src/lib/terms";
import {
  inspectSignInLink,
  prepareSignInLink,
  redeemSignInLink,
} from "../../src/server/auth/links";
import {
  inspectSignUpLink,
  prepareSignUpEmail,
  redeemSignUpLink,
} from "../../src/server/auth/sign-up";
import { createDbClient } from "../../src/server/db";
import { findActiveActor } from "../../src/server/identity";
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
let logged: string[];

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", "s".repeat(40));
  vi.stubEnv("AUTH_URL", ORIGIN);
  vi.stubEnv("EMAIL_PROVIDER", "fake");
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...parts) => {
    logged.push(parts.map(String).join(" "));
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// Tests share the database, so every one uses its own address and names.
function newDetails() {
  const id = randomUUID().slice(0, 8);
  return {
    businessName: `Brightlane ${id}`,
    name: "Priya Sharma",
    email: `priya-${id}@example.test`,
  };
}
type Details = ReturnType<typeof newDetails>;

async function createUser(
  email: string,
  membership: "active" | "deactivated" | "none",
) {
  const user = await db.user.create({ data: { email } });
  if (membership !== "none") {
    const workspace = await db.workspace.create({ data: { name: "Other" } });
    await db.membership.create({
      data: {
        workspaceId: workspace.id,
        userId: user.id,
        role: "MEMBER",
        deactivatedAt: membership === "deactivated" ? new Date() : null,
      },
    });
  }
  return user;
}

async function request(details: Details) {
  const deliver = await prepareSignUpEmail(details, db);
  await deliver();
}

const emails = (to: string) =>
  db.outboundEmail.findMany({ where: { to }, orderBy: { createdAt: "asc" } });
const requests = (email: string) =>
  db.signUpRequest.findMany({ where: { email } });

/** The token in the newest email to this address. */
async function newestToken(email: string): Promise<string> {
  const mail = (await emails(email)).at(-1)!;
  const link = new URL(mail.body.match(/https?:\/\/\S+/)![0]);
  return link.searchParams.get("token")!;
}

async function tokenFor(details: Details): Promise<string> {
  await request(details);
  return newestToken(details.email);
}

/** Everything a confirmation could create for this sign-up. */
async function created({ email, businessName }: Details) {
  return {
    users: await db.user.count({ where: { email } }),
    workspaces: await db.workspace.count({ where: { name: businessName } }),
    memberships: await db.membership.count({ where: { user: { email } } }),
    sessions: await db.session.count({ where: { user: { email } } }),
  };
}
const NOTHING = { users: 0, workspaces: 0, memberships: 0, sessions: 0 };
const ONE = { users: 1, workspaces: 1, memberships: 1, sessions: 1 };

const redeem = (token: unknown, current?: string) =>
  redeemSignUpLink(token, current, db);

/** Makes inserting into a table fail while `run` does its work. */
async function refusingInserts(table: string, run: () => Promise<void>) {
  await db.$executeRawUnsafe(
    `CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql
     AS $$ BEGIN RAISE EXCEPTION 'refused for a test'; END $$`,
  );
  await db.$executeRawUnsafe(
    `CREATE TRIGGER refuse BEFORE INSERT ON ${table}
     FOR EACH ROW EXECUTE FUNCTION refuse()`,
  );
  try {
    await run();
  } finally {
    await db.$executeRawUnsafe("DROP FUNCTION refuse() CASCADE");
  }
}

describe("requesting a sign-up", () => {
  it("stores the details and a hash, and creates no account", async () => {
    const details = newDetails();
    const before = Date.now();

    // Typed untidily: what is stored and mailed to is trimmed and lowercase.
    await request({
      ...details,
      email: ` ${details.email.toUpperCase()} `,
      businessName: ` ${details.businessName} `,
    });
    const token = await newestToken(details.email);

    const [stored] = await requests(details.email);
    expect(stored).toMatchObject({ ...details, consumedAt: null });
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(stored)).not.toContain(token);
    expect(stored.expires.getTime()).toBeGreaterThanOrEqual(before + 900_000);
    expect(stored.expires.getTime()).toBeLessThanOrEqual(Date.now() + 900_000);
    expect(await created(details)).toEqual(NOTHING);

    const [mail] = await emails(details.email);
    expect(mail).toMatchObject({
      status: "SENT",
      subject: "Confirm your Open Task workspace",
      body: [
        "Open this link to finish creating your Open Task workspace:",
        `${ORIGIN}/sign-up/confirm?token=${token}`,
        "The link works once and expires in 15 minutes.",
        "Did not ask for this? You can ignore this email. Nothing will be created.",
      ].join("\n\n"),
    });
  });

  it("tells an active account to sign in, without a link", async () => {
    const details = newDetails();
    await createUser(details.email, "active");

    await request(details);

    expect(await requests(details.email)).toEqual([]);
    expect(await emails(details.email)).toMatchObject([
      {
        subject: "You already have an Open Task account",
        body: [
          "Someone, probably you, tried to create a workspace with this email address. This address already has an account, so no new workspace was created.",
          "Sign in here:",
          `${ORIGIN}/sign-in`,
          "Each account belongs to one workspace. To create another, use a different email address.",
          "Did not ask for this? You can ignore this email.",
        ].join("\n\n"),
      },
    ]);
  });

  it("tells a deactivated account it is not active", async () => {
    const details = newDetails();
    await createUser(details.email, "deactivated");

    await request(details);

    expect(await requests(details.email)).toEqual([]);
    expect(await emails(details.email)).toMatchObject([
      {
        subject: "Your Open Task account is not active",
        body: [
          "Someone, probably you, tried to create a workspace with this email address. This address belongs to an account that has been deactivated, so no new workspace was created.",
          "To get access again, ask the Admin of your workspace. To create a separate workspace, use a different email address.",
          "Did not ask for this? You can ignore this email.",
        ].join("\n\n"),
      },
    ]);
  });

  it("does the same work before answering for any kind of address", async () => {
    const kinds = ["unknown", "none", "active", "deactivated"] as const;
    const all = [];
    for (const kind of kinds) {
      const details = newDetails();
      if (kind !== "unknown") await createUser(details.email, kind);
      all.push([kind, details] as const);
    }
    const spy = vi.spyOn(pg.Client.prototype, "query");
    const statements: Record<string, number> = {};
    for (const [kind, details] of all) {
      spy.mockClear();
      await prepareSignUpEmail(details, db);
      statements[kind] = spy.mock.calls.length;
    }

    expect(statements).toEqual({
      unknown: 1,
      none: 1,
      active: 1,
      deactivated: 1,
    });
  });

  it("stores nothing for invalid details", async () => {
    const details = { ...newDetails(), name: " " };

    await expect(prepareSignUpEmail(details, db)).rejects.toThrow("Not valid");

    expect(await requests(details.email)).toEqual([]);
    expect(await emails(details.email)).toEqual([]);
  });

  it.each(["AUTH_SECRET", "AUTH_URL"])(
    "fails before storing anything without %s",
    async (variable) => {
      const details = newDetails();
      vi.stubEnv(variable, "");

      await expect(prepareSignUpEmail(details, db)).rejects.toThrow(variable);

      expect(await requests(details.email)).toEqual([]);
    },
  );
});

describe("using a sign-up link", () => {
  it("creates nothing by looking at it", async () => {
    const details = newDetails();
    const token = await tokenFor(details);

    for (let i = 0; i < 3; i += 1) {
      await expect(inspectSignUpLink(token, db)).resolves.toEqual({
        status: "valid",
        ...details,
      });
    }

    expect(await created(details)).toEqual(NOTHING);
    expect((await requests(details.email))[0].consumedAt).toBeNull();
  });

  it("creates the workspace, its Admin and a session, once", async () => {
    const details = newDetails();
    const token = await tokenFor(details);

    const first = await redeem(token);

    if (first.status !== "created") throw new Error(first.status);
    expect(await created(details)).toEqual(ONE);
    const user = await db.user.findUniqueOrThrow({
      where: { email: details.email },
      include: { membership: { include: { workspace: true } }, sessions: true },
    });
    expect(user.name).toBe(details.name);
    expect(user.emailVerified).not.toBeNull();
    expect(user.membership).toMatchObject({
      role: "ADMIN",
      deactivatedAt: null,
      workspace: { name: details.businessName },
    });
    expect(first.cookies).toEqual([
      {
        name: "authjs.session-token",
        value: user.sessions[0].sessionToken,
        options: {
          httpOnly: true,
          sameSite: "lax",
          path: "/",
          secure: false,
          expires: user.sessions[0].expires,
        },
      },
    ]);
    await expect(
      findActiveActor({ userId: user.id }, db),
    ).resolves.toMatchObject({ role: "ADMIN" });

    await expect(redeem(token)).resolves.toEqual({ status: "used" });
    await expect(inspectSignUpLink(token, db)).resolves.toEqual({
      status: "used",
    });
    expect(await created(details)).toEqual(ONE);
  });

  it("records that the new Admin agreed to the Terms, once and when they did (S102)", async () => {
    const details = newDetails();
    const token = await tokenFor(details);
    const request = await db.signUpRequest.findFirstOrThrow({ where: { email: details.email } });
    expect(request.termsVersion).toBe(TERMS_VERSION);
    const agreed = async () => {
      const user = await db.user.findUnique({ where: { email: details.email } });
      return db.consentRecord.findMany({
        where: { userId: user?.id ?? "nobody" },
        select: { kind: true, action: true, version: true, recordedAt: true },
      });
    };
    expect(await agreed()).toEqual([]);

    await redeem(token);
    await redeem(token);

    expect(await agreed()).toEqual([
      { kind: "TERMS", action: "ACCEPTED", version: TERMS_VERSION, recordedAt: request.createdAt },
    ]);
  });

  it("still works for a request made before the Terms existed, recording nothing", async () => {
    const details = newDetails();
    const token = await tokenFor(details);
    await db.signUpRequest.updateMany({ where: { email: details.email }, data: { termsVersion: null } });
    expect((await redeem(token)).status).toBe("created");
    const user = await db.user.findUniqueOrThrow({ where: { email: details.email } });
    expect(await db.consentRecord.count({ where: { userId: user.id } })).toBe(0);
  });

  it("creates one workspace from simultaneous attempts", async () => {
    const details = newDetails();
    const token = await tokenFor(details);

    const results = await Promise.all(
      Array.from({ length: 5 }, () => redeem(token)),
    );

    expect(results.map((r) => r.status).sort()).toEqual([
      "created",
      "used",
      "used",
      "used",
      "used",
    ]);
    expect(await created(details)).toEqual(ONE);
  });

  it("refuses a second link once the first is confirmed", async () => {
    const details = newDetails();
    const first = await tokenFor(details);
    const second = await tokenFor(details);
    await redeem(first);

    await expect(inspectSignUpLink(second, db)).resolves.toEqual({
      status: "has-account",
      email: details.email,
    });
    await expect(redeem(second)).resolves.toEqual({ status: "has-account" });
    expect(await created(details)).toEqual(ONE);
  });

  // Repeated, with and without an existing user, since the winner of a race and
  // the point where the other loses vary.
  it.each(["no user yet", "a user without a membership"])(
    "creates one workspace from two links confirmed at once, with %s",
    async (start) => {
      for (let round = 0; round < 5; round += 1) {
        const details = newDetails();
        if (start !== "no user yet") await createUser(details.email, "none");
        const other = { ...details, businessName: `${details.businessName} 2` };
        const tokens = [await tokenFor(details), await tokenFor(other)];

        const results = await Promise.all(tokens.map((t) => redeem(t)));

        expect(results.map((r) => r.status).sort()).toEqual([
          "created",
          "has-account",
        ]);
        const first = await created(details);
        const second = await created(other);
        expect(first.workspaces + second.workspaces).toBe(1);
        expect(first).toMatchObject({ users: 1, memberships: 1, sessions: 1 });
      }
    },
  );

  it("reuses a user without a membership, dropping old sessions", async () => {
    const details = newDetails();
    const user = await createUser(details.email, "none");
    await db.session.create({
      data: {
        userId: user.id,
        sessionToken: "left-over",
        expires: new Date(Date.now() + 60_000),
      },
    });

    await expect(redeem(await tokenFor(details))).resolves.toMatchObject({
      status: "created",
    });

    expect(await created(details)).toEqual(ONE);
    const stored = await db.user.findUniqueOrThrow({
      where: { email: details.email },
      include: { sessions: true },
    });
    expect(stored.id).toBe(user.id);
    expect(stored.name).toBe(details.name);
    expect(stored.sessions[0].sessionToken).not.toBe("left-over");
  });

  it.each(["active", "deactivated"] as const)(
    "refuses when the address has gained an %s membership",
    async (membership) => {
      const details = newDetails();
      const token = await tokenFor(details);
      await createUser(details.email, membership);

      await expect(redeem(token)).resolves.toEqual({ status: "has-account" });

      expect(await created(details)).toMatchObject({
        workspaces: 0,
        sessions: 0,
      });
    },
  );

  it("works just before 15 minutes and not after", async () => {
    const details = newDetails();
    const start = Date.now();
    vi.useFakeTimers({ toFake: ["Date"], now: start });
    const token = await tokenFor(details);

    vi.setSystemTime(start + 14 * 60_000 + 59_000);
    await expect(inspectSignUpLink(token, db)).resolves.toMatchObject({
      status: "valid",
    });

    vi.setSystemTime(start + 15 * 60_000 + 1_000);
    await expect(inspectSignUpLink(token, db)).resolves.toEqual({
      status: "expired",
    });
    await expect(redeem(token)).resolves.toEqual({ status: "expired" });
    expect(await created(details)).toEqual(NOTHING);
  });

  it.each([undefined, "", "abc", "f".repeat(64), "\0", { not: "" }, ["a"]])(
    "refuses the token %j",
    async (token) => {
      await expect(redeem(token)).resolves.toEqual({ status: "expired" });
    },
  );

  it.each(["users", "workspaces", "memberships", "sessions"])(
    "leaves nothing behind and the link usable when inserting into %s fails",
    async (table) => {
      const details = newDetails();
      const token = await tokenFor(details);

      await refusingInserts(table, async () => {
        await expect(redeem(token)).resolves.toEqual({ status: "failed" });
      });

      expect(await created(details)).toEqual(NOTHING);
      expect((await requests(details.email))[0].consumedAt).toBeNull();
      expect(logged).toHaveLength(1);
      expect(logged[0]).toMatch(/^\[auth\] event=sign-up-failed code=\w+$/);

      await expect(redeem(token)).resolves.toMatchObject({ status: "created" });
      expect(await created(details)).toEqual(ONE);
    },
  );

  it("ends the previous session when another account takes over", async () => {
    const first = newDetails();
    const a = await redeem(await tokenFor(first));
    if (a.status !== "created") throw new Error(a.status);

    await redeem(await tokenFor(newDetails()), a.cookies[0].value);

    expect((await created(first)).sessions).toBe(0);
  });

  it("marks the cookie secure on https", async () => {
    vi.stubEnv("AUTH_URL", "https://app.example.test");

    await expect(
      redeem(await tokenFor(newDetails())),
    ).resolves.toMatchObject({
      cookies: [
        { name: "__Secure-authjs.session-token", options: { secure: true } },
      ],
    });
  });
});

describe("sign-up and sign-in tokens", () => {
  it("a sign-up token does not sign anyone in", async () => {
    const details = newDetails();
    const token = await tokenFor(details);

    await expect(inspectSignInLink(token, db)).resolves.toEqual({
      status: "expired",
    });
    await expect(redeemSignInLink(token, undefined, db)).resolves.toEqual({
      status: "expired",
    });
    // Even once the account exists.
    await redeem(token);
    await expect(redeemSignInLink(token, undefined, db)).resolves.toEqual({
      status: "expired",
    });
    expect(await created(details)).toEqual(ONE);
  });

  it("a sign-in token does not create a workspace", async () => {
    const { email } = newDetails();
    await createUser(email, "active");
    await (await prepareSignInLink(email, db))();
    const [mail] = await emails(email);
    const token = new URL(
      mail.body.match(/https?:\/\/\S+/)![0],
    ).searchParams.get("token")!;
    const before = await db.workspace.count();

    await expect(inspectSignUpLink(token, db)).resolves.toEqual({
      status: "expired",
    });
    await expect(redeem(token)).resolves.toEqual({ status: "expired" });

    expect(await db.workspace.count()).toBe(before);
    await expect(inspectSignInLink(token, db)).resolves.toMatchObject({
      status: "valid",
    });
  });
});

// Someone else (an invitation, say) writes the same address while a link is
// being confirmed. Their transaction is held open until the confirmation is
// waiting on it, so the order is the same on every run.
describe("confirming while the same address is being written", () => {
  async function redeemDuring(
    token: string,
    write: (other: pg.Client) => Promise<void>,
  ) {
    const other = new pg.Client({ connectionString: url });
    await other.connect();
    try {
      await other.query("BEGIN");
      await write(other);
      const result = redeem(token);
      await vi.waitFor(
        async () => {
          const rows = await db.$queryRawUnsafe<{ n: number }[]>(
            `SELECT count(*)::int AS n FROM pg_stat_activity
             WHERE datname = current_database() AND wait_event_type = 'Lock'`,
          );
          expect(rows[0].n).toBeGreaterThan(0);
        },
        { timeout: 4_000, interval: 20 },
      );
      await other.query("COMMIT");
      return await result;
    } finally {
      await other.end();
    }
  }

  const insertUser = (other: pg.Client, id: string, email: string) =>
    other.query(
      "INSERT INTO users (id, email, updated_at) VALUES ($1, $2, now())",
      [id, email],
    );

  async function insertMembership(other: pg.Client, userId: string) {
    const workspaceId = randomUUID();
    await other.query(
      "INSERT INTO workspaces (id, name, updated_at) VALUES ($1, 'Other', now())",
      [workspaceId],
    );
    await other.query(
      `INSERT INTO memberships (id, workspace_id, user_id, role, updated_at)
       VALUES ($1, $2, $3, 'MEMBER', now())`,
      [randomUUID(), workspaceId, userId],
    );
  }

  it("creates no second account when a new member is added", async () => {
    const details = newDetails();
    const token = await tokenFor(details);

    const result = await redeemDuring(token, async (other) => {
      const id = randomUUID();
      await insertUser(other, id, details.email);
      await insertMembership(other, id);
    });

    expect(result).toEqual({ status: "has-account" });
    expect(await created(details)).toEqual({
      users: 1,
      workspaces: 0,
      memberships: 1,
      sessions: 0,
    });
  });

  it("creates nothing when an existing user gains a membership", async () => {
    const details = newDetails();
    const user = await createUser(details.email, "none");
    const token = await tokenFor(details);

    const result = await redeemDuring(token, (other) =>
      insertMembership(other, user.id),
    );

    expect(result).toEqual({ status: "has-account" });
    expect(await created(details)).toEqual({
      users: 1,
      workspaces: 0,
      memberships: 1,
      sessions: 0,
    });
    await expect(
      db.user.findUniqueOrThrow({ where: { id: user.id } }),
    ).resolves.toMatchObject({ name: null, emailVerified: null });
  });

  it("can be retried when only a user record appeared", async () => {
    const details = newDetails();
    const token = await tokenFor(details);

    const result = await redeemDuring(token, async (other) => {
      await insertUser(other, randomUUID(), details.email);
    });

    expect(result).toEqual({ status: "failed" });
    expect(await created(details)).toEqual({ ...NOTHING, users: 1 });
    await expect(redeem(token)).resolves.toMatchObject({ status: "created" });
    expect(await created(details)).toEqual(ONE);
  });
});

describe("a failed confirmation for a user who already exists", () => {
  it("leaves their record and sessions as they were", async () => {
    const details = newDetails();
    const user = await createUser(details.email, "none");
    await db.session.create({
      data: {
        userId: user.id,
        sessionToken: `kept-${user.id}`,
        expires: new Date(Date.now() + 60_000),
      },
    });
    const token = await tokenFor(details);

    await refusingInserts("memberships", async () => {
      await expect(redeem(token)).resolves.toEqual({ status: "failed" });
    });

    await expect(
      db.user.findUniqueOrThrow({
        where: { id: user.id },
        include: { sessions: true },
      }),
    ).resolves.toMatchObject({
      name: null,
      emailVerified: null,
      sessions: [{ sessionToken: `kept-${user.id}` }],
    });
    expect(await created(details)).toMatchObject({
      workspaces: 0,
      memberships: 0,
    });
  });
});
