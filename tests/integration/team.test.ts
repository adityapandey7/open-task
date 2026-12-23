// S11: invitations, role changes, deactivation and their limits.
import { randomUUID } from "node:crypto";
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
import {
  inspectInviteLink,
  redeemInviteLink,
} from "../../src/server/auth/invites";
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
import {
  cancelInvitation,
  changeRole,
  deactivateMember,
  inviteMember,
  listTeam,
  reactivateMember,
  resendInvitation,
} from "../../src/server/auth/team";
import {
  forWorkspace,
  InvitationExistsError,
  NotFoundError,
} from "../../src/server/data";
import { createDbClient } from "../../src/server/db";
import { findActiveActor, type Actor } from "../../src/server/identity";
import { companyFor } from "../support/client-user";
import { expectIsolated } from "../support/isolation";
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
const DAY = 24 * 60 * 60 * 1000;
let logged: string[];

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", "s".repeat(40));
  vi.stubEnv("AUTH_URL", ORIGIN);
  vi.stubEnv("EMAIL_PROVIDER", "fake");
  logged = [];
  for (const method of ["error", "warn", "log"] as const) {
    vi.spyOn(console, method).mockImplementation((...parts) => {
      logged.push(parts.map(String).join(" "));
    });
  }
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const address = (label = "rohan") =>
  `${label}-${randomUUID().slice(0, 8)}@example.test`;

type Role = Actor["role"];

/** A new person with a membership, in a new workspace unless one is given. */
async function member(
  role: Role = "ADMIN",
  workspaceId?: string,
  name = "Priya Sharma",
): Promise<Actor> {
  workspaceId ??= (
    await db.workspace.create({ data: { name: "Brightlane Studio" } })
  ).id;
  const user = await db.user.create({ data: { email: address("p"), name } });
  const clientId = await companyFor(db, workspaceId, role);
  const { id } = await db.membership.create({
    data: { workspaceId, userId: user.id, role, clientId },
  });
  return {
    userId: user.id,
    email: user.email,
    name,
    membershipId: id,
    workspaceId,
    role,
    clientId,
  };
}

const membership = (actor: Actor) =>
  db.membership.findUniqueOrThrow({ where: { id: actor.membershipId } });
const emails = (to: string) =>
  db.outboundEmail.findMany({ where: { to }, orderBy: { createdAt: "asc" } });
const invitationsFor = (email: string) =>
  db.invitation.findMany({ where: { email } });

async function newestToken(email: string): Promise<string> {
  const mail = (await emails(email)).at(-1)!;
  const link = new URL(mail.body.match(/^https?:\/\/\S+$/m)![0]);
  return link.searchParams.get("token")!;
}

async function invite(actor: Actor, email = address(), role = "MEMBER") {
  const result = await inviteMember(actor, { email, role }, db);
  expect(result).toEqual({ status: "sent", email });
  const [row] = await db.invitation.findMany({
    where: { email, workspaceId: actor.workspaceId },
  });
  return { email, id: row.id, token: await newestToken(email) };
}

const accept = (token: unknown, name: unknown = "Rohan Das") =>
  redeemInviteLink(token, name, undefined, db);

const exists = async (email: string) => ({
  users: await db.user.count({ where: { email } }),
  memberships: await db.membership.count({ where: { user: { email } } }),
  sessions: await db.session.count({ where: { user: { email } } }),
});
const NOTHING = { users: 0, memberships: 0, sessions: 0 };

async function session(actor: Actor) {
  const sessionToken = randomUUID();
  await db.session.create({
    data: {
      sessionToken,
      userId: actor.userId,
      expires: new Date(Date.now() + DAY),
    },
  });
  return sessionToken;
}
const sessions = (actor: Actor) =>
  db.session.count({ where: { userId: actor.userId } });

/** Makes writes of one kind fail while `run` does its work. */
async function refusing(
  event: "INSERT" | "DELETE",
  table: string,
  run: () => Promise<void>,
) {
  await db.$executeRawUnsafe(
    `CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql
     AS $$ BEGIN RAISE EXCEPTION 'refused for a test'; END $$`,
  );
  await db.$executeRawUnsafe(
    `CREATE TRIGGER refuse BEFORE ${event} ON ${table}
     FOR EACH STATEMENT EXECUTE FUNCTION refuse()`,
  );
  try {
    await run();
  } finally {
    await db.$executeRawUnsafe("DROP FUNCTION refuse() CASCADE");
  }
}

describe("inviting and accepting", () => {
  it.each(["MANAGER", "MEMBER", "GUEST"] as const)(
    "gives the invited %s role, and creates nothing before that",
    async (role) => {
      const admin = await member();
      const before = Date.now();
      const { email, token } = await invite(admin, address(), role);

      expect(await exists(email)).toEqual(NOTHING);
      const [row] = await invitationsFor(email);
      expect(row.tokenHash).not.toContain(token);
      expect(JSON.stringify(row)).not.toContain(token);
      expect(row.expires.getTime() - before).toBeGreaterThanOrEqual(7 * DAY);
      expect(row.expires.getTime() - Date.now()).toBeLessThanOrEqual(7 * DAY);

      // Reading, as often as a mail scanner likes, uses nothing up.
      for (let visit = 0; visit < 3; visit++) {
        expect(await inspectInviteLink(token, db)).toEqual({
          status: "valid",
          email,
          role,
          clientName: null,
          businessName: "Brightlane Studio",
          inviterName: "Priya Sharma",
        });
      }
      expect(await exists(email)).toEqual(NOTHING);

      expect((await accept(token, "  Rohan Das ")).status).toBe("joined");

      expect(await findActiveActor({ email }, db)).toMatchObject({
        role,
        workspaceId: admin.workspaceId,
        name: "Rohan Das",
      });
      expect(await exists(email)).toEqual({
        users: 1,
        memberships: 1,
        sessions: 1,
      });
      expect(await accept(token)).toEqual({ status: "used" });
      expect(await inspectInviteLink(token, db)).toEqual({ status: "used" });
      expect(await listTeam(admin, db)).toMatchObject({ invitations: [] });
    },
  );

  it("sends the approved email", async () => {
    const admin = await member();
    const { email, token } = await invite(admin);
    const [mail] = await emails(email);

    expect(mail.subject).toBe(
      "Priya Sharma invited you to Brightlane Studio on Open Task",
    );
    expect(mail.body.split("\n\n")).toEqual([
      `Priya Sharma (${admin.email}) invited you to join Brightlane Studio as a Member.`,
      "Open this link to join:",
      `${ORIGIN}/invite?token=${token}`,
      "The link works once and expires in 7 days.",
      "Not expecting this? You can ignore this email.",
      `How your data is used: ${ORIGIN}/privacy`,
    ]);
  });

  it("only one of several attempts at once gets in", async () => {
    const admin = await member();
    const { email, token } = await invite(admin);

    const results = await Promise.all([1, 2, 3, 4].map(() => accept(token)));

    expect(results.filter((r) => r.status === "joined")).toHaveLength(1);
    expect(results.filter((r) => r.status === "used")).toHaveLength(3);
    expect(await exists(email)).toEqual({
      users: 1,
      memberships: 1,
      sessions: 1,
    });
  });

  it("needs a name, and keeps the link when anything fails", async () => {
    const admin = await member();
    const { email, token } = await invite(admin);

    expect(await accept(token, "   ")).toEqual({
      status: "invalid",
      error: "Enter your name.",
    });
    expect(await accept(token, "x".repeat(101))).toMatchObject({
      status: "invalid",
    });
    for (const hostile of [undefined, 7, "a\u0000b"]) {
      expect(await accept(token, hostile ?? null)).toEqual({
        status: "failed",
      });
    }
    await refusing("INSERT", "sessions", async () => {
      expect(await accept(token)).toEqual({ status: "failed" });
    });
    expect(await exists(email)).toEqual(NOTHING);

    expect((await accept(token)).status).toBe("joined");
  });

  it("refuses an expired link and anything that is not a link", async () => {
    const admin = await member();
    const { email, token } = await invite(admin);
    await db.invitation.updateMany({
      where: { email },
      data: { expires: new Date(Date.now() - 1000) },
    });

    for (const bad of [token, "a".repeat(64), "nope", undefined, [token]]) {
      expect(await accept(bad)).toEqual({ status: "expired" });
    }
    expect(await exists(email)).toEqual(NOTHING);
  });

  it("keeps the three kinds of link apart", async () => {
    const admin = await member();
    const { token: invitation } = await invite(admin);

    expect(await inspectSignInLink(invitation, db)).toEqual({
      status: "expired",
    });
    expect(await inspectSignUpLink(invitation, db)).toEqual({
      status: "expired",
    });
    expect(
      (await redeemSignInLink(invitation, undefined, db)).status,
    ).toBe("expired");

    await (await prepareSignInLink(admin.email, db))();
    expect(await accept(await newestToken(admin.email))).toEqual({
      status: "expired",
    });
    const email = address("new");
    await (
      await prepareSignUpEmail(
        { email, name: "N", businessName: "B" },
        db,
      )
    )();
    expect(await accept(await newestToken(email))).toEqual({
      status: "expired",
    });
  });

  it("lets a pending invitee make their own workspace, then refuses", async () => {
    const admin = await member();
    const { email, token } = await invite(admin);
    await (
      await prepareSignUpEmail(
        { email, name: "Rohan", businessName: "Own" },
        db,
      )
    )();
    await redeemSignUpLink(await newestToken(email), undefined, db);

    expect(await inspectInviteLink(token, db)).toEqual({
      status: "has-account",
      email,
    });
    expect(await accept(token)).toEqual({ status: "has-account" });
    expect(await findActiveActor({ email }, db)).toMatchObject({
      role: "ADMIN",
    });
  });

  it.each([null, new Date()])(
    "tells the Admin nothing about an account elsewhere (deactivated: %s)",
    async (deactivatedAt) => {
      const admin = await member();
      const other = await member("MEMBER");
      await db.membership.update({
        where: { id: other.membershipId },
        data: { deactivatedAt },
      });
      const { email } = other;

      expect(
        await inviteMember(admin, { email, role: "MEMBER" }, db),
      ).toEqual({ status: "sent", email });

      const team = await listTeam(admin, db);
      expect(team!.invitations).toMatchObject([
        { email, role: "MEMBER", emailFailed: false },
      ]);
      expect(JSON.stringify(team)).not.toContain("tokenHash");
      const [mail] = await emails(email);
      expect(mail.subject).toBe(
        "You could not be added to another Open Task workspace",
      );
      expect(mail.body.split("\n\n")).toEqual([
        `Priya Sharma (${admin.email}) tried to invite you to Brightlane Studio.`,
        "Each email address belongs to one workspace, and this one is already in use, so nothing has changed.",
        "To join, ask them to invite a different email address.",
      ]);
      expect(
        await resendInvitation(admin, team!.invitations[0].id, db),
      ).toEqual({ status: "sent", email });
      expect(await membership(other)).toMatchObject({
        workspaceId: other.workspaceId,
        deactivatedAt,
      });
    },
  );

  it("says why an address cannot be invited here", async () => {
    const admin = await member();
    const neha = await member("MEMBER", admin.workspaceId, "Neha Iyer");
    const vikram = await member("MEMBER", admin.workspaceId, "Vikram Nair");
    await deactivateMember(admin, vikram.membershipId, db);
    const { email } = await invite(admin);

    for (const [typed, error] of [
      [` ${neha.email.toUpperCase()} `, "Neha Iyer is already in this workspace."],
      [
        vikram.email,
        "Vikram Nair is deactivated. Use Reactivate on the People page.",
      ],
      [
        email,
        "This address already has an invitation. Use Resend on the People page.",
      ],
      ["", "Enter an email address."],
      [
        "rohan@brightlane",
        "Enter a full email address, like name@company.com.",
      ],
    ]) {
      expect(
        await inviteMember(admin, { email: typed, role: "GUEST" }, db),
      ).toEqual({ status: "invalid", error });
    }
    expect(await emails(email)).toHaveLength(1);
    expect(await emails(neha.email)).toHaveLength(0);
  });

  it("makes one invitation when the same address is sent twice at once", async () => {
    const admin = await member();
    const email = address();
    const results = await Promise.all(
      [1, 2].map(() => inviteMember(admin, { email, role: "MEMBER" }, db)),
    );

    expect(results.map((r) => r.status).sort()).toEqual(["invalid", "sent"]);
    expect(await invitationsFor(email)).toHaveLength(1);
  });

  it("never invites an Admin or a Client", async () => {
    const admin = await member();
    for (const role of ["ADMIN", "CLIENT", "toString", undefined]) {
      await expect(
        inviteMember(admin, { email: address(), role }, db),
      ).rejects.toThrow(TypeError);
    }
    // The database refuses too.
    await expect(
      forWorkspace(admin, db).invitations.create({
        email: address(),
        role: "ADMIN",
        invitedById: admin.membershipId,
        tokenHash: randomUUID(),
        expires: new Date(),
      }),
    ).rejects.toThrow();
  });
});

describe("resending, cancelling and asking to sign in", () => {
  it("resending replaces the link and restarts the 7 days", async () => {
    const admin = await member();
    const { email, id, token } = await invite(admin);
    await db.invitation.update({
      where: { id },
      data: { expires: new Date(Date.now() - DAY), emailFailed: true },
    });

    expect(await resendInvitation(admin, id, db)).toEqual({
      status: "sent",
      email,
    });

    expect(await accept(token)).toEqual({ status: "expired" });
    const [row] = await invitationsFor(email);
    expect(row.emailFailed).toBe(false);
    expect(row.expires.getTime() - Date.now()).toBeGreaterThan(6.9 * DAY);
    expect((await accept(await newestToken(email))).status).toBe("joined");
  });

  it("cancelling kills the link, and cannot undo a join", async () => {
    const admin = await member();
    const first = await invite(admin);
    expect(await cancelInvitation(admin, first.id, db)).toEqual({
      status: "cancelled",
    });
    expect(await accept(first.token)).toEqual({ status: "expired" });
    expect(await invitationsFor(first.email)).toEqual([]);
    expect(await resendInvitation(admin, first.id, db)).toEqual({
      status: "gone",
    });

    const second = await invite(admin);
    await accept(second.token);
    for (const act of [cancelInvitation, resendInvitation]) {
      expect(await act(admin, second.id, db)).toEqual({
        status: "joined",
        name: "Rohan",
      });
    }
    expect(await findActiveActor({ email: second.email }, db)).not.toBeNull();
  });

  it("asking to sign in sends a fresh link with the same expiry", async () => {
    const admin = await member();
    const { email, token } = await invite(admin);
    const [before] = await invitationsFor(email);

    await (await prepareSignInLink(email, db))();

    const mail = (await emails(email)).at(-1)!;
    expect(mail.subject).toContain("invited you to Brightlane Studio");
    expect(mail.body).toMatch(/The link works once and expires on \d+ \w+\./);
    // An invitation that is sent again has the notice too (S144).
    expect(mail.body).toContain(`How your data is used: ${ORIGIN}/privacy`);
    const fresh = await newestToken(email);
    expect(fresh).not.toBe(token);
    expect((await invitationsFor(email))[0].expires).toEqual(before.expires);
    expect(await accept(token)).toEqual({ status: "expired" });
    expect(await inspectInviteLink(fresh, db)).toMatchObject({
      status: "valid",
    });
  });

  it("asking to sign in revives nothing that expired or belongs elsewhere", async () => {
    const admin = await member();
    const expired = await invite(admin);
    await db.invitation.update({
      where: { id: expired.id },
      data: { expires: new Date(Date.now() - 1000) },
    });
    const other = await member("MEMBER");
    await inviteMember(admin, { email: other.email, role: "GUEST" }, db);
    await db.membership.update({
      where: { id: other.membershipId },
      data: { deactivatedAt: new Date() },
    });

    for (const email of [expired.email, other.email]) {
      const count = (await emails(email)).length;
      await (await prepareSignInLink(email, db))();
      expect(await emails(email)).toHaveLength(count);
    }
  });

  it("keeps the invitation when its email cannot be sent, and logs a code", async () => {
    const admin = await member();
    const email = address();
    await refusing("INSERT", "outbound_emails", async () => {
      expect(
        await inviteMember(admin, { email, role: "MEMBER" }, db),
      ).toEqual({ status: "not-sent", email });
    });

    expect(await invitationsFor(email)).toMatchObject([{ emailFailed: true }]);
    expect(logged.length).toBeGreaterThan(0);
    for (const line of logged) {
      expect(line).toMatch(/^\[auth\] event=[a-z-]+ code=[A-Za-z0-9_/]+$/);
    }
  });
});

describe("only an Admin", () => {
  it.each(["MANAGER", "MEMBER", "GUEST", "CLIENT"] as const)(
    "a %s can list, invite and change nothing",
    async (role) => {
      const admin = await member();
      const actor = await member(role, admin.workspaceId);
      const target = await member("MEMBER", admin.workspaceId);
      const pending = await invite(admin);
      const snapshot = async () => ({
        members: await db.membership.findMany({
          where: { workspaceId: admin.workspaceId },
          orderBy: { id: "asc" },
        }),
        invitations: await db.invitation.findMany({
          where: { workspaceId: admin.workspaceId },
        }),
        emails: await db.outboundEmail.count(),
      });
      const before = await snapshot();

      expect(await listTeam(actor, db)).toBeNull();
      for (const attempt of [
        () => inviteMember(actor, { email: address(), role: "GUEST" }, db),
        () => resendInvitation(actor, pending.id, db),
        () => cancelInvitation(actor, pending.id, db),
        () => changeRole(actor, actor.membershipId, "ADMIN", db),
        () => changeRole(actor, target.membershipId, "GUEST", db),
        () => deactivateMember(actor, admin.membershipId, db),
        () => reactivateMember(actor, target.membershipId, db),
      ]) {
        expect(await attempt()).toEqual({ status: "forbidden" });
      }
      expect(await snapshot()).toEqual(before);
    },
  );

  it("an Admin demoted or deactivated since the page loaded cannot act", async () => {
    for (const data of [
      { role: "MEMBER" as const },
      { deactivatedAt: new Date() },
    ]) {
      const admin = await member();
      const second = await member("ADMIN", admin.workspaceId);
      await db.membership.update({
        where: { id: second.membershipId },
        data,
      });
      // `second` still carries the role it had.
      expect(
        await changeRole(second, admin.membershipId, "GUEST", db),
      ).toEqual({ status: "forbidden" });
      expect(await deactivateMember(second, admin.membershipId, db)).toEqual({
        status: "forbidden",
      });
    }
  });
});

describe("roles, deactivation and the last Admin", () => {
  it("changes a role, including to and from Admin", async () => {
    const admin = await member();
    const other = await member("MEMBER", admin.workspaceId);
    for (const role of ["MANAGER", "GUEST", "ADMIN", "MEMBER"]) {
      expect(
        await changeRole(admin, other.membershipId, role, db),
      ).toMatchObject({ status: "ok", role });
      expect(await membership(other)).toMatchObject({ role });
    }
    await expect(
      changeRole(admin, other.membershipId, "CLIENT", db),
    ).rejects.toThrow(TypeError);
  });

  it("says whose personal data was erased, here only", async () => {
    const admin = await member();
    const gone = await member("MEMBER", admin.workspaceId);
    const elsewhere = await member();
    await db.user.updateMany({
      where: { id: { in: [gone.userId, elsewhere.userId] } },
      data: { erasedAt: new Date() },
    });
    expect((await listTeam(admin, db))!.people).toEqual([
      expect.objectContaining({ id: admin.membershipId, erased: false }),
      expect.objectContaining({ id: gone.membershipId, erased: true }),
    ]);
    expect(await forWorkspace(admin, db).members.erasedIds()).toEqual(
      new Set([gone.membershipId]),
    );
  });

  it("leaves Client users alone", async () => {
    const admin = await member();
    const client = await member("CLIENT", admin.workspaceId);

    expect((await listTeam(admin, db))!.people.map((p) => p.id)).toEqual([
      admin.membershipId,
    ]);
    for (const result of [
      await changeRole(admin, client.membershipId, "ADMIN", db),
      await deactivateMember(admin, client.membershipId, db),
      await reactivateMember(admin, client.membershipId, db),
    ]) {
      expect(result).toEqual({ status: "not-found" });
    }
  });

  it("deactivation ends access at once and keeps the record", async () => {
    const admin = await member();
    const other = await member("MANAGER", admin.workspaceId);
    await session(other);
    await (await prepareSignInLink(other.email, db))();
    const link = await newestToken(other.email);
    const sent = await invite(admin);

    expect(
      await deactivateMember(admin, other.membershipId, db),
    ).toMatchObject({ status: "ok" });

    expect(await sessions(other)).toBe(0);
    expect(await findActiveActor({ userId: other.userId }, db)).toBeNull();
    expect(await inspectSignInLink(link, db)).toEqual({ status: "expired" });
    expect(await membership(other)).toMatchObject({ role: "MANAGER" });
    expect(
      await db.user.findUnique({ where: { id: other.userId } }),
    ).not.toBeNull();
    // Someone else's invitation is not theirs to lose.
    expect(await inspectInviteLink(sent.token, db)).toMatchObject({
      status: "valid",
    });
    // A role cannot be changed while they are away.
    expect(
      await changeRole(admin, other.membershipId, "ADMIN", db),
    ).toEqual({ status: "deactivated" });

    // Left over from a race: it must not come back to life either.
    await session(other);
    expect(
      await reactivateMember(admin, other.membershipId, db),
    ).toMatchObject({ status: "ok", role: "MANAGER" });
    expect(await sessions(other)).toBe(0);
    expect(await inspectSignInLink(link, db)).toEqual({ status: "expired" });
    expect(
      await findActiveActor({ userId: other.userId }, db),
    ).toMatchObject({ role: "MANAGER" });
  });

  it("deactivates nothing if the sessions cannot be deleted", async () => {
    const admin = await member();
    const other = await member("MEMBER", admin.workspaceId);
    await session(other);
    await refusing("DELETE", "sessions", async () => {
      await expect(
        deactivateMember(admin, other.membershipId, db),
      ).rejects.toThrow();
    });
    expect(await membership(other)).toMatchObject({ deactivatedAt: null });
    expect(await sessions(other)).toBe(1);
  });

  it("will not demote or deactivate the only Admin", async () => {
    const admin = await member();
    await member("MANAGER", admin.workspaceId);
    // A deactivated Admin does not count.
    const gone = await member("ADMIN", admin.workspaceId);
    await deactivateMember(admin, gone.membershipId, db);
    const token = await session(admin);

    for (const result of [
      await changeRole(admin, admin.membershipId, "MEMBER", db),
      await deactivateMember(admin, admin.membershipId, db),
    ]) {
      expect(result).toEqual({ status: "last-admin" });
    }
    expect(await membership(admin)).toMatchObject({
      role: "ADMIN",
      deactivatedAt: null,
    });
    expect(await db.session.count({ where: { sessionToken: token } })).toBe(1);
    expect(
      await changeRole(admin, admin.membershipId, "ADMIN", db),
    ).toMatchObject({ status: "ok" });
  });

  it("lets an Admin step down while another remains", async () => {
    const admin = await member();
    await member("ADMIN", admin.workspaceId);
    expect(
      await changeRole(admin, admin.membershipId, "MEMBER", db),
    ).toMatchObject({ status: "ok" });
  });

  const activeAdmins = (workspaceId: string) =>
    db.membership.count({
      where: { workspaceId, role: "ADMIN", deactivatedAt: null },
    });

  it.each([
    ["each demotes the other", "other", "demote"],
    ["each deactivates the other", "other", "deactivate"],
    ["each steps down", "self", "demote"],
    ["each deactivates themselves", "self", "deactivate"],
  ])("keeps an Admin when at once %s", async (_label, whom, how) => {
    for (let round = 0; round < 10; round++) {
      const first = await member();
      const second = await member("ADMIN", first.workspaceId);
      const act = (actor: Actor, other: Actor) => {
        const target = whom === "self" ? actor : other;
        return how === "demote"
          ? changeRole(actor, target.membershipId, "MEMBER", db)
          : deactivateMember(actor, target.membershipId, db);
      };

      const results = await Promise.all([
        act(first, second),
        act(second, first),
      ]);

      expect(await activeAdmins(first.workspaceId)).toBe(1);
      expect(results.filter((r) => r.status === "ok")).toHaveLength(1);
    }
  });
});

describe("another workspace", () => {
  it("cannot be listed, read, changed or deleted through invitations", async () => {
    const [a, b] = [await member(), await member()];
    const own = await invite(a);
    const foreign = await invite(b);
    const { invitations } = forWorkspace(a, db);

    await expectIsolated({
      resource: {
        list: () => invitations.list(),
        get: (id) => invitations.get(id),
        update: (id) =>
          invitations.renew(id, {
            invitedById: a.membershipId,
            tokenHash: randomUUID(),
            expires: new Date(),
          }),
        delete: (id) => invitations.cancel(id),
      },
      ownId: own.id,
      foreignId: foreign.id,
      readForeign: () =>
        db.invitation.findUnique({ where: { id: foreign.id } }),
    });
    await expect(invitations.delete(foreign.id)).rejects.toThrow(NotFoundError);
    await invitations.setEmailFailed(foreign.id, true);
    expect(await invitationsFor(foreign.email)).toMatchObject([
      { emailFailed: false },
    ]);
    expect(await invitations.findByEmail(foreign.email)).toBeNull();
  });

  it("cannot be stamped on, or used as the inviter", async () => {
    const [a, b] = [await member(), await member()];
    const { invitations } = forWorkspace(a, db);
    const input = {
      email: address(),
      role: "MEMBER" as const,
      tokenHash: randomUUID(),
      expires: new Date(),
    };

    await expect(
      invitations.create({ ...input, invitedById: b.membershipId }),
    ).rejects.toThrow(NotFoundError);
    const row = await invitations.create({
      ...input,
      invitedById: a.membershipId,
      workspaceId: b.workspaceId,
    } as never);
    expect(row.workspaceId).toBe(a.workspaceId);
    await expect(
      invitations.create({
        ...input,
        tokenHash: randomUUID(),
        invitedById: a.membershipId,
      }),
    ).rejects.toThrow(InvitationExistsError);
  });

  it("shows no people, and its ids do nothing in any action", async () => {
    const [a, b] = [await member(), await member()];
    const bystander = await member("MEMBER", b.workspaceId);
    await session(bystander);
    const foreign = await invite(b);

    const { members } = forWorkspace(a, db);
    expect((await members.people()).map((p) => p.id)).toEqual([a.membershipId]);
    expect(await members.findByEmail(bystander.email)).toBeNull();
    expect(await listTeam(a, db)).toMatchObject({
      invitations: [],
      people: [{ id: a.membershipId }],
    });

    for (const id of [bystander.membershipId, bystander.userId, "", null]) {
      for (const result of [
        await changeRole(a, id, "ADMIN", db),
        await deactivateMember(a, id, db),
        await reactivateMember(a, id, db),
      ]) {
        expect(result).toEqual({ status: "not-found" });
      }
    }
    expect(await resendInvitation(a, foreign.id, db)).toEqual({
      status: "gone",
    });
    // Answered like an invitation already gone; nothing is touched.
    expect(await cancelInvitation(a, foreign.id, db)).toEqual({
      status: "cancelled",
    });

    expect(await membership(bystander)).toMatchObject({
      role: "MEMBER",
      deactivatedAt: null,
    });
    expect(await sessions(bystander)).toBe(1);
    expect(await inspectInviteLink(foreign.token, db)).toMatchObject({
      status: "valid",
    });
    // An actor claiming a workspace that is not theirs gets nowhere.
    expect(
      await changeRole(
        { ...a, workspaceId: b.workspaceId },
        bystander.membershipId,
        "ADMIN",
        db,
      ),
    ).toEqual({ status: "forbidden" });
  });
});
